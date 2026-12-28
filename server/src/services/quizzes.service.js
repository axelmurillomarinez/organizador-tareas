import { HttpError } from '../utils/errors.js';
import { rpcAction, assertId } from './online.service.js';

// Cuestionarios hechos a mano, sin IA (fase 12). Los puede crear cualquier persona con cuenta (personales, con una
// materia opcional) y el maestro los publica en su clase. Cuatro tipos de pregunta: choice (opción múltiple de 2 a 5,
// answer = número de la opción desde 0), true_false (answer = true/false), short (answer = lista de 1 a 5 textos
// aceptados; se compara sin mayúsculas ni acentos) y open (abierta, el alumno se autoevalúa y NO se califica).
// Todo se califica en la base de datos (submit_quiz): el alumno nunca recibe las respuestas antes de contestar.
// Aprobar con 70 % o más un cuestionario con al menos 5 preguntas calificables suma 1 punto de rango, una vez por
// cuestionario y hasta 3 al día. El ranking mensual de amigos no cuenta estos puntos.
const TITLE_INPUT_MAX = 400; // la base de datos acepta hasta 80; más de esto ni se envía

function parseSave(body) {
  const title = typeof body.title === 'string' ? body.title : '';
  if (title.length > TITLE_INPUT_MAX) throw new HttpError(400, 'El título del cuestionario debe tener entre 1 y 80 caracteres');
  const ref = (value) => (value == null || value === '' ? null : assertId(value));
  if (!Array.isArray(body.questions)) throw new HttpError(400, 'El cuestionario necesita una lista de preguntas');
  return { title, subjectId: ref(body.subject_id), groupId: ref(body.group_id), questions: body.questions };
}

// ?group_id= (los de una clase en la que estás) o ?subject_id= (tus personales de esa materia); sin nada: tus personales.
export async function listQuizzes(db, query = {}) {
  const result = await rpcAction(db, 'list_quizzes', {
    p_group_id: query.group_id ? assertId(query.group_id) : null,
    p_subject_id: query.subject_id ? assertId(query.subject_id) : null,
  });
  return (result.quizzes ?? []).map((q) => ({
    id: q.id, title: q.title, subject_id: q.subject_id ?? null, group_id: q.group_id ?? null, is_owner: q.is_owner === true,
    questions: q.questions, graded: q.graded, attempts: q.attempts, best_pct: q.best_pct ?? null, last_pct: q.last_pct ?? null,
  }));
}

// Quien lo creó recibe también la respuesta correcta de cada pregunta (answer).
export async function getQuiz(db, id) {
  const result = await rpcAction(db, 'get_quiz', { p_id: assertId(id) });
  const { ok, ...quiz } = result;
  return quiz;
}

export async function createQuiz(db, body = {}) {
  const { title, subjectId, groupId, questions } = parseSave(body);
  const result = await rpcAction(db, 'save_quiz', { p_id: null, p_title: title, p_subject_id: subjectId, p_group_id: groupId, p_questions: questions });
  return { id: result.id };
}

// Reemplaza el título, la materia y todas las preguntas (las calificaciones guardadas se conservan).
export async function updateQuiz(db, id, body = {}) {
  const { title, subjectId, groupId, questions } = parseSave(body);
  const result = await rpcAction(db, 'save_quiz', { p_id: assertId(id), p_title: title, p_subject_id: subjectId, p_group_id: groupId, p_questions: questions });
  return { id: result.id };
}

export async function deleteQuiz(db, id) {
  await rpcAction(db, 'delete_quiz', { p_id: assertId(id) });
  return { ok: true };
}

// body: { answers: { "<id de la pregunta>": respuesta } }. choice: número; true_false: true/false; short: texto;
// open: 'knew' o 'missed' (solo para practicar, no se califica).
export async function submitQuiz(db, id, body = {}) {
  if (!body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
    throw new HttpError(400, 'answers debe ser un objeto con la respuesta de cada pregunta');
  }
  const result = await rpcAction(db, 'submit_quiz', { p_id: assertId(id), p_answers: body.answers });
  return {
    correct: result.correct,
    graded: result.graded,
    pct: result.pct ?? null,
    credit: result.credit,
    results: (result.results ?? []).map((r) => ({ id: r.id, correct: typeof r.correct === 'boolean' ? r.correct : null, expected: r.expected })),
  };
}

// Calificaciones de una clase, solo para su maestro: los cuestionarios que él publicó y, por alumno, intentos y mejor y
// última calificación. Un alumno que no aceptó el aviso de privacidad versión 6 trae shared = false y results = null.
export async function getClassQuizResults(db, groupId) {
  const result = await rpcAction(db, 'class_quiz_results', { p_group_id: assertId(groupId) });
  return {
    quizzes: (result.quizzes ?? []).map((q) => ({ id: q.id, title: q.title, graded: q.graded })),
    students: (result.students ?? []).map((s) => ({
      id: s.id,
      nickname: s.nickname ?? null,
      avatar: s.avatar ?? 'estrella',
      shared: s.shared === true,
      results: s.shared === true && Array.isArray(s.results)
        ? s.results.map((r) => ({ quiz_id: r.quiz_id, attempts: r.attempts, best_pct: r.best_pct ?? null, last_pct: r.last_pct ?? null }))
        : null,
    })),
  };
}
