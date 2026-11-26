import { authClient, createUserClient } from '../config/supabase.js';
import { HttpError } from '../utils/errors.js';

// Exige "Authorization: Bearer <JWT de Supabase>".
// Deja en la petición: req.user (usuario) y req.db (cliente Supabase con RLS de ese usuario).
export async function requireAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new HttpError(401, 'Falta el token de autenticación');
  }

  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data?.user) {
    throw new HttpError(401, 'Token inválido o expirado');
  }

  req.user = data.user;
  req.db = createUserClient(token);
  next();
}
