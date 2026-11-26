import { HttpError, unwrap } from '../utils/errors.js';
import { requireTechnique } from './tasks.service.js';

const FIELDS = 'id, task_id, question, answer, created_at';

function requireText(value, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 2000) {
    throw new HttpError(400, `${field} es obligatorio (máximo 2000 caracteres)`);
  }
  return text;
}

export async function listCards(db, taskId) {
  await requireTechnique(db, taskId, ['active_recall']);
  return unwrap(
    await db
      .from('recall_cards')
      .select(FIELDS)
      .eq('task_id', taskId)
      .order('created_at', { ascending: true }),
  );
}

export async function createCard(db, userId, taskId, body = {}) {
  await requireTechnique(db, taskId, ['active_recall']);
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
