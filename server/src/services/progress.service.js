import { HttpError, unwrap } from '../utils/errors.js';

// Rango y barra de experiencia del usuario (viene de la vista user_progress).
export async function getProgress(db, userId) {
  const row = unwrap(
    await db.from('user_progress').select('*').eq('user_id', userId).maybeSingle(),
  );
  if (!row) throw new HttpError(404, 'Perfil no encontrado');
  return row;
}
