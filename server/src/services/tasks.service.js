import { HttpError, unwrap } from '../utils/errors.js';

const FIELDS = 'id, title, description, due_date, status, technique_id, completed_at, created_at';
const STATUSES = ['pending', 'in_progress', 'completed'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Valida el cuerpo de crear/editar una tarea. En PATCH (partial) solo valida lo que llegó.
function parseInput(body, { partial }) {
  const out = {};

  if (!partial || 'title' in body) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 200) {
      throw new HttpError(400, 'title es obligatorio (máximo 200 caracteres)');
    }
    out.title = title;
  }
  if ('description' in body) {
    if (body.description !== null && typeof body.description !== 'string') {
      throw new HttpError(400, 'description debe ser texto');
    }
    out.description = body.description;
  }
  if ('due_date' in body) {
    if (body.due_date !== null && (typeof body.due_date !== 'string' || !DATE_RE.test(body.due_date))) {
      throw new HttpError(400, 'due_date debe tener formato YYYY-MM-DD');
    }
    out.due_date = body.due_date;
  }
  if ('status' in body) {
    if (!STATUSES.includes(body.status)) {
      throw new HttpError(400, `status debe ser uno de: ${STATUSES.join(', ')}`);
    }
    out.status = body.status;
  }
  if ('technique_id' in body) {
    if (body.technique_id !== null && !Number.isInteger(body.technique_id)) {
      throw new HttpError(400, 'technique_id debe ser un número entero o null');
    }
    out.technique_id = body.technique_id;
  }

  if (partial && Object.keys(out).length === 0) {
    throw new HttpError(400, 'No se envió ningún campo para actualizar');
  }
  return out;
}

export async function listTasks(db, { status } = {}) {
  if (status !== undefined && !STATUSES.includes(status)) {
    throw new HttpError(400, `status debe ser uno de: ${STATUSES.join(', ')}`);
  }
  let query = db.from('tasks').select(FIELDS).order('created_at', { ascending: false });
  if (status) query = query.eq('status', status);
  return unwrap(await query);
}

export async function getTask(db, id) {
  return unwrap(await db.from('tasks').select(FIELDS).eq('id', id).single());
}

export async function createTask(db, userId, body = {}) {
  const input = parseInput(body, { partial: false });
  return unwrap(
    await db.from('tasks').insert({ ...input, user_id: userId }).select(FIELDS).single(),
  );
}

export async function updateTask(db, id, body = {}) {
  const input = parseInput(body, { partial: true });
  return unwrap(await db.from('tasks').update(input).eq('id', id).select(FIELDS).single());
}

export async function completeTask(db, id) {
  return unwrap(
    await db.from('tasks').update({ status: 'completed' }).eq('id', id).select(FIELDS).single(),
  );
}

export async function deleteTask(db, id) {
  const rows = unwrap(await db.from('tasks').delete().eq('id', id).select('id'));
  if (rows.length === 0) throw new HttpError(404, 'Recurso no encontrado');
}

// Verifica que la tarea exista y use una de las técnicas indicadas
// (pomodoro, notas Cornell/Feynman y tarjetas dependen de la técnica elegida).
export async function requireTechnique(db, taskId, allowedCodes) {
  const task = await getTask(db, taskId);
  if (task.technique_id == null) {
    throw new HttpError(400, 'La tarea no tiene una técnica de estudio asignada');
  }
  const technique = unwrap(
    await db.from('study_techniques').select('code').eq('id', task.technique_id).single(),
  );
  if (!allowedCodes.includes(technique.code)) {
    throw new HttpError(400, `Esta función requiere la técnica: ${allowedCodes.join(' o ')}`);
  }
  return { task, code: technique.code };
}
