// Reglas del modo «sin cuenta»: validan lo que llega igual que lo hacen el servidor
// (server/src/services/*.js) y la base de datos (db/schema.sql). Los mensajes son los mismos.
// Hay pruebas que comparan estas reglas con las del servidor: si cambias unas, cambia las otras.
import { TECHNIQUES } from './catalog.js';
import { isNicknameClean } from './nicknameFilter.js';

// Error con código HTTP, como el del servidor. local/api.js lo convierte en el error que ven las pantallas.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const STATUSES = ['pending', 'in_progress', 'completed'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Fecha y hora con zona horaria explícita (Z o ±hh:mm), p. ej. 2026-12-01T18:00:00-06:00
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// ¿Es una fecha que existe en el calendario? (no el 31 de febrero)
export function isRealDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// ---------- Tareas ----------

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
// lo demás lo vigila checkTaskRow (como lo hace la restricción tasks_schedule_check en la base).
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
export function parseTaskInput(body, { partial }) {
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
    if (body.description !== null && body.description.length > 2000) {
      throw new HttpError(400, 'La descripción es demasiado larga (máximo 2000 caracteres).');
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

  if (partial && Object.keys(out).length === 0) {
    throw new HttpError(400, 'No se envió ningún campo para actualizar');
  }
  return out;
}

// Lo que en el modo con cuenta vigila la base de datos con la fila ya completa (restricciones
// y claves foráneas). Devuelve el mensaje del problema, o null si la fila es válida.
export function taskRowProblem(row) {
  if (row.due_date != null && !isRealDate(row.due_date)) return 'Datos inválidos';
  const { start_at: start, end_at: end, due_date: due } = row;
  if (start && !end) return 'Datos inválidos'; // «Desde» necesita «Hasta»
  if (start && end && Date.parse(start) >= Date.parse(end)) return 'Datos inválidos';
  if (end && !due) return 'Datos inválidos'; // «Hasta» necesita fecha límite
  if (row.technique_id != null && !TECHNIQUES.some((t) => t.id === row.technique_id)) return 'Referencia inválida';
  if (row.verified_at != null && row.status !== 'completed') return 'Datos inválidos'; // solo una completada puede estar verificada
  return null;
}

// completed_at lo decide la app, no la persona (igual que el disparador set_task_completed_at de la base)
export function nextCompletedAt(oldRow, status, now) {
  if (status !== 'completed') return null;
  if (!oldRow || oldRow.status !== 'completed') return now;
  return oldRow.completed_at;
}

// verified_at también lo decide la app, igual que el disparador de la base: solo se fija en el
// momento de completar (si cumplió la verificación), no cambia después y se borra al reabrir.
export function nextVerifiedAt(oldRow, status, verified, now) {
  if (status !== 'completed') return null;
  if (!oldRow) return null; // una tarea creada ya completada no está verificada
  if (oldRow.status !== 'completed') return verified ? now : null;
  return oldRow.verified_at ?? null;
}

// ---------- Verificador de tareas ----------
// Copia de server/src/services/verifier.service.js: si cambias una regla allá, cámbiala aquí también.
export const MIN_FOCUS_BLOCKS = 1; // Pomodoro: bloques de enfoque guardados
export const MIN_CARDS = 4; // Active Recall: tarjetas
export const QUIZ_QUESTIONS = 3; // Active Recall: preguntas de la mini-prueba
export const QUIZ_PASS = 2; // Active Recall: aciertos para aprobarla
export const QUIZ_CLAIMS = ['passed', 'none', 'failed'];

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

const EVIDENCE_RULES = {
  pomodoro: (evidence) => {
    const have = evidence.focusBlocks ?? 0;
    return [
      {
        key: 'focus_blocks',
        label: `Al menos ${MIN_FOCUS_BLOCKS} bloque de enfoque guardado (tienes ${have})`,
        ok: have >= MIN_FOCUS_BLOCKS,
      },
    ];
  },
  cornell: (evidence) => [
    { key: 'notes', label: 'Apuntes con texto', ok: hasText(evidence.note?.notes) },
    { key: 'summary', label: 'Resumen con texto', ok: hasText(evidence.note?.summary) },
  ],
  feynman: (evidence) => [
    { key: 'explanation', label: 'Explicación con tus palabras', ok: hasText(evidence.note?.explanation) },
    { key: 'simplified', label: 'Versión simplificada con texto', ok: hasText(evidence.note?.simplified) },
  ],
  active_recall: (evidence) => {
    const have = evidence.cards ?? 0;
    return [
      {
        key: 'cards',
        label: `Al menos ${MIN_CARDS} tarjetas (tienes ${have})`,
        ok: have >= MIN_CARDS,
      },
    ];
  },
};

// code: code de la técnica (o null). evidence: { focusBlocks, note, cards }.
// Devuelve { applies, technique, ready, checks, quiz }.
export function evaluateEvidence(code, evidence = {}) {
  const rule = code != null && Object.hasOwn(EVIDENCE_RULES, code) ? EVIDENCE_RULES[code] : null;
  if (!rule) return { applies: false, technique: code ?? null, ready: true, checks: [], quiz: null };
  const checks = rule(evidence);
  return {
    applies: true,
    technique: code,
    ready: checks.every((check) => check.ok),
    checks,
    quiz:
      code === 'active_recall'
        ? { questions: QUIZ_QUESTIONS, pass: QUIZ_PASS, min_cards: MIN_CARDS }
        : null,
  };
}

// Valida el aviso opcional de la mini-prueba que llega en el cuerpo de POST /complete.
export function parseQuizClaim(body) {
  const quiz = body?.quiz;
  if (quiz === undefined || quiz === null) return null;
  if (!QUIZ_CLAIMS.includes(quiz)) {
    throw new HttpError(400, `quiz debe ser uno de: ${QUIZ_CLAIMS.join(', ')}`);
  }
  return quiz;
}

// ¿Queda verificada? Con la evidencia completa; en Active Recall, además, la mini-prueba
// aprobada o la opción de solo contar tarjetas.
export function isVerified(verification, quiz) {
  if (!verification.applies || !verification.ready) return false;
  if (verification.technique === 'active_recall') return quiz === 'passed' || quiz === 'none';
  return true;
}

// ---------- Pomodoro ----------
const KINDS = ['focus', 'break'];

function parseDate(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new HttpError(400, `${field} debe ser una fecha ISO válida`);
  }
  return new Date(value).toISOString();
}

export function parseSessionInput(body) {
  if (!KINDS.includes(body.kind)) {
    throw new HttpError(400, `kind debe ser uno de: ${KINDS.join(', ')}`);
  }
  if (!Number.isInteger(body.duration_min) || body.duration_min < 1 || body.duration_min > 180) {
    throw new HttpError(400, 'duration_min debe ser un entero entre 1 y 180');
  }
  const row = { kind: body.kind, duration_min: body.duration_min };
  if (body.started_at != null) row.started_at = parseDate(body.started_at, 'started_at');
  if (body.finished_at != null) row.finished_at = parseDate(body.finished_at, 'finished_at');
  return row;
}

// ---------- Notas (Cornell / Feynman) ----------
// Campos de texto de cada plantilla
export const NOTE_SHAPES = {
  cornell: ['cues', 'notes', 'summary'],
  feynman: ['explanation', 'gaps', 'simplified'],
};

export function parseNoteContent(code, content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new HttpError(400, 'content debe ser un objeto');
  }
  const out = {};
  for (const key of NOTE_SHAPES[code]) {
    const value = content[key] ?? '';
    if (typeof value !== 'string') {
      throw new HttpError(400, `content.${key} debe ser texto`);
    }
    out[key] = value;
  }
  // Mismo tope que el servidor (JSON en bytes)
  if (new TextEncoder().encode(JSON.stringify(out)).length > 5000) {
    throw new HttpError(400, 'Las notas son demasiado largas (máximo 5 KB de texto en total).');
  }
  return out;
}

// ---------- Tarjetas (Active Recall) ----------
export function requireText(value, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 2000) {
    throw new HttpError(400, `${field} es obligatorio (máximo 2000 caracteres)`);
  }
  return text;
}

// ---------- Preferencias de la lista ----------
export const VIEWS = ['list', 'difficulty', 'kanban'];
export const ORDERS = ['desc', 'asc'];

export function parsePreferencesInput(body) {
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
  return input;
}

// ---------- Perfil: apodo y avatar ----------
// Mismas claves que client/js/avatars.js y server/src/services/profile.service.js.
export const AVATAR_KEYS = [
  'zorro', 'panda', 'gato', 'perro', 'buho', 'pulpo',
  'rana', 'koala', 'leon', 'cohete', 'estrella', 'libro',
];
export const AVATAR_FORMAT = /^[a-z0-9_]{1,24}$/;

const NICKNAME_MIN = 2;
const NICKNAME_MAX = 20;
const LETTERS = 'A-Za-z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF\\u0100-\\u017F';
const NICKNAME_CHARS = new RegExp(`^[${LETTERS} _.-]+$`);
const HAS_LETTER_OR_DIGIT = new RegExp(`[${LETTERS}]`);
const LOOKS_LIKE_DOMAIN = /\.[A-Za-z]{2}/;

// Devuelve el apodo limpio (o null si lo dejó vacío) o lanza un 400 con un mensaje para la persona.
// filtered: false omite el filtro de apodos ofensivos. Solo se usa al leer lo que ya estaba guardado
// en el dispositivo (así un apodo anterior al filtro no hace que los datos se vean dañados).
export function cleanNickname(value, { filtered = true } = {}) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'El apodo debe ser texto');
  const nickname = value.normalize('NFC').trim().replace(/ {2,}/g, ' ');
  if (nickname === '') return null;

  const length = Array.from(nickname).length;
  if (length < NICKNAME_MIN) throw new HttpError(400, `El apodo debe tener al menos ${NICKNAME_MIN} caracteres`);
  if (length > NICKNAME_MAX) throw new HttpError(400, `El apodo puede tener hasta ${NICKNAME_MAX} caracteres`);
  if (!NICKNAME_CHARS.test(nickname)) {
    throw new HttpError(400, 'El apodo solo puede tener letras, números, espacios y los signos _ . -');
  }
  if (!HAS_LETTER_OR_DIGIT.test(nickname)) {
    throw new HttpError(400, 'El apodo debe tener al menos una letra o un número');
  }
  if (LOOKS_LIKE_DOMAIN.test(nickname)) {
    throw new HttpError(400, 'El apodo no puede parecer un enlace: después de un punto no pueden ir dos letras');
  }
  if (filtered && !isNicknameClean(nickname)) throw new HttpError(400, 'Ese apodo no está permitido. Prueba con otro.');
  return nickname;
}

export function parseProfileInput(body) {
  const input = {};
  if ('nickname' in body) input.nickname = cleanNickname(body.nickname);
  if ('avatar' in body) {
    if (!AVATAR_KEYS.includes(body.avatar)) throw new HttpError(400, 'Ese avatar no existe');
    input.avatar = body.avatar;
  }
  if (Object.keys(input).length === 0) {
    throw new HttpError(400, 'No se envió ningún campo para actualizar');
  }
  return input;
}
