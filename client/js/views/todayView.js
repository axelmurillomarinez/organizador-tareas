import { api } from '../api.js';
import { h, toast, celebrateCompletion, formatDate, formatDeadline, isOverdue } from '../ui.js';
import { userMessage } from '../errors.js';
import { createNavMenu, rememberHome } from '../nav.js';
import { completeWithVerification } from '../completeFlow.js';
import { parseQuick } from '../quickAdd.js';
import { pickNext, bucketize } from '../todayLogic.js';
import { weekProgress } from '../weekStats.js';
import { LOCAL_MODE, isNoticeSeen } from '../local/mode.js';
import { isOnboardingSeen, openOnboarding } from '../onboarding.js';
import { buildReviewCard } from './homeReview.js';
import { buildLocalNotice } from './localNotice.js';
import { buildStudyingCard, buildGoalCard } from './todaySocial.js';

// Pantalla de inicio «Hoy» (fase 13): agregar rápido, la tarea por la que empezar, lo que vence hoy o mañana,
// el repaso, tu racha y (con cuenta y modo online) amigos estudiando y la meta de la semana.
// La lista completa, el tablero y el Kanban viven en «Todas mis tareas» (#/tasks).
const SHOWN = 5; // por grupo; el resto está en «Todas mis tareas»
const WHY = {
  overdue: 'Ya venció: mejor empezar por aquí.',
  today: 'Vence hoy.',
  tomorrow: 'Vence mañana.',
  later: 'Es la fecha más cercana que tienes.',
  nodate: 'No tiene fecha: la más antigua que tienes pendiente.',
};

export async function buildToday() {
  rememberHome('#/');
  let [tasks, progress] = await Promise.all([api.get('/tasks'), api.get('/progress')]);
  let week = null; // { active, goal, met, streak } o null si no cargó

  // ---------- Agregar rápido ----------
  const input = h('input', {
    type: 'text',
    maxlength: 200,
    autocomplete: 'off',
    placeholder: 'Ej.: Repasar química el viernes',
    'aria-label': 'Agregar una tarea rápido',
    'aria-describedby': 'quick-preview',
    oninput: updatePreview,
  });
  const preview = h('p', { class: 'muted small', id: 'quick-preview', role: 'status' });
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Añadir');

  function updatePreview() {
    const q = parseQuick(input.value);
    preview.textContent = q.due_date && q.title ? `Se guardará «${q.title}» con fecha límite ${formatDate(q.due_date)}.` : '';
  }

  async function onAdd(event) {
    event.preventDefault();
    const q = parseQuick(input.value);
    const raw = input.value.trim();
    if (!raw) return;
    // Si la persona solo escribió una fecha («mañana»), eso es el título: no hay nada más que guardar
    const body = q.title ? { title: q.title, ...(q.due_date ? { due_date: q.due_date } : {}) } : { title: raw };
    addButton.disabled = true;
    try {
      await api.post('/tasks', { ...body, technique_id: null });
      input.value = '';
      updatePreview();
      tasks = await api.get('/tasks');
      renderToday();
      toast('La tarea fue agregada correctamente', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    } finally {
      addButton.disabled = false;
      input.focus();
    }
  }
  const quickForm = h('form', { class: 'card stack', onsubmit: onAdd }, h('label', { class: 'field' }, h('span', {}, 'Agregar una tarea'), input), preview, addButton);

  // ---------- Tareas ----------
  const mainEl = h('div', { class: 'stack' });

  async function complete(task) {
    const rankBefore = progress.rank_min_tasks;
    try {
      const next = await completeWithVerification(task);
      if (next) {
        progress = next;
        tasks = await api.get('/tasks');
        celebrateCompletion(rankBefore, progress);
        loadWeek(); // completar una tarea cuenta como día de estudio
      }
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    renderToday();
  }

  async function start(task) {
    try {
      if (task.status !== 'in_progress') await api.patch(`/tasks/${task.id}`, { status: 'in_progress' });
      location.hash = `#/task/${task.id}`;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
  }

  function row(task) {
    return h(
      'li',
      { class: 'task' },
      h(
        'button',
        {
          type: 'button',
          class: 'check',
          'aria-label': `Completar "${task.title}"`,
          onclick: (event) => {
            event.currentTarget.disabled = true;
            complete(task);
          },
        },
        '✓',
      ),
      h(
        'a',
        { class: 'task-main', href: `#/task/${task.id}` },
        h('span', { class: 'task-title' }, task.title),
        h(
          'span',
          { class: 'task-meta' },
          task.status === 'in_progress' && h('span', { class: 'chip' }, 'En progreso'),
          task.due_date && h('span', { class: `due${isOverdue(task) ? ' overdue' : ''}` }, formatDeadline(task)),
        ),
      ),
    );
  }

  function group(title, list) {
    if (list.length === 0) return null;
    return h(
      'section',
      { class: 'stack', 'aria-label': title },
      h('h2', {}, title),
      h('ul', { class: 'tasks' }, list.slice(0, SHOWN).map(row)),
      list.length > SHOWN && h('p', { class: 'muted small' }, `y ${list.length - SHOWN} más en «Todas mis tareas»`),
    );
  }

  function renderToday() {
    const next = pickNext(tasks);
    const buckets = bucketize(tasks);
    const without = (list) => list.filter((t) => t.id !== next?.task.id);
    const pending = tasks.filter((t) => t.status !== 'completed').length;
    mainEl.replaceChildren(
      ...[
        next
          ? h(
              'section',
              { class: 'card stack', 'aria-label': 'Empieza por aquí' },
              h('h2', {}, 'Empieza por aquí'),
              h('p', { class: 'task-title' }, next.task.title),
              h('p', { class: 'muted small' }, WHY[next.why]),
              h(
                'button',
                { type: 'button', class: 'btn btn-primary btn-block', onclick: () => start(next.task) },
                next.task.status === 'in_progress' ? 'Seguir' : 'Empezar',
              ),
            )
          : h('p', { class: 'empty muted' }, tasks.length === 0 ? 'Aún no tienes tareas. Escribe la primera arriba.' : 'No tienes tareas pendientes. ¡Buen trabajo!'),
        group('Vencidas', without(buckets.overdue)),
        group('Vence hoy', without(buckets.today)),
        group('Vence mañana', without(buckets.tomorrow)),
      ].filter(Boolean),
    );
    allButton.textContent = pending > 0 ? `Todas mis tareas (${pending} pendientes)` : 'Todas mis tareas';
  }

  // ---------- Racha de la semana ----------
  const streakEl = h('a', { class: 'card streak-line', href: '#/week', hidden: true });

  async function loadWeek() {
    try {
      week = weekProgress(await api.get('/stats/week'));
    } catch {
      return; // sin la línea: el resto de «Hoy» funciona igual
    }
    streakEl.hidden = false;
    streakEl.replaceChildren(
      h('strong', {}, `Llevas ${week.active} de ${week.goal} días esta semana`),
      week.met ? ' · ¡meta cumplida!' : '',
      week.streak > 0 ? ` · ${week.streak} ${week.streak === 1 ? 'semana' : 'semanas'} seguidas con la meta` : '',
      h('span', { class: 'muted small' }, ' · Ver mi semana ›'),
    );
  }

  // ---------- Repaso y tarjetas sociales ----------
  const reviewCard = buildReviewCard();
  let studyingCard = null;
  let goalCard = null;
  const socialEl = h('div', { class: 'stack' });
  if (!LOCAL_MODE) {
    // El estado del modo online decide si salen; si no se pudo leer, no salen y el resto sigue igual
    api
      .get('/online')
      .then((state) => {
        studyingCard = buildStudyingCard(state);
        goalCard = buildGoalCard(state);
        socialEl.replaceChildren(studyingCard.el, goalCard.el);
        studyingCard.start();
        goalCard.start();
      })
      .catch(() => {});
  }

  const allButton = h('a', { class: 'btn btn-ghost btn-block', href: '#/tasks' }, 'Todas mis tareas');
  const nav = createNavMenu();
  const el = h(
    'div',
    { class: 'view view-today' },
    h('header', { class: 'topbar' }, h('div', { class: 'title-block' }, h('h1', {}, 'Hoy'), LOCAL_MODE && h('span', { class: 'chip' }, 'Sin cuenta')), nav.el),
    LOCAL_MODE && !isNoticeSeen() && buildLocalNotice(),
    quickForm,
    mainEl,
    streakEl,
    reviewCard.el,
    socialEl,
    allButton,
  );

  renderToday();
  loadWeek();
  reviewCard.start();
  // Primera vez en este dispositivo y sin tareas: la guía corta (se vuelve a abrir desde Configuración)
  if (tasks.length === 0 && !isOnboardingSeen()) {
    openOnboarding().then(async (result) => {
      if (result !== 'created') return;
      tasks = await api.get('/tasks').catch(() => tasks);
      renderToday();
    });
  }

  return { el, cleanup: () => { nav.destroy(); studyingCard?.destroy(); } };
}
