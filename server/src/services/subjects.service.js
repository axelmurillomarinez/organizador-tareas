import { HttpError, unwrap } from '../utils/errors.js';
import { rpcAction, assertId } from './online.service.js';
import { removeFiles } from '../utils/storage.js';

// «Mis materias» (fase 12): materias PERSONALES de cada persona, que no ve nadie más. Una tarea o un cuestionario se
// pueden ligar a una materia. Una clase del maestro no se guarda aquí: el cliente la muestra junto a las materias.
// Si una materia se borra, sus tareas y cuestionarios se quedan sin materia; sus fotos sí se borran (deleteSubject).
const FIELDS = 'id, name, created_at';
const NAME_MAX = 40; // el mismo tope que la base de datos

function cleanName(value) {
  const name = typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s{2,}/g, ' ') : '';
  if (!name || name.length > NAME_MAX) throw new HttpError(400, `El nombre de la materia debe tener entre 1 y ${NAME_MAX} caracteres`);
  return name;
}

// Con el mismo nombre (sin importar mayúsculas) la base de datos rechaza la segunda con 23505 → 409 «Registro duplicado».
function subjectError(error) {
  if (error.code === '23505') return new HttpError(409, 'Ya tienes una materia con ese nombre');
  return null;
}

export async function listSubjects(db) {
  return unwrap(await db.from('subjects').select(FIELDS).order('name', { ascending: true }));
}

export async function createSubject(db, userId, body = {}) {
  const { data, error } = await db.from('subjects').insert({ user_id: userId, name: cleanName(body.name) }).select(FIELDS).single();
  if (error) throw subjectError(error) ?? unwrap({ error });
  return data;
}

export async function renameSubject(db, id, body = {}) {
  const { data, error } = await db.from('subjects').update({ name: cleanName(body.name) }).eq('id', id).select(FIELDS).maybeSingle();
  if (error) throw subjectError(error) ?? unwrap({ error });
  if (!data) throw new HttpError(404, 'Recurso no encontrado');
  return data;
}

// Borra la materia y, con ella, sus fotos (la base de datos devuelve las rutas para borrar también los archivos).
export async function deleteSubject(db, id) {
  const result = await rpcAction(db, 'delete_subject', { p_id: assertId(id) });
  await removeFiles(db, result.paths);
  return { ok: true };
}
