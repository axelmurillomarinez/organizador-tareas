import { unwrap } from '../utils/errors.js';

export async function listTechniques(db) {
  return unwrap(
    await db.from('study_techniques').select('id, code, name, description').order('id'),
  );
}
