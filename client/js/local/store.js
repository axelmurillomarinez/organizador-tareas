// Almacenamiento del modo «sin cuenta»: todo vive en este dispositivo (localStorage), en un solo
// documento JSON. Cada operación lee el documento, lo cambia y lo vuelve a guardar completo, así
// dos pestañas abiertas no se pisan con copias viejas. Si algo falla al guardar, lo anterior queda intacto.
import { FriendlyError } from '../errors.js';
import { TECHNIQUES } from './catalog.js';
import {
  AVATAR_FORMAT, MAX_STEPS, NOTE_SHAPES, ORDERS, STATUSES, VIEWS,
  cleanNickname, isObject, isRealDate, isUuid, taskRowProblem,
} from './rules.js';

export const DATA_KEY = 'organizador:local:data';
export const APP_ID = 'organizador-tareas';
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024; // una copia más grande que esto no puede ser de esta app
const VERSION = 1;

// Error de los datos guardados en el dispositivo (no se pueden leer, no hay espacio…)
export class LocalDataError extends FriendlyError {
  constructor(message, status = 500) {
    super(message);
    this.status = status;
  }
}

const NO_STORAGE = 'Este navegador no deja guardar datos en el dispositivo (¿navegación privada o almacenamiento bloqueado?).';
const FULL_STORAGE =
  'No hay espacio para guardar más en este dispositivo. Descarga una copia de seguridad y elimina tareas que ya no necesites.';

export function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID solo existe en páginas seguras (https o localhost); abierta por http en la red local no está
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function emptyData() {
  return {
    version: VERSION,
    tasks: [],
    pomodoro_sessions: [],
    study_notes: [],
    recall_cards: [],
    task_steps: [],
    preferences: { task_view: null, difficulty_order: null },
    profile: { nickname: null, avatar: null },
  };
}

// ---------- Validación del documento (al leerlo y al importar una copia) ----------
class Problem extends Error {}
const problem = (detail) => {
  throw new Problem(detail);
};

const iso = (value, what) => {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) problem(`${what} no tiene una fecha válida`);
  return new Date(value).toISOString();
};
const isoOrNull = (value, what) => (value == null ? null : iso(value, what));

function listOf(doc, key) {
  const value = doc[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) problem(`«${key}» no es una lista`);
  return value;
}

function uniqueId(raw, seen, where) {
  if (!isUuid(raw.id)) problem(`${where} no tiene un identificador válido`);
  if (seen.has(raw.id)) problem(`hay identificadores repetidos (${where})`);
  seen.add(raw.id);
  return raw.id;
}

function readTasks(list) {
  const seen = new Set();
  return list.map((raw, i) => {
    const where = `la tarea ${i + 1}`;
    if (!isObject(raw)) problem(`${where} no es válida`);
    const id = uniqueId(raw, seen, where);
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title || title.length > 200) problem(`${where} no tiene un título válido`);
    if (raw.description != null && typeof raw.description !== 'string') problem(`${where} tiene una descripción inválida`);
    if (raw.due_date != null && !isRealDate(raw.due_date)) problem(`${where} tiene una fecha límite inválida`);
    if (!STATUSES.includes(raw.status)) problem(`${where} tiene un estado inválido`);
    if (raw.technique_id != null && !TECHNIQUES.some((t) => t.id === raw.technique_id)) {
      problem(`${where} tiene una técnica de estudio que no existe`);
    }
    const d = raw.difficulty;
    if (d != null && !(Number.isInteger(d) && d >= 1 && d <= 5)) problem(`${where} tiene una dificultad inválida`);
    const completedAt = isoOrNull(raw.completed_at, `${where} (fecha de término)`);
    if ((raw.status === 'completed') !== (completedAt !== null)) problem(`${where} tiene un estado y una fecha de término que no coinciden`);
    const verifiedAt = isoOrNull(raw.verified_at, `${where} (verificación)`);
    if (verifiedAt !== null && raw.status !== 'completed') problem(`${where} está verificada pero no completada`);

    const row = {
      id,
      title,
      description: raw.description ?? null,
      due_date: raw.due_date ?? null,
      start_at: isoOrNull(raw.start_at, `${where} (inicio)`),
      end_at: isoOrNull(raw.end_at, `${where} (fin)`),
      status: raw.status,
      technique_id: raw.technique_id ?? null,
      difficulty: d ?? null,
      subject_id: null,
      completed_at: completedAt,
      verified_at: verifiedAt,
      created_at: iso(raw.created_at, `${where} (fecha de creación)`),
    };
    if (taskRowProblem(row)) problem(`${where} tiene un horario inválido`);
    return row;
  });
}

function readSessions(list, taskIds) {
  const seen = new Set();
  return list.map((raw, i) => {
    const where = `la sesión de Pomodoro ${i + 1}`;
    if (!isObject(raw)) problem(`${where} no es válida`);
    const id = uniqueId(raw, seen, where);
    if (!taskIds.has(raw.task_id)) problem(`${where} pertenece a una tarea que no existe`);
    if (raw.kind !== 'focus' && raw.kind !== 'break') problem(`${where} tiene un tipo inválido`);
    if (!Number.isInteger(raw.duration_min) || raw.duration_min < 1 || raw.duration_min > 180) {
      problem(`${where} tiene una duración inválida`);
    }
    const startedAt = iso(raw.started_at, where);
    const finishedAt = isoOrNull(raw.finished_at, where);
    if (finishedAt && finishedAt < startedAt) problem(`${where} termina antes de empezar`);
    return { id, task_id: raw.task_id, kind: raw.kind, duration_min: raw.duration_min, started_at: startedAt, finished_at: finishedAt };
  });
}

function readNotes(list, taskIds) {
  const seen = new Set();
  return list.map((raw, i) => {
    const where = `la nota ${i + 1}`;
    if (!isObject(raw)) problem(`${where} no es válida`);
    if (!taskIds.has(raw.task_id)) problem(`${where} pertenece a una tarea que no existe`);
    const technique = TECHNIQUES.find((t) => t.id === raw.technique_id);
    const shape = technique && NOTE_SHAPES[technique.code];
    if (!shape) problem(`${where} es de una técnica que no usa notas`);
    const pair = `${raw.task_id}/${raw.technique_id}`;
    if (seen.has(pair)) problem(`hay notas repetidas (${where})`);
    seen.add(pair);
    if (!isObject(raw.content)) problem(`${where} no tiene contenido válido`);
    const content = {};
    for (const key of shape) {
      const value = raw.content[key] ?? '';
      if (typeof value !== 'string') problem(`${where} tiene un campo que no es texto`);
      content[key] = value;
    }
    return { task_id: raw.task_id, technique_id: raw.technique_id, content, updated_at: iso(raw.updated_at, where) };
  });
}

function readCards(list, taskIds) {
  const seen = new Set();
  return list.map((raw, i) => {
    const where = `la tarjeta ${i + 1}`;
    if (!isObject(raw)) problem(`${where} no es válida`);
    const id = uniqueId(raw, seen, where);
    if (!taskIds.has(raw.task_id)) problem(`${where} pertenece a una tarea que no existe`);
    const text = (value) => {
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!trimmed || trimmed.length > 2000) problem(`${where} tiene una pregunta o respuesta inválida`);
      return trimmed;
    };
    const box = raw.box ?? 1;
    if (!Number.isInteger(box) || box < 1 || box > 5) problem(`${where} tiene una caja inválida`);
    if (raw.next_review != null && !isRealDate(raw.next_review)) problem(`${where} tiene una fecha de repaso inválida`);
    return {
      id,
      task_id: raw.task_id,
      question: text(raw.question),
      answer: text(raw.answer),
      created_at: iso(raw.created_at, where),
      box,
      next_review: raw.next_review ?? null,
      last_reviewed_at: isoOrNull(raw.last_reviewed_at, `${where} (último repaso)`),
    };
  });
}

function readSteps(list, taskIds) {
  const seen = new Set();
  return list.map((raw, i) => {
    const where = `el paso pequeño ${i + 1}`;
    if (!isObject(raw)) problem(`${where} no es válido`);
    if (!taskIds.has(raw.task_id)) problem(`${where} pertenece a una tarea que no existe`);
    if (!Number.isInteger(raw.position) || raw.position < 1 || raw.position > MAX_STEPS) problem(`${where} tiene una posición inválida`);
    const pair = `${raw.task_id}/${raw.position}`;
    if (seen.has(pair)) problem(`hay pasos pequeños repetidos (${where})`);
    seen.add(pair);
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!text || text.length > 200) problem(`${where} no tiene un texto válido`);
    if (typeof raw.done !== 'boolean') problem(`${where} tiene una casilla inválida`);
    return { task_id: raw.task_id, position: raw.position, text, done: raw.done };
  });
}

function readPreferences(raw) {
  if (raw === undefined) return { task_view: null, difficulty_order: null };
  if (!isObject(raw)) problem('las preferencias no son válidas');
  if (raw.task_view != null && !VIEWS.includes(raw.task_view)) problem('las preferencias tienen una vista inválida');
  if (raw.difficulty_order != null && !ORDERS.includes(raw.difficulty_order)) problem('las preferencias tienen un orden inválido');
  return { task_view: raw.task_view ?? null, difficulty_order: raw.difficulty_order ?? null };
}

function readProfile(raw) {
  if (raw === undefined) return { nickname: null, avatar: null };
  if (!isObject(raw)) problem('el perfil no es válido');
  let nickname = null;
  if (raw.nickname != null) {
    try {
      nickname = cleanNickname(raw.nickname, { filtered: false });
    } catch {
      problem('el apodo del perfil no es válido');
    }
    if (nickname !== raw.nickname) problem('el apodo del perfil no es válido');
  }
  if (raw.avatar != null && !(typeof raw.avatar === 'string' && AVATAR_FORMAT.test(raw.avatar))) {
    problem('el avatar del perfil no es válido');
  }
  return { nickname, avatar: raw.avatar ?? null };
}

// Devuelve el documento limpio (solo los campos conocidos) o lanza un Problem con el motivo.
function parseData(doc) {
  if (!isObject(doc)) problem('el contenido no es válido');
  if (doc.version !== VERSION) {
    problem(typeof doc.version === 'number' && doc.version > VERSION
      ? 'se guardó con una versión más nueva de la app'
      : 'no se reconoce su versión');
  }
  const tasks = readTasks(listOf(doc, 'tasks'));
  const taskIds = new Set(tasks.map((t) => t.id));
  return {
    version: VERSION,
    tasks,
    pomodoro_sessions: readSessions(listOf(doc, 'pomodoro_sessions'), taskIds),
    study_notes: readNotes(listOf(doc, 'study_notes'), taskIds),
    recall_cards: readCards(listOf(doc, 'recall_cards'), taskIds),
    task_steps: readSteps(listOf(doc, 'task_steps'), taskIds),
    preferences: readPreferences(doc.preferences),
    profile: readProfile(doc.profile),
  };
}

// ---------- Lectura y escritura ----------
function getRaw() {
  try {
    return localStorage.getItem(DATA_KEY);
  } catch {
    throw new LocalDataError(NO_STORAGE);
  }
}

const unreadable = (detail) =>
  new LocalDataError(`Los datos guardados en este dispositivo no se pueden leer (${detail}). No se modificó nada.`);

export function readData() {
  const raw = getRaw();
  if (raw === null) return emptyData();
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw unreadable('el archivo guardado está dañado');
  }
  try {
    return parseData(doc);
  } catch (error) {
    if (error instanceof Problem) throw unreadable(error.message);
    throw error;
  }
}

const isQuotaError = (error) =>
  error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error?.code === 22 || error?.code === 1014;

export function writeData(data) {
  const text = JSON.stringify(data);
  try {
    localStorage.setItem(DATA_KEY, text);
  } catch (error) {
    // setItem es todo o nada: si no cabe, lo que ya estaba guardado sigue igual
    throw isQuotaError(error) ? new LocalDataError(FULL_STORAGE, 413) : new LocalDataError(NO_STORAGE);
  }
}

// Lee, aplica el cambio y guarda. Si el cambio lanza un error, no se guarda nada.
export function update(change) {
  const data = readData();
  const result = change(data);
  writeData(data);
  return result;
}

// ---------- Copia de seguridad, importar y borrar ----------
export const readRaw = getRaw;

export function exportBackup() {
  return JSON.stringify({ app: APP_ID, exported_at: new Date().toISOString(), ...readData() }, null, 2);
}

// Valida la copia completa. Si algo no cuadra se rechaza entera: nunca se importa a medias.
export function parseBackup(text) {
  const reject = (detail) => new FriendlyError(`Esa copia no se puede importar: ${detail}. No se cambió nada.`);
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw reject('el archivo no es una copia de esta app');
  }
  if (!isObject(doc) || doc.app !== APP_ID) throw reject('el archivo no es una copia de esta app');
  try {
    return parseData(doc);
  } catch (error) {
    if (error instanceof Problem) throw reject(error.message);
    throw error;
  }
}

export function replaceData(data) {
  writeData(data);
}

export function wipeData() {
  try {
    localStorage.removeItem(DATA_KEY);
  } catch {
    throw new LocalDataError(NO_STORAGE);
  }
}

export function countsOf(data) {
  return {
    tasks: data.tasks.length,
    notes: data.study_notes.length,
    cards: data.recall_cards.length,
    sessions: data.pomodoro_sessions.length,
  };
}
