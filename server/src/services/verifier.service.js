import { HttpError, unwrap } from '../utils/errors.js';
import { getTask } from './tasks.service.js';

// Verificador de tareas (sin IA): al finalizar una tarea con técnica se comprueba que haya
// evidencia de que se usó. No bloquea nada: una tarea que no cumple se puede finalizar igual
// y queda «sin verificar» (tasks.verified_at = null). No afecta a los rangos.
//
// Estas reglas están copiadas en client/js/local/rules.js (modo sin cuenta): si cambias una
// aquí, cámbiala allá también.
export const MIN_FOCUS_BLOCKS = 1; // Pomodoro: bloques de enfoque guardados
export const MIN_CARDS = 4; // Active Recall: tarjetas
export const QUIZ_QUESTIONS = 3; // Active Recall: preguntas de la mini-prueba
export const QUIZ_PASS = 2; // Active Recall: aciertos para aprobarla

// Lo que el cliente puede avisar de la mini-prueba al completar (el servidor no la ve):
//   'passed' = la aprobó, 'none' = eligió solo contar tarjetas, 'failed' = no la aprobó.
export const QUIZ_CLAIMS = ['passed', 'none', 'failed'];

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

// Técnicas que se verifican y cómo (por code de study_techniques).
const RULES = {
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
  const rule = code != null && Object.hasOwn(RULES, code) ? RULES[code] : null;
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

// Lee la evidencia de la tarea con la sesión de la persona (RLS) y la evalúa.
export async function getVerification(db, taskId) {
  const task = await getTask(db, taskId);
  if (task.technique_id == null) return { task_id: task.id, ...evaluateEvidence(null) };

  const { code } = unwrap(
    await db.from('study_techniques').select('code').eq('id', task.technique_id).single(),
  );

  const evidence = {};
  if (code === 'pomodoro') {
    const rows = unwrap(
      await db.from('pomodoro_sessions').select('id').eq('task_id', task.id).eq('kind', 'focus'),
    );
    evidence.focusBlocks = rows.length;
  } else if (code === 'cornell' || code === 'feynman') {
    const row = unwrap(
      await db
        .from('study_notes')
        .select('content')
        .eq('task_id', task.id)
        .eq('technique_id', task.technique_id)
        .maybeSingle(),
    );
    evidence.note = row?.content ?? null;
  } else if (code === 'active_recall') {
    const rows = unwrap(await db.from('recall_cards').select('id').eq('task_id', task.id));
    evidence.cards = rows.length;
  }

  return { task_id: task.id, ...evaluateEvidence(code, evidence) };
}

// Para POST /complete: devuelve true si la tarea debe quedar verificada.
export async function verdictForComplete(db, taskId, body) {
  const quiz = parseQuizClaim(body);
  const verification = await getVerification(db, taskId);
  return isVerified(verification, quiz);
}
