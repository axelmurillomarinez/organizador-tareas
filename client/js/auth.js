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

let client;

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
  const { supabaseUrl, supabaseAnonKey } = await response.json();
  let supabase;
  try {
    supabase = await loadSupabase();
  } catch (error) {
    console.error(`[auth] No se pudo cargar ${SUPABASE_SCRIPT} (${error.message}). ¿Ejecutaste "npm run vendor" en server/?`);
    throw new FriendlyError(CONNECTION_MESSAGE);
  }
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

export async function signIn(email, password) {
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

// Devuelve { user, session }. Si Supabase exige confirmar el correo, session llega en null.
export async function signUp(email, password) {
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  await client.auth.signOut();
}

// Avisa solo cuando cambia entre "con sesión" y "sin sesión" (no en cada refresco de token).
export function onAuthChange(callback) {
  client.auth.onAuthStateChange((_event, session) => callback(session));
}

const AUTH_MESSAGES = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  email_not_confirmed: 'Primero confirma tu correo (revisa tu bandeja de entrada).',
  user_already_exists: 'Ese correo ya está registrado. Inicia sesión.',
  email_exists: 'Ese correo ya está registrado. Inicia sesión.',
  email_address_invalid: 'El correo no es válido. Revísalo e inténtalo de nuevo.',
  weak_password: 'La contraseña es muy débil. Usa al menos 6 caracteres.',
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
  if (isNetworkError(error)) return CONNECTION_MESSAGE;
  console.error('[auth]', error);
  return 'No se pudo completar la acción. Inténtalo de nuevo.';
}
