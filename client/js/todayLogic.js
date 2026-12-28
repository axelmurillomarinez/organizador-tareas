// Qué mostrar en «Hoy» (fase 13): la tarea más urgente y las que vencen hoy, mañana o ya vencieron.
// Sin pantalla, para poder probarlo solo. isOverdue es la misma regla que usa la lista (con hora límite, vence al pasar
// la hora; sin ella, al terminar el día).
import { isOverdue } from './ui.js';
import { addDays, isoOf } from './weekStats.js';

// Cuándo vence (para ordenar): la hora límite o el final del día de la fecha límite
const dueTime = (task) => (task.end_at ? new Date(task.end_at).getTime() : new Date(`${task.due_date}T23:59:00`).getTime());

const open = (tasks) => tasks.filter((task) => task.status !== 'completed');

// → { overdue, today, tomorrow }: tareas sin completar, cada grupo de la más próxima a la más lejana
export function bucketize(tasks, now = new Date()) {
  const today = isoOf(now);
  const tomorrow = addDays(today, 1);
  const out = { overdue: [], today: [], tomorrow: [] };
  for (const task of open(tasks)) {
    if (!task.due_date) continue;
    if (isOverdue(task, now)) out.overdue.push(task);
    else if (task.due_date === today) out.today.push(task);
    else if (task.due_date === tomorrow) out.tomorrow.push(task);
  }
  for (const list of Object.values(out)) list.sort((a, b) => dueTime(a) - dueTime(b));
  return out;
}

// La tarea por la que conviene empezar: vencidas, luego las de hoy, mañana, la fecha más cercana y al final las que no
// tienen fecha (la más antigua primero). Devuelve null si no hay nada pendiente.
// → { task, why: 'overdue' | 'today' | 'tomorrow' | 'later' | 'nodate' } | null
export function pickNext(tasks, now = new Date()) {
  const pending = open(tasks);
  if (pending.length === 0) return null;
  const buckets = bucketize(tasks, now);
  if (buckets.overdue[0]) return { task: buckets.overdue[0], why: 'overdue' };
  if (buckets.today[0]) return { task: buckets.today[0], why: 'today' };
  if (buckets.tomorrow[0]) return { task: buckets.tomorrow[0], why: 'tomorrow' };
  const dated = pending.filter((task) => task.due_date).sort((a, b) => dueTime(a) - dueTime(b));
  if (dated[0]) return { task: dated[0], why: 'later' };
  const oldest = [...pending].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0];
  return { task: oldest, why: 'nodate' };
}
