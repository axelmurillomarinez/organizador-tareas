import { authClient, createUserClient } from '../config/supabase.js';
import { HttpError } from '../utils/errors.js';

// Validar el token con Supabase Auth (auth.getUser) es una llamada de red por cada petición
// a la API, y todas salen desde la misma IP del servidor. Por eso se recuerda el resultado
// unos segundos. Es solo memoria del proceso: no se escribe nada en disco ni en la base.
const CACHE_TTL_MS = 60_000; // máximo tiempo que se confía en una validación
const MAX_CACHED_TOKENS = 500; // tope para no crecer sin límite en el plan Free de Render

const verified = new Map(); // token -> { user, expiresAt }
const inFlight = new Map(); // token -> Promise (las peticiones simultáneas comparten una validación)

// Supabase no pudo responder (límite de peticiones, caída o sin red). No es culpa del token:
// responder 401 haría que el cliente cierre la sesión del usuario.
class AuthUnavailableError extends Error {}

// Momento (ms) en que vence el JWT, leído de su payload. Solo sirve para acotar la caché;
// quien decide si el token es válido es Supabase en getUser.
function tokenExpiryMs(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function remember(token, user) {
  const now = Date.now();
  if (verified.size >= MAX_CACHED_TOKENS) {
    for (const [key, entry] of verified) {
      if (entry.expiresAt <= now) verified.delete(key);
    }
    // Si sigue llena se descarta la más antigua (el Map conserva el orden de inserción).
    if (verified.size >= MAX_CACHED_TOKENS) verified.delete(verified.keys().next().value);
  }
  const expiry = tokenExpiryMs(token);
  verified.set(token, { user, expiresAt: Math.min(now + CACHE_TTL_MS, expiry ?? Infinity) });
}

async function validateWithSupabase(token) {
  const { data, error } = await authClient.auth.getUser(token);

  if (error) {
    const unavailable =
      error.name === 'AuthRetryableFetchError' ||
      error.status === 0 ||
      error.status === 429 ||
      error.status >= 500;
    if (unavailable) throw new AuthUnavailableError(`estado ${error.status ?? 'sin respuesta'}`);
    throw new HttpError(401, 'Token inválido o expirado');
  }
  if (!data?.user) throw new HttpError(401, 'Token inválido o expirado');

  remember(token, data.user);
  return data.user;
}

// Olvida un token ya validado (por ejemplo, al borrar la cuenta a la que pertenece).
export function forgetToken(token) {
  verified.delete(token);
}

// Los fallos no se guardan: el siguiente intento vuelve a preguntarle a Supabase.
function getVerifiedUser(token) {
  const hit = verified.get(token);
  if (hit) {
    if (hit.expiresAt > Date.now()) return hit.user;
    verified.delete(token);
  }

  let pending = inFlight.get(token);
  if (!pending) {
    pending = validateWithSupabase(token).finally(() => inFlight.delete(token));
    inFlight.set(token, pending);
  }
  return pending;
}

// Exige "Authorization: Bearer <JWT de Supabase>".
// Deja en la petición: req.user (usuario) y req.db (cliente Supabase con RLS de ese usuario).
export async function requireAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new HttpError(401, 'Falta el token de autenticación');
  }

  let user;
  try {
    user = await getVerifiedUser(token);
  } catch (error) {
    if (!(error instanceof AuthUnavailableError)) throw error;
    // Nunca se registra el token, solo el estado que devolvió Supabase.
    console.warn(`[auth] Supabase Auth no pudo validar el token (${error.message})`);
    res.set('Retry-After', '5');
    res.status(503).json({
      error: 'No se pudo comprobar tu sesión en este momento. Inténtalo de nuevo en unos segundos.',
    });
    return;
  }

  req.user = user;
  req.db = createUserClient(token);
  next();
}
