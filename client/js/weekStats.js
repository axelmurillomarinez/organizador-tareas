// Racha semanal y «Mi semana» (fase 13). Sin pantalla ni dependencias, para poder probarlo solo.
// La semana va de lunes a domingo. Meta: estudiar WEEK_GOAL días distintos por semana. La racha cuenta las semanas
// seguidas que cumplieron la meta; la semana en curso cuenta si ya la cumplió y, si todavía no, no rompe nada.
// «Estudiar» un día es: completar una tarea, terminar un bloque de enfoque, repasar una tarjeta o contestar un cuestionario.
export const WEEK_GOAL = 4;

const pad = (n) => String(n).padStart(2, '0');
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Suma días a una fecha 'AAAA-MM-DD' (en UTC, así el horario de verano no la mueve)
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// Lunes de la semana de una fecha 'AAAA-MM-DD'
export function mondayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = domingo
  return addDays(iso, -((dow + 6) % 7));
}

export const weekDays = (monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

// Días con estudio de la semana que empieza en monday (activeDays: lista o Set de 'AAAA-MM-DD')
export function activeInWeek(activeDays, monday) {
  const set = new Set(activeDays);
  return weekDays(monday).filter((d) => set.has(d)).length;
}

// Semanas seguidas con la meta cumplida, hasta la semana de currentMonday (se mira un máximo de 52 semanas hacia atrás)
export function streakWeeks(activeDays, currentMonday, goal = WEEK_GOAL) {
  const set = new Set(activeDays);
  const met = (monday) => weekDays(monday).filter((d) => set.has(d)).length >= goal;
  let monday = currentMonday;
  let streak = 0;
  if (met(monday)) streak = 1;
  for (let i = 1; i <= 52; i += 1) {
    monday = addDays(currentMonday, -7 * i);
    if (!met(monday)) break;
    streak += 1;
  }
  return streak;
}

// «Mi semana» del modo sin cuenta: arma lo mismo que devuelve GET /api/stats/week a partir de los datos del
// dispositivo (tareas, bloques de enfoque y tarjetas), con las fechas en la hora del dispositivo.
// shortcut: los días de estudio se sacan de lo que hay guardado, así que borrar una tarea completada quita su día;
// con cuenta, la base los guarda aparte. Si molesta, guardar los días en el documento local.
export function localWeek(data, now = new Date()) {
  const dayOf = (iso) => isoOf(new Date(iso));
  const monday = mondayOf(isoOf(now));
  const days = weekDays(monday).map((day) => ({ day, focus_min: 0, tasks_done: 0 }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  const active = new Set();
  for (const t of data.tasks) {
    if (t.status !== 'completed' || !t.completed_at) continue;
    const day = dayOf(t.completed_at);
    active.add(day);
    if (byDay.has(day)) byDay.get(day).tasks_done += 1;
  }
  for (const s of data.pomodoro_sessions) {
    if (s.kind !== 'focus') continue;
    const day = dayOf(s.finished_at ?? s.started_at);
    active.add(day);
    if (byDay.has(day)) byDay.get(day).focus_min += s.duration_min;
  }
  for (const c of data.recall_cards) if (c.last_reviewed_at) active.add(dayOf(c.last_reviewed_at));
  return { week_start: monday, days, top_subject: null, active_days: [...active].sort() };
}

// Lo que se muestra de la semana: días con estudio, si ya cumplió la meta y la racha.
export function weekProgress(summary, goal = WEEK_GOAL) {
  const active = activeInWeek(summary.active_days, summary.week_start);
  return { active, goal, met: active >= goal, streak: streakWeeks(summary.active_days, summary.week_start, goal) };
}
