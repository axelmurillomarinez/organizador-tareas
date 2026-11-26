// Autenticación con Supabase Auth. Los datos (tareas, rangos…) se piden a nuestra API.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

let client;

// La URL y la clave publishable las entrega el servidor (GET /api/config).
export async function initAuth() {
  let response;
  try {
    response = await fetch('/api/config');
  } catch {
    throw new Error('No se pudo conectar con el servidor. ¿Sigue corriendo "npm run dev"?');
  }
  if (!response.ok) throw new Error('No se pudo cargar la configuración del servidor.');
  const { supabaseUrl, supabaseAnonKey } = await response.json();
  client = createClient(supabaseUrl, supabaseAnonKey);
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
  weak_password: 'La contraseña es muy débil. Usa al menos 6 caracteres.',
  over_email_send_rate_limit: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  signup_disabled: 'El registro de cuentas está deshabilitado.',
};

export function authErrorMessage(error) {
  return AUTH_MESSAGES[error.code] ?? error.message ?? 'No se pudo completar la acción.';
}
