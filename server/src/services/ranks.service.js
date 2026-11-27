import { unwrap } from '../utils/errors.js';

// Catálogo de rangos (tabla ranks, legible para cualquier usuario autenticado),
// del más bajo al más alto.
export async function listRanks(db) {
  return unwrap(
    await db.from('ranks').select('id, name, min_tasks').order('min_tasks', { ascending: true }),
  );
}
