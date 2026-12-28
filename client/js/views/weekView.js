import { api } from '../api.js';
import { h } from '../ui.js';
import { createNavMenu, backLink } from '../nav.js';
import { weekProgress, isoOf } from '../weekStats.js';

// «Mi semana» (fase 13): minutos de enfoque por día, tareas hechas, días con estudio y racha semanal. Solo habla de ti:
// nunca se compara con nadie. Sin cuenta funciona igual, con los datos del dispositivo.
const BAR_MIN = 30; // una barra llena son al menos 30 min, para que 5 min no parezcan un día entero

const dayName = (iso, style) => new Date(`${iso}T00:00:00`).toLocaleDateString('es-MX', { weekday: style });
const minutes = (n) => `${n} ${n === 1 ? 'minuto' : 'minutos'}`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function buildWeek() {
  const summary = await api.get('/stats/week');
  const { active, goal, met, streak } = weekProgress(summary);
  const activeSet = new Set(summary.active_days);
  const today = isoOf(new Date());
  const top = Math.max(BAR_MIN, ...summary.days.map((d) => d.focus_min));
  const totalFocus = summary.days.reduce((sum, d) => sum + d.focus_min, 0);
  const totalDone = summary.days.reduce((sum, d) => sum + d.tasks_done, 0);

  const column = (d) => {
    const bar = h('div', { class: 'week-bar' });
    bar.style.height = `${Math.round((100 * d.focus_min) / top)}%`;
    return h(
      'li',
      {
        class: `week-col${d.day === today ? ' today' : ''}${activeSet.has(d.day) ? ' active' : ''}`,
        'aria-label': `${dayName(d.day, 'long')}: ${minutes(d.focus_min)} de enfoque y ${count(d.tasks_done, 'tarea hecha', 'tareas hechas')}${activeSet.has(d.day) ? ', día de estudio' : ''}`,
      },
      h('div', { class: 'week-bar-box', 'aria-hidden': 'true' }, bar),
      h('span', { class: 'week-min', 'aria-hidden': 'true' }, d.focus_min > 0 ? `${d.focus_min}` : '·'),
      h('span', { class: 'week-day', 'aria-hidden': 'true' }, dayName(d.day, 'short').replace('.', '')),
    );
  };

  const nav = createNavMenu();
  const el = h(
    'div',
    { class: 'view' },
    h('header', { class: 'topbar' }, backLink(), nav.el),
    h('h1', {}, 'Mi semana'),
    h(
      'section',
      { class: 'card stack', 'aria-label': 'Días con estudio' },
      h('h2', {}, `${active} de ${goal} días esta semana`),
      h(
        'p',
        {},
        met
          ? '¡Meta cumplida! Lo que sigas haciendo es de más.'
          : `Te ${goal - active === 1 ? 'falta 1 día' : `faltan ${goal - active} días`} para tu meta. Cuenta una tarea terminada, un bloque de enfoque, un repaso de tarjetas o un cuestionario.`,
      ),
      h('p', { class: 'muted' }, streak > 0 ? `Llevas ${count(streak, 'semana', 'semanas')} seguidas con la meta.` : 'Cuando cumplas la meta, empieza tu racha de semanas. Una semana sin cumplirla no borra lo que ya hiciste.'),
    ),
    h(
      'section',
      { class: 'card stack', 'aria-label': 'Minutos de enfoque por día' },
      h('h2', {}, 'Minutos de enfoque'),
      h('ul', { class: 'week-chart' }, summary.days.map(column)),
      h('p', { class: 'muted small' }, `${minutes(totalFocus)} de enfoque y ${count(totalDone, 'tarea hecha', 'tareas hechas')} esta semana.`),
      summary.top_subject &&
        h('p', {}, `Materia con más estudio: `, h('strong', {}, summary.top_subject.name), ` (${minutes(summary.top_subject.focus_min)} de enfoque, ${count(summary.top_subject.tasks_done, 'tarea hecha', 'tareas hechas')}).`),
    ),
    h('p', { class: 'muted small' }, 'Solo tú ves esto. La semana empieza el lunes.'),
  );
  return { el, cleanup: () => nav.destroy() };
}
