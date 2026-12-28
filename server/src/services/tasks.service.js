import { HttpError, unwrap } from '../utils/errors.js';

const FIELDS =
  'id, title, description, due_date, start_at, end_at, status, technique_id, difficulty, completed_at, verified_at, created_at, subject_id';
const STATUSES = ['pending', 'in_progress', 'completed'];
const DESCRIPTION_MAX = 2000; // el mismo tope que la base de datos (topes por cuenta)
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Fecha y hora con zona horaria explícita (Z o ±hh:mm), p. ej. 2026-12-01T18:00:00-06:00
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

// Devuelve la fecha y hora en formato ISO (UTC) o null. Rechaza formatos sin zona horaria
// y fechas que no existen (como el 31 de febrero).
function parseDateTime(value, name) {
  if (value === null) return null;
  const match = typeof value === 'string' ? DATETIME_RE.exec(value) : null;
  const message = `${name} debe ser fecha y hora con zona horaria (ej. 2026-12-01T18:00:00-06:00) o null`;
  if (!match || Number.isNaN(Date.parse(value))) throw new HttpError(400, message);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new HttpError(400, message);
  }
  return new Date(value).toISOString();
}

// Reglas del horario entre sí. En PATCH solo se comparan los campos que llegaron;
// lo demás lo vigila la restricción tasks_schedule_check de la base de datos.
function checkSchedule(out, { partial }) {
  const sent = (key) => !partial || key in out;
  const { due_date: due = null, start_at: start = null, end_at: end = null } = out;
  if (start && sent('end_at') && !end) {
    throw new HttpError(400, 'start_at requiere end_at (para usar "Desde" hay que poner "Hasta")');
  }
  if (end && sent('due_date') && !due) {
    throw new HttpError(400, 'end_at requiere due_date (la hora límite necesita una fecha límite)');
  }
  if (start && end && Date.parse(start) >= Date.parse(end)) {
    throw new HttpError(400, 'start_at debe ser anterior a end_at');
  }
}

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
    if (body.description !== null && body.description.length > DESCRIPTION_MAX) {
      throw new HttpError(400, `La descripción es demasiado larga (máximo ${DESCRIPTION_MAX} caracteres).`);
    }
    out.description = body.description;
  }
  if ('due_date' in body) {
    if (body.due_date !== null && (typeof body.due_date !== 'string' || !DATE_RE.test(body.due_date))) {
      throw new HttpError(400, 'due_date debe tener formato YYYY-MM-DD');
    }
    out.due_date = body.due_date;
  }
  if ('start_at' in body) out.start_at = parseDateTime(body.start_at, 'start_at');
  if ('end_at' in body) out.end_at = parseDateTime(body.end_at, 'end_at');
  checkSchedule(out, { partial });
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
  // Dificultad: entero del 1 al 5, o null para «Sin dificultad»
  if ('difficulty' in body) {
    const d = body.difficulty;
    if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 5)) {
      throw new HttpError(400, 'difficulty debe ser un número entero del 1 al 5 o null');
    }
    out.difficulty = d;
  }

  // Materia de la persona (fase 12) o null para quitarla. Que sea suya lo vigila la base de datos.
  if ('subject_id' in body) {
    if (body.subject_id !== null && !(typeof body.subject_id === 'string' && UUID_RE.test(body.subject_id))) {
      throw new HttpError(400, 'subject_id debe ser un identificador de materia o null');
    }
    out.subject_id = body.subject_id;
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

// verified: true si la tarea cumplió la verificación (ver verifier.service.js). La base de datos
// fija verified_at con su propia hora y solo en el momento de completar; aquí solo se pide.
export async function completeTask(db, id, { verified = false } = {}) {
  const changes = { status: 'completed', verified_at: verified ? new Date().toISOString() : null };
  return unwrap(await db.from('tasks').update(changes).eq('id', id).select(FIELDS).single());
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
