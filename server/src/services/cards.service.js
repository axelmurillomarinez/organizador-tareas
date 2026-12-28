import { HttpError, unwrap } from '../utils/errors.js';
import { requireTechnique } from './tasks.service.js';
import { rpc, rpcAction, assertId } from './online.service.js';

const FIELDS = 'id, task_id, question, answer, created_at, box, next_review, last_reviewed_at';
// Las tarjetas sirven para Active Recall y para el Repaso espaciado (Leitner, fase 12)
const CODES = ['active_recall', 'leitner'];

function requireText(value, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 2000) {
    throw new HttpError(400, `${field} es obligatorio (máximo 2000 caracteres)`);
  }
  return text;
}

export async function listCards(db, taskId) {
  await requireTechnique(db, taskId, CODES);
  return unwrap(
    await db
      .from('recall_cards')
      .select(FIELDS)
      .eq('task_id', taskId)
      .order('created_at', { ascending: true }),
  );
}

export async function createCard(db, userId, taskId, body = {}) {
  await requireTechnique(db, taskId, CODES);
  const row = {
    task_id: taskId,
    user_id: userId,
    question: requireText(body.question, 'question'),
    answer: requireText(body.answer, 'answer'),
  };
  return unwrap(await db.from('recall_cards').insert(row).select(FIELDS).single());
}

export async function deleteCard(db, id) {
  const rows = unwrap(await db.from('recall_cards').delete().eq('id', id).select('id'));
  if (rows.length === 0) throw new HttpError(404, 'Recurso no encontrado');
}

// Repaso espaciado (Leitner). body: { known: true | false }. Si la sabías sube de caja (vuelve en 2, 4, 8 o 16 días);
// si no, vuelve a la caja 1 (mañana). La base de datos calcula el día con la hora de Ciudad de México.
export async function reviewCard(db, id, body = {}) {
  if (typeof body.known !== 'boolean') throw new HttpError(400, 'known debe ser true o false');
  const result = await rpcAction(db, 'review_card', { p_card_id: assertId(id), p_known: body.known });
  return { box: result.box, next_review: result.next_review };
}

// «Repasar hoy»: las tarjetas Leitner que toca ver hoy (máximo 50), de todas las tareas con esa técnica.
export async function dueCards(db) {
  const rows = await rpc(db, 'due_cards', {});
  return (rows ?? []).map((c) => ({
    id: c.id, task_id: c.task_id, task_title: c.task_title, question: c.question, answer: c.answer, box: c.box,
  }));
}
