import { HttpError, unwrap } from '../utils/errors.js';

// Preferencias de la lista de tareas del usuario (columnas opcionales de profiles).
// En la base, null significa «valor por defecto»; aquí siempre se devuelve un valor concreto.
const VIEWS = ['list', 'difficulty', 'kanban'];
const ORDERS = ['desc', 'asc'];
const FIELDS = 'task_view, difficulty_order';

function withDefaults(row) {
  return {
    task_view: row.task_view ?? 'list',
    difficulty_order: row.difficulty_order ?? 'desc',
  };
}

export async function getPreferences(db, userId) {
  const row = unwrap(await db.from('profiles').select(FIELDS).eq('id', userId).maybeSingle());
  if (!row) throw new HttpError(404, 'Perfil no encontrado');
  return withDefaults(row);
}

// PATCH parcial: solo valida y guarda lo que llegó.
export async function updatePreferences(db, userId, body = {}) {
  const input = {};
  if ('task_view' in body) {
    if (!VIEWS.includes(body.task_view)) {
      throw new HttpError(400, `task_view debe ser uno de: ${VIEWS.join(', ')}`);
    }
    input.task_view = body.task_view;
  }
  if ('difficulty_order' in body) {
    if (!ORDERS.includes(body.difficulty_order)) {
      throw new HttpError(400, `difficulty_order debe ser uno de: ${ORDERS.join(', ')}`);
    }
    input.difficulty_order = body.difficulty_order;
  }
  if (Object.keys(input).length === 0) {
    throw new HttpError(400, 'No se envió ningún campo para actualizar');
  }

  const row = unwrap(
    await db.from('profiles').update(input).eq('id', userId).select(FIELDS).maybeSingle(),
  );
  if (!row) throw new HttpError(404, 'Perfil no encontrado');
  return withDefaults(row);
}
