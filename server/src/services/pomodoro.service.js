import { HttpError, unwrap } from '../utils/errors.js';
import { requireTechnique } from './tasks.service.js';

const FIELDS = 'id, task_id, kind, duration_min, started_at, finished_at';
const KINDS = ['focus', 'break'];

function parseDate(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new HttpError(400, `${field} debe ser una fecha ISO válida`);
  }
  return new Date(value).toISOString();
}

export async function listSessions(db, taskId) {
  await requireTechnique(db, taskId, ['pomodoro']);
  return unwrap(
    await db
      .from('pomodoro_sessions')
      .select(FIELDS)
      .eq('task_id', taskId)
      .order('started_at', { ascending: false }),
  );
}

export async function createSession(db, userId, taskId, body = {}) {
  await requireTechnique(db, taskId, ['pomodoro']);

  if (!KINDS.includes(body.kind)) {
    throw new HttpError(400, `kind debe ser uno de: ${KINDS.join(', ')}`);
  }
  if (!Number.isInteger(body.duration_min) || body.duration_min < 1 || body.duration_min > 180) {
    throw new HttpError(400, 'duration_min debe ser un entero entre 1 y 180');
  }

  const row = { task_id: taskId, user_id: userId, kind: body.kind, duration_min: body.duration_min };
  if (body.started_at != null) row.started_at = parseDate(body.started_at, 'started_at');
  if (body.finished_at != null) row.finished_at = parseDate(body.finished_at, 'finished_at');

  return unwrap(await db.from('pomodoro_sessions').insert(row).select(FIELDS).single());
}
