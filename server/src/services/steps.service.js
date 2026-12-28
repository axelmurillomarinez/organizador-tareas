import { HttpError, unwrap } from '../utils/errors.js';
import { getTask } from './tasks.service.js';

// Pasos pequeños de una tarea (fase 12): una lista de 3 a 7 pasos con casilla de hecho. Sirve con cualquier técnica y
// no guarda nada sobre la persona: solo el texto de sus pasos. Si hay pasos, el verificador pide que estén todos hechos.
export const MIN_STEPS = 3;
export const MAX_STEPS = 7;
const TEXT_MAX = 200; // el mismo tope que la base de datos

const FIELDS = 'position, text, done';

export async function listSteps(db, taskId) {
  await getTask(db, taskId); // 404 si la tarea no es tuya
  return unwrap(await db.from('task_steps').select(FIELDS).eq('task_id', taskId).order('position', { ascending: true }));
}

// body: { steps: [{ text, done }] } reemplaza la lista completa; [] la quita. Entre 3 y 7 pasos.
export async function saveSteps(db, userId, taskId, body = {}) {
  await getTask(db, taskId);
  const list = body.steps;
  if (!Array.isArray(list) || (list.length !== 0 && (list.length < MIN_STEPS || list.length > MAX_STEPS))) {
    throw new HttpError(400, `Los pasos pequeños son de ${MIN_STEPS} a ${MAX_STEPS} (o ninguno para quitarlos)`);
  }
  const rows = list.map((step, i) => {
    const text = typeof step?.text === 'string' ? step.text.trim() : '';
    if (!text || text.length > TEXT_MAX) {
      throw new HttpError(400, `Cada paso necesita texto (máximo ${TEXT_MAX} caracteres)`);
    }
    return { task_id: taskId, user_id: userId, position: i + 1, text, done: step.done === true };
  });
  // Primero se escriben los pasos nuevos encima de los viejos y al final se quita lo que sobra: si algo falla a la
  // mitad no se pierde la lista, solo queda con pasos de más.
  if (rows.length > 0) unwrap(await db.from('task_steps').upsert(rows, { onConflict: 'task_id,position' }));
  unwrap(await db.from('task_steps').delete().eq('task_id', taskId).gt('position', rows.length));
  return listSteps(db, taskId);
}
