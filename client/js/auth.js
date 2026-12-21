// Autenticación con Supabase Auth. Los datos (tareas, rangos…) se piden a nuestra API.
// La librería de Supabase se carga solo cuando hace falta (initAuth): en el modo sin cuenta no se
// pide nada, así que la app abre aunque no haya conexión. Sale del propio proyecto
// (client/vendor/supabase.js, se genera con «npm run vendor» en server/), no de un CDN.
import { FriendlyError, CONNECTION_MESSAGE } from './errors.js';

const SUPABASE_SCRIPT = '/vendor/supabase.js'; // archivo UMD: al cargarse define window.supabase

function loadSupabase() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SUPABASE_SCRIPT;
    script.onload = () => (window.supabase?.createClient ? resolve(window.supabase) : reject(new Error('sin createClient')));
    script.onerror = () => reject(new Error('no se pudo cargar'));
    document.head.append(script);
  });
}

// Cloudflare Turnstile (fase 9C): CAPTCHA del registro y del inicio de sesión. Su script no se puede alojar aquí (lo
// pide Cloudflare cada vez) y solo se carga si el servidor entrega una clave de sitio (GET /api/config).
// Si Supabase tiene el CAPTCHA encendido, exige el token en signUp y en signInWithPassword.
const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const MIN_PASSWORD = 8; // debe coincidir con «Minimum password length» de Supabase (Authentication → Sign In / Providers → Email)
let turnstileSiteKey = null;
let turnstileLoading = null;

function loadTurnstile() {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile);
  turnstileLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile?.render ? resolve(window.turnstile) : reject(new Error('sin turnstile')));
    script.onerror = () => reject(new Error('no se pudo cargar'));
    document.head.append(script);
  }).catch((error) => {
    turnstileLoading = null; // el siguiente intento vuelve a pedir el script
    document.querySelector(`script[src="${TURNSTILE_SCRIPT}"]`)?.remove();
    throw error;
  });
  return turnstileLoading;
}

export const captchaEnabled = () => Boolean(turnstileSiteKey);

// Dibuja el widget dentro de `container` (ya puesto en la página). Devuelve:
//   token    → el token vigente o null (cada token vale una sola vez y caduca a los 5 minutos)
//   waiting  → true mientras el widget carga o comprueba (aún no hay token ni error)
//   reset()  → pide un token nuevo (después de cada intento) · remove() → quita el widget
export function mountCaptcha(container) {
  const state = { token: null, failed: false, removed: false, widgetId: null };
  loadTurnstile()
    .then((turnstile) => {
      if (state.removed) return;
      state.widgetId = turnstile.render(container, {
        sitekey: turnstileSiteKey,
        language: 'es',
        size: 'flexible',
        callback: (token) => {
          state.token = token;
          state.failed = false;
        },
        'expired-callback': () => (state.token = null),
        'timeout-callback': () => (state.token = null),
        'error-callback': (code) => {
          state.token = null;
          state.failed = true;
          console.warn('[captcha] Turnstile respondió con el error', code);
          return true; // ya lo manejamos: Turnstile no lanza una excepción
        },
      });
    })
    .catch((error) => {
      state.failed = true;
      console.warn(`[captcha] No se pudo cargar Turnstile (${error.message}). ¿Un bloqueador de anuncios, o sin conexión a Cloudflare?`);
    });
  const withWidget = (action) => {
    if (state.widgetId != null && window.turnstile) {
      try {
        window.turnstile[action](state.widgetId);
      } catch {
        // el widget ya no existe: no hay nada que reiniciar o quitar
      }
    }
  };
  return {
    get token() {
      return state.token;
    },
    get waiting() {
      return !state.token && !state.failed;
    },
    reset() {
      state.token = null;
      withWidget('reset');
    },
    remove() {
      state.removed = true;
      state.token = null;
      withWidget('remove');
      state.widgetId = null;
    },
  };
}

let client;

// Recuperar contraseña (fase 10): el enlace del correo abre la app con una sesión de recuperación en la dirección
// (#access_token=…&type=recovery). La librería la lee y la borra sola al crear el cliente, así que se anota ANTES de crearlo.
// Mientras `recovering` sea true, main.js muestra «Contraseña nueva» en lugar de la app.
let recovering = false;
let linkError = null; // mensaje si el enlace del correo venció, ya se usó o no es válido
export const isRecovering = () => recovering;
export const finishRecovery = () => {
  recovering = false;
};
export function takeLinkError() {
  const message = linkError;
  linkError = null;
  return message;
}

function readEmailLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  recovering = params.has('access_token') && params.get('type') === 'recovery';
  linkError = null;
  if (params.has('error') || params.has('error_code')) {
    const why = params.get('error_code') === 'otp_expired' ? 'venció o ya se usó' : 'no es válido';
    linkError = `El enlace del correo ${why}. Pide uno nuevo con «¿Olvidaste tu contraseña?».`;
  }
}

// La URL y la clave publishable las entrega el servidor (GET /api/config).
export async function initAuth() {
  let response;
  try {
    response = await fetch('/api/config');
  } catch {
    throw new FriendlyError(CONNECTION_MESSAGE);
  }
  if (!response.ok) {
    throw new FriendlyError('No se pudo cargar la configuración del servidor. Inténtalo de nuevo en unos segundos.');
  }
  const { supabaseUrl, supabaseAnonKey, turnstileSiteKey: siteKey } = await response.json();
  turnstileSiteKey = typeof siteKey === 'string' && siteKey ? siteKey : null;
  let supabase;
  try {
    supabase = await loadSupabase();
  } catch (error) {
    console.error(`[auth] No se pudo cargar ${SUPABASE_SCRIPT} (${error.message}). ¿Ejecutaste "npm run vendor" en server/?`);
    throw new FriendlyError(CONNECTION_MESSAGE);
  }
  readEmailLink();
  client = supabase.createClient(supabaseUrl, supabaseAnonKey);
}

export async function getSession() {
  const { data } = await client.auth.getSession();
  return data.session;
}

export async function getAccessToken() {
  const session = await getSession();
  return session?.access_token ?? null;
}

// captchaToken: el de Turnstile (opcional; sin él, Supabase lo rechaza solo si tiene el CAPTCHA encendido)
export async function signIn(email, password, captchaToken) {
  const { error } = await client.auth.signInWithPassword({ email, password, options: { captchaToken } });
  if (error) throw error;
}

// Devuelve { user, session }. Si Supabase exige confirmar el correo, session llega en null.
export async function signUp(email, password, captchaToken) {
  const { data, error } = await client.auth.signUp({ email, password, options: { captchaToken } });
  if (error) throw error;
  return data;
}

export async function signOut() {
  await client.auth.signOut();
}

// Manda el correo con el enlace para elegir una contraseña nueva. Supabase responde igual exista o no la cuenta.
export async function requestPasswordReset(email, captchaToken) {
  // La «/» final hace que coincida con «<dirección de la app>/**» en Redirect URLs de Supabase
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/`, captchaToken });
  if (error) throw error;
}

// Cambia la contraseña de la sesión abierta (la que abrió el enlace del correo).
export async function updatePassword(password) {
  const { error } = await client.auth.updateUser({ password });
  if (error) throw error;
}

// callback(session, event): se llama en cada cambio de sesión y en cada refresco de token; quien lo usa filtra.
export function onAuthChange(callback) {
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') recovering = true; // respaldo, por si la dirección ya no traía el aviso
    callback(session, event);
  });
}

const AUTH_MESSAGES = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  email_not_confirmed: 'Primero confirma tu correo (revisa tu bandeja de entrada).',
  user_already_exists: 'Ese correo ya está registrado. Inicia sesión.',
  email_exists: 'Ese correo ya está registrado. Inicia sesión.',
  email_address_invalid: 'El correo no es válido. Revísalo e inténtalo de nuevo.',
  weak_password: `La contraseña es muy débil. Usa al menos ${MIN_PASSWORD} caracteres.`,
  same_password: 'La contraseña nueva tiene que ser distinta de la anterior.',
  captcha_failed:
    'No pudimos comprobar que eres una persona. Si usas un bloqueador de anuncios, desactívalo para este sitio, recarga la página e inténtalo de nuevo.',
  over_email_send_rate_limit: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  over_request_rate_limit: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  signup_disabled: 'El registro de cuentas está deshabilitado.',
};

// Supabase responde con AuthRetryableFetchError (estado 0) cuando no hay conexión.
const isNetworkError = (error) =>
  error.name === 'AuthRetryableFetchError' || error.status === 0 || error instanceof TypeError;

// Mensaje en español para quien se registra o inicia sesión. Lo que no se reconoce no se muestra
// tal cual (Supabase responde en inglés): sale un texto genérico y el detalle queda en la consola.
export function authErrorMessage(error) {
  if (AUTH_MESSAGES[error.code]) return AUTH_MESSAGES[error.code];
  if (error.status === 429) return AUTH_MESSAGES.over_request_rate_limit;
  if (error.name === 'AuthSessionMissingError') return 'Tu sesión venció. Pide un enlace nuevo con «¿Olvidaste tu contraseña?».';
  if (isNetworkError(error)) return CONNECTION_MESSAGE;
  console.error('[auth]', error);
  return 'No se pudo completar la acción. Inténtalo de nuevo.';
}
