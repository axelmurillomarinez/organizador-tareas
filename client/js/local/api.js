// Adaptador de API del modo «sin cuenta»: responde a las mismas rutas que el servidor
// (server/src/routes/*.js), pero con los datos de este dispositivo. Las pantallas no notan la diferencia.
import { FriendlyError, apiErrorMessage } from '../errors.js';
import { RANKS, TECHNIQUES } from './catalog.js';
import {
  HttpError, NOTE_SHAPES, STATUSES, evaluateEvidence, isUuid, isVerified, nextCompletedAt, nextVerifiedAt,
  parseNoteContent, parsePreferencesInput, parseProfileInput, parseQuizClaim, parseSessionInput, parseTaskInput,
  requireText, taskRowProblem,
} from './rules.js';
import { LOCAL_USER_ID } from './mode.js';
import { newId, readData, update } from './store.js';

const NOT_FOUND = 'Recurso no encontrado';
const BAD_ID = 'Identificador o dato con formato inválido';
const DEFAULT_AVATAR = 'estrella';

// ---------- Ayudas ----------
function findTask(data, id) {
  if (!isUuid(id)) throw new HttpError(400, BAD_ID);
  const task = data.tasks.find((t) => t.id === id);
  if (!task) throw new HttpError(404, NOT_FOUND);
  return task;
}

// La tarea debe existir y usar una de las técnicas indicadas (pomodoro, notas y tarjetas dependen de ella)
function requireTechnique(data, taskId, allowedCodes) {
  const task = findTask(data, taskId);
  if (task.technique_id == null) {
    throw new HttpError(400, 'La tarea no tiene una técnica de estudio asignada');
  }
  const code = TECHNIQUES.find((t) => t.id === task.technique_id)?.code;
  if (!allowedCodes.includes(code)) {
    throw new HttpError(400, `Esta función requiere la técnica: ${allowedCodes.join(' o ')}`);
  }
  return { task, code };
}

// Rango y barra de experiencia (lo mismo que calcula la vista user_progress de la base)
function progressOf(data) {
  const completed = data.tasks.filter((t) => t.status === 'completed').length;
  const current = [...RANKS].reverse().find((r) => r.min_tasks <= completed);
  const next = RANKS.find((r) => r.min_tasks > completed) ?? null;
  return {
    user_id: LOCAL_USER_ID,
    completed_tasks: completed,
    rank_id: current.id,
    rank_name: current.name,
    rank_min_tasks: current.min_tasks,
    next_rank_id: next?.id ?? null,
    next_rank_name: next?.name ?? null,
    next_rank_min_tasks: next?.min_tasks ?? null,
    progress_pct: next
      ? Math.min(100, Math.floor((100 * (completed - current.min_tasks)) / (next.min_tasks - current.min_tasks)))
      : 100,
  };
}

// Más nuevas primero; si dos se crearon en el mismo instante, la que se agregó después va antes
const newestFirst = (rows, field) =>
  rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row[field] < b.row[field] ? 1 : a.row[field] > b.row[field] ? -1 : b.index - a.index))
    .map(({ row }) => row);
const oldestFirst = (rows, field) =>
  rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row[field] < b.row[field] ? -1 : a.row[field] > b.row[field] ? 1 : a.index - b.index))
    .map(({ row }) => row);

// ---------- Tareas ----------
function listTasks(query) {
  const status = query.get('status');
  if (status !== null && !STATUSES.includes(status)) {
    throw new HttpError(400, `status debe ser uno de: ${STATUSES.join(', ')}`);
  }
  const { tasks } = readData();
  return newestFirst(status ? tasks.filter((t) => t.status === status) : tasks, 'created_at');
}

function createTask(body) {
  const input = parseTaskInput(body, { partial: false });
  return update((data) => {
    const now = new Date().toISOString();
    const status = input.status ?? 'pending';
    const row = {
      id: newId(),
      title: input.title,
      description: input.description ?? null,
      due_date: input.due_date ?? null,
      start_at: input.start_at ?? null,
      end_at: input.end_at ?? null,
      status,
      technique_id: input.technique_id ?? null,
      difficulty: input.difficulty ?? null,
      completed_at: nextCompletedAt(null, status, now),
      verified_at: nextVerifiedAt(null, status, false, now),
      created_at: now,
    };
    const bad = taskRowProblem(row);
    if (bad) throw new HttpError(400, bad);
    data.tasks.push(row);
    return row;
  });
}

function changeTask(id, input) {
  return update((data) => {
    const task = findTask(data, id);
    const merged = { ...task, ...input };
    if ('status' in input) {
      const now = new Date().toISOString();
      merged.completed_at = nextCompletedAt(task, input.status, now);
      merged.verified_at = nextVerifiedAt(task, input.status, false, now);
    }
    const bad = taskRowProblem(merged);
    if (bad) throw new HttpError(400, bad);
    Object.assign(task, merged);
    return task;
  });
}

function deleteTask(id) {
  update((data) => {
    findTask(data, id);
    data.tasks = data.tasks.filter((t) => t.id !== id);
    // Lo que depende de la tarea se borra con ella
    data.pomodoro_sessions = data.pomodoro_sessions.filter((s) => s.task_id !== id);
    data.study_notes = data.study_notes.filter((n) => n.task_id !== id);
    data.recall_cards = data.recall_cards.filter((c) => c.task_id !== id);
  });
  return null;
}

// Qué evidencia tiene la tarea y qué le falta para quedar «verificada» (no completa nada)
function verificationOf(data, taskId) {
  const task = findTask(data, taskId);
  if (task.technique_id == null) return { task_id: task.id, ...evaluateEvidence(null) };
  const code = TECHNIQUES.find((t) => t.id === task.technique_id)?.code;
  const evidence = {};
  if (code === 'pomodoro') {
    evidence.focusBlocks = data.pomodoro_sessions.filter((s) => s.task_id === task.id && s.kind === 'focus').length;
  } else if (code === 'cornell' || code === 'feynman') {
    const row = data.study_notes.find((n) => n.task_id === task.id && n.technique_id === task.technique_id);
    evidence.note = row?.content ?? null;
  } else if (code === 'active_recall') {
    evidence.cards = data.recall_cards.filter((c) => c.task_id === task.id).length;
  }
  return { task_id: task.id, ...evaluateEvidence(code, evidence) };
}

// Completa la tarea y devuelve también el progreso actualizado. Siempre se puede completar:
// si no cumple la verificación queda «sin verificar» (verified_at null).
function completeTask(id, body) {
  const quiz = parseQuizClaim(body);
  return update((data) => {
    const task = findTask(data, id);
    const verified = isVerified(verificationOf(data, id), quiz);
    const now = new Date().toISOString();
    task.completed_at = nextCompletedAt(task, 'completed', now);
    task.verified_at = nextVerifiedAt(task, 'completed', verified, now);
    task.status = 'completed';
    return { task, progress: progressOf(data) };
  });
}

// ---------- Pomodoro ----------
function listSessions(taskId) {
  const data = readData();
  requireTechnique(data, taskId, ['pomodoro']);
  return newestFirst(data.pomodoro_sessions.filter((s) => s.task_id === taskId), 'started_at');
}

function createSession(taskId, body) {
  return update((data) => {
    requireTechnique(data, taskId, ['pomodoro']);
    const input = parseSessionInput(body);
    const row = { id: newId(), task_id: taskId, finished_at: null, ...input };
    row.started_at ??= new Date().toISOString();
    if (row.finished_at && row.finished_at < row.started_at) throw new HttpError(400, 'Datos inválidos');
    data.pomodoro_sessions.push(row);
    return {
      id: row.id,
      task_id: row.task_id,
      kind: row.kind,
      duration_min: row.duration_min,
      started_at: row.started_at,
      finished_at: row.finished_at,
    };
  });
}

// ---------- Notas (Cornell / Feynman) ----------
function getNote(taskId) {
  const data = readData();
  const { task, code } = requireTechnique(data, taskId, Object.keys(NOTE_SHAPES));
  const row = data.study_notes.find((n) => n.task_id === taskId && n.technique_id === task.technique_id);
  // Si todavía no hay notas, devuelve la plantilla vacía
  return row ?? { task_id: taskId, technique_id: task.technique_id, content: parseNoteContent(code, {}) };
}

function saveNote(taskId, body) {
  return update((data) => {
    const { task, code } = requireTechnique(data, taskId, Object.keys(NOTE_SHAPES));
    const content = parseNoteContent(code, body.content);
    const row = { task_id: taskId, technique_id: task.technique_id, content, updated_at: new Date().toISOString() };
    const index = data.study_notes.findIndex((n) => n.task_id === taskId && n.technique_id === task.technique_id);
    if (index === -1) data.study_notes.push(row);
    else data.study_notes[index] = row;
    return row;
  });
}

// ---------- Tarjetas (Active Recall) ----------
function listCards(taskId) {
  const data = readData();
  requireTechnique(data, taskId, ['active_recall']);
  return oldestFirst(data.recall_cards.filter((c) => c.task_id === taskId), 'created_at');
}

function createCard(taskId, body) {
  return update((data) => {
    requireTechnique(data, taskId, ['active_recall']);
    const row = {
      id: newId(),
      task_id: taskId,
      question: requireText(body.question, 'question'),
      answer: requireText(body.answer, 'answer'),
      created_at: new Date().toISOString(),
    };
    data.recall_cards.push(row);
    return row;
  });
}

function deleteCard(id) {
  update((data) => {
    if (!isUuid(id)) throw new HttpError(400, BAD_ID);
    if (!data.recall_cards.some((c) => c.id === id)) throw new HttpError(404, NOT_FOUND);
    data.recall_cards = data.recall_cards.filter((c) => c.id !== id);
  });
  return null;
}

// ---------- Preferencias y perfil ----------
const preferencesOf = (p) => ({ task_view: p.task_view ?? 'list', difficulty_order: p.difficulty_order ?? 'desc' });
const profileOf = (p) => ({ nickname: p.nickname ?? null, avatar: p.avatar ?? DEFAULT_AVATAR });

function patchPreferences(body) {
  const input = parsePreferencesInput(body);
  return update((data) => {
    Object.assign(data.preferences, input);
    return preferencesOf(data.preferences);
  });
}

function patchProfile(body) {
  const input = parseProfileInput(body);
  return update((data) => {
    Object.assign(data.profile, input);
    return profileOf(data.profile);
  });
}

// ---------- Rutas ----------
// [método, patrón, función({ params, query, body })]. Las mismas que server/src/routes/*.js
const ROUTES = [
  ['GET', /^\/techniques$/, () => TECHNIQUES],
  ['GET', /^\/ranks$/, () => RANKS],
  ['GET', /^\/progress$/, () => progressOf(readData())],
  ['GET', /^\/preferences$/, () => preferencesOf(readData().preferences)],
  ['PATCH', /^\/preferences$/, ({ body }) => patchPreferences(body)],
  ['GET', /^\/profile$/, () => profileOf(readData().profile)],
  ['PATCH', /^\/profile$/, ({ body }) => patchProfile(body)],

  ['GET', /^\/tasks$/, ({ query }) => listTasks(query)],
  ['POST', /^\/tasks$/, ({ body }) => createTask(body)],
  ['GET', /^\/tasks\/([^/]+)$/, ({ params }) => findTask(readData(), params[0])],
  ['PATCH', /^\/tasks\/([^/]+)$/, ({ params, body }) => changeTask(params[0], parseTaskInput(body, { partial: true }))],
  ['DELETE', /^\/tasks\/([^/]+)$/, ({ params }) => deleteTask(params[0])],
  ['GET', /^\/tasks\/([^/]+)\/verification$/, ({ params }) => verificationOf(readData(), params[0])],
  ['POST', /^\/tasks\/([^/]+)\/complete$/, ({ params, body }) => completeTask(params[0], body)],
  ['GET', /^\/tasks\/([^/]+)\/pomodoro$/, ({ params }) => listSessions(params[0])],
  ['POST', /^\/tasks\/([^/]+)\/pomodoro$/, ({ params, body }) => createSession(params[0], body)],
  ['GET', /^\/tasks\/([^/]+)\/notes$/, ({ params }) => getNote(params[0])],
  ['PUT', /^\/tasks\/([^/]+)\/notes$/, ({ params, body }) => saveNote(params[0], body)],
  ['GET', /^\/tasks\/([^/]+)\/cards$/, ({ params }) => listCards(params[0])],
  ['POST', /^\/tasks\/([^/]+)\/cards$/, ({ params, body }) => createCard(params[0], body)],
  ['DELETE', /^\/cards\/([^/]+)$/, ({ params }) => deleteCard(params[0])],
];

const copy = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)));

// Igual que request() de api.js: devuelve los datos (o null si no hay contenido) o lanza un FriendlyError con .status
export async function localRequest(method, path, body) {
  try {
    const url = new URL(path, 'http://local');
    for (const [verb, pattern, handler] of ROUTES) {
      const match = verb === method ? pattern.exec(url.pathname) : null;
      if (match) return copy(handler({ params: match.slice(1), query: url.searchParams, body: body ?? {} }));
    }
    throw new HttpError(404, NOT_FOUND);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const friendly = new FriendlyError(apiErrorMessage(error.status, error.message));
    friendly.status = error.status;
    throw friendly;
  }
}
