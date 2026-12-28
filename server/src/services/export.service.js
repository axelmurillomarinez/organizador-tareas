import { HttpError, unwrap } from '../utils/errors.js';
import { getOnlineState, rpc } from './online.service.js';
import { getPreferences } from './preferences.service.js';
import { getProfile } from './profile.service.js';
import { listTechniques } from './techniques.service.js';

// «Descargar mis datos»: todo lo que la persona guardó, en un solo objeto. Solo datos propios:
// amigos, grupos, bloqueos, invitaciones y reportes son datos de otras personas y no entran.

// Supabase devuelve como máximo 1000 filas por consulta (valor por defecto del proyecto). Los topes por
// cuenta permiten más (3000 tareas, 6000 sesiones), así que cada tabla se lee por páginas: un respaldo
// al que le faltan filas sin avisar es peor que no tenerlo.
// shortcut: da por hecho que «Max rows» de Supabase vale 1000; si se baja de eso, una página corta pasaría por la última y faltarían filas sin avisar.
export const PAGE_SIZE = 1000;
const MAX_PAGES = 100; // freno por si el servidor ignorara el rango y nunca devolviera una página corta

const TASK_FIELDS =
  'id, title, description, due_date, start_at, end_at, status, technique_id, difficulty, completed_at, verified_at, created_at, subject_id';
const NOTE_FIELDS = 'id, task_id, technique_id, content, updated_at';
const CARD_FIELDS = 'id, task_id, question, answer, created_at, box, next_review, last_reviewed_at';
const SUBJECT_FIELDS = 'id, name, created_at';
const STEP_FIELDS = 'id, task_id, position, text, done, created_at';
const DAY_FIELDS = 'day';
const SESSION_FIELDS = 'id, task_id, kind, duration_min, started_at, finished_at';

// Lee todas las filas de la persona en una tabla. Orden fijo (fecha e id) para que entre páginas
// ninguna fila se repita ni se salte. El filtro por user_id se suma al RLS por si éste fallara.
async function readAll(db, table, fields, userId, orderBy, tieBreak = 'id') {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const chunk = unwrap(
      await db
        .from(table)
        .select(fields)
        .eq('user_id', userId)
        .order(orderBy, { ascending: true })
        .order(tieBreak, { ascending: true })
        .range(from, from + PAGE_SIZE - 1),
    );
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) return rows;
  }
  throw new HttpError(500, 'No se pudieron reunir tus datos porque son demasiados');
}

// Tus cuestionarios personales con sus preguntas y respuestas correctas (los lee la base de datos con tu sesión: son
// pocos, máximo 30, así que se piden uno por uno) y tu mejor y última calificación de cada uno.
async function exportQuizzes(db) {
  const list = await rpc(db, 'list_quizzes', { p_group_id: null, p_subject_id: null });
  const rows = [];
  for (const q of list?.quizzes ?? []) {
    const full = await rpc(db, 'get_quiz', { p_id: q.id });
    rows.push({
      id: q.id,
      title: q.title,
      subject_id: q.subject_id ?? null,
      attempts: q.attempts,
      best_pct: q.best_pct ?? null,
      last_pct: q.last_pct ?? null,
      questions: (full?.questions ?? []).map(({ kind, prompt, options, answer }) => ({ kind, prompt, options: options ?? null, answer })),
    });
  }
  return rows;
}

export async function exportMyData(db, user) {
  const [profile, preferences, online, techniques, tasks, notes, cards, sessions, subjects, steps, quizzes, studyDays] = await Promise.all([
    getProfile(db, user.id),
    getPreferences(db, user.id),
    getOnlineState(db),
    listTechniques(db),
    readAll(db, 'tasks', TASK_FIELDS, user.id, 'created_at'),
    readAll(db, 'study_notes', NOTE_FIELDS, user.id, 'updated_at'),
    readAll(db, 'recall_cards', CARD_FIELDS, user.id, 'created_at'),
    readAll(db, 'pomodoro_sessions', SESSION_FIELDS, user.id, 'started_at'),
    readAll(db, 'subjects', SUBJECT_FIELDS, user.id, 'created_at'),
    readAll(db, 'task_steps', STEP_FIELDS, user.id, 'created_at'),
    exportQuizzes(db),
    readAll(db, 'activity_days', DAY_FIELDS, user.id, 'day', 'day'),
  ]);
  // Se muestra el código de la técnica (pomodoro, cornell…) y no el número interno
  const code = new Map(techniques.map((t) => [t.id, t.code]));
  const withTechnique = ({ technique_id: id, ...row }) => ({ ...row, technique: code.get(id) ?? null });

  return {
    app: 'organizador-tareas-datos',
    exported_at: new Date().toISOString(),
    account: { email: user.email ?? null, created_at: user.created_at ?? null },
    profile,
    preferences,
    online: {
      enabled: online.enabled,
      friend_code: online.friend_code,
      age_declared: online.age_declared,
      notice_version: online.notice_version,
      show_in_rankings: online.show_in_rankings,
      show_studying: online.show_studying,
    },
    tasks: tasks.map(withTechnique),
    study_notes: notes.map(withTechnique),
    recall_cards: cards,
    pomodoro_sessions: sessions,
    subjects,
    task_steps: steps,
    quizzes,
    study_days: studyDays.map((row) => row.day),
    not_included:
      'Amigos, solicitudes, grupos, bloqueos, invitaciones y reportes: son datos de otras personas y no se incluyen. Tampoco van las fotos que subiste (apuntes, temarios y perfil) ni los cuestionarios que contestaste de una clase.',
  };
}
