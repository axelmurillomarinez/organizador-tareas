import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

const baseOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

// Cliente sin sesión: solo sirve para validar tokens con auth.getUser(token).
export const authClient = createClient(env.supabaseUrl, env.supabaseAnonKey, baseOptions);

// Cliente que actúa "como el usuario": envía su JWT, así Postgres aplica el RLS
// y cada consulta solo ve las filas de ese usuario.
export function createUserClient(accessToken) {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    ...baseOptions,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
