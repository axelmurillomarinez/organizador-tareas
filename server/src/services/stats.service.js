import { rpc } from './online.service.js';

// «Mi semana» (fase 13): lo calcula la base de datos con tus datos (week_summary, con tu sesión). Devuelve la semana
// actual (lunes a domingo, hora de Ciudad de México): minutos de enfoque y tareas por día, la materia con más
// estudio y los días con estudio de los últimos 6 meses. La racha semanal la saca el cliente de active_days (el
// mismo cálculo que en el modo sin cuenta).
export async function getWeekSummary(db) {
  const data = await rpc(db, 'week_summary', {});
  const top = data?.top_subject;
  return {
    week_start: data.week_start,
    days: (data.days ?? []).map((d) => ({ day: d.day, focus_min: d.focus_min ?? 0, tasks_done: d.tasks_done ?? 0 })),
    top_subject: top ? { name: top.name, focus_min: top.focus_min ?? 0, tasks_done: top.tasks_done ?? 0 } : null,
    active_days: Array.isArray(data.active_days) ? data.active_days : [],
  };
}
