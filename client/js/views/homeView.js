import { api } from '../api.js';
import { signOut } from '../auth.js';
import { getTechniques } from '../techniques.js';
import { h, toast, celebrateCompletion, formatDeadline, isOverdue, scheduleFields, buildSchedule } from '../ui.js';
import { openRanksDialog } from '../ranksDialog.js';

const FILTERS = [
  ['all', 'Todas'],
  ['pending', 'Pendientes'],
  ['in_progress', 'En progreso'],
  ['completed', 'Completadas'],
];

const EMPTY_MESSAGES = {
  all: 'Aún no tienes tareas. Añade la primera arriba.',
  pending: 'No tienes tareas pendientes.',
  in_progress: 'No tienes tareas en progreso.',
  completed: 'Todavía no has completado ninguna tarea.',
};

// Pantalla principal: rango y barra de experiencia, nueva tarea y lista de tareas.
export async function buildHome() {
  const [techniques, initialProgress, initialTasks] = await Promise.all([
    getTechniques(),
    api.get('/progress'),
    api.get('/tasks'),
  ]);
  const techById = new Map(techniques.map((t) => [t.id, t]));

  let progress = initialProgress;
  let tasks = initialTasks;
  let filter = 'all';

  const progressEl = h('section', { class: 'card stack', 'aria-label': 'Tu progreso' });
  const filtersEl = h('div', { class: 'filters' });
  const listEl = h('section', { 'aria-label': 'Lista de tareas' });

  // ---------- Rango y barra de experiencia ----------
  // Al tocar el rango actual se abre la ventana con todos los rangos.
  async function showRanks() {
    try {
      await openRanksDialog(progress);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function renderProgress() {
    const remaining = progress.next_rank_id ? progress.next_rank_min_tasks - progress.completed_tasks : 0;
    const fill = h('div', { class: 'xp-fill' });

    progressEl.replaceChildren(
      h(
        'div',
        { class: 'rank-row' },
        h(
          'div',
          {},
          h('p', { class: 'eyebrow' }, 'Tu rango'),
          h(
            'h2',
            { class: 'rank-name' },
            h(
              'button',
              { type: 'button', class: 'rank-btn', 'aria-haspopup': 'dialog', onclick: showRanks },
              progress.rank_name,
              h('span', { 'aria-hidden': 'true' }, ' ›'),
              h('span', { class: 'sr-only' }, ': ver todos los rangos'),
            ),
          ),
        ),
        h(
          'p',
          { class: 'muted small' },
          `${progress.completed_tasks} ${progress.completed_tasks === 1 ? 'tarea completada' : 'tareas completadas'}`,
        ),
      ),
      h(
        'div',
        {
          class: 'xp',
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': progress.progress_pct,
          'aria-label': 'Progreso hacia el siguiente rango',
        },
        fill,
      ),
      h(
        'p',
        { class: 'muted small' },
        progress.next_rank_id
          ? `${remaining} ${remaining === 1 ? 'tarea' : 'tareas'} para ser ${progress.next_rank_name}`
          : '¡Alcanzaste el rango máximo!',
      ),
    );

    // Se anima de 0 al valor real
    requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = `${progress.progress_pct}%`)));
  }

  // ---------- Filtros ----------
  function renderFilters() {
    filtersEl.replaceChildren(
      ...FILTERS.map(([value, label]) =>
        h(
          'button',
          { type: 'button', class: 'filter', 'aria-pressed': String(filter === value), onclick: () => setFilter(value) },
          label,
        ),
      ),
    );
  }

  async function loadTasks() {
    tasks = await api.get(filter === 'all' ? '/tasks' : `/tasks?status=${filter}`);
  }

  async function setFilter(value) {
    filter = value;
    renderFilters();
    try {
      await loadTasks();
      if (filter === value) renderList();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  // ---------- Lista de tareas ----------
  async function complete(task) {
    const rankBefore = progress.rank_min_tasks;
    try {
      const result = await api.post(`/tasks/${task.id}/complete`);
      progress = result.progress;
      await loadTasks();
      renderProgress();
      renderList();
      celebrateCompletion(rankBefore, progress);
    } catch (error) {
      toast(error.message, 'error');
      renderList();
    }
  }

  function taskItem(task) {
    const done = task.status === 'completed';
    const technique = techById.get(task.technique_id);

    return h(
      'li',
      { class: `task${done ? ' done' : ''}` },
      h(
        'button',
        {
          type: 'button',
          class: 'check',
          disabled: done,
          'aria-label': done ? 'Tarea completada' : `Completar "${task.title}"`,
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
          technique && h('span', { class: 'chip chip-accent' }, technique.name),
          task.status === 'in_progress' && h('span', { class: 'chip' }, 'En progreso'),
          task.due_date &&
            h('span', { class: `due${!done && isOverdue(task) ? ' overdue' : ''}` }, formatDeadline(task)),
        ),
      ),
    );
  }

  function renderList() {
    listEl.replaceChildren(
      tasks.length === 0
        ? h('p', { class: 'empty muted' }, EMPTY_MESSAGES[filter])
        : h('ul', { class: 'tasks' }, ...tasks.map(taskItem)),
    );
  }

  // ---------- Nueva tarea ----------
  const titleInput = h('input', {
    type: 'text',
    required: true,
    maxlength: 200,
    placeholder: '¿Qué tienes que estudiar?',
    'aria-label': 'Título de la tarea',
  });
  const dueInput = h('input', { type: 'date' });
  const schedule = scheduleFields(dueInput);
  const techSelect = h(
    'select',
    {},
    h('option', { value: '' }, 'Sin técnica'),
    ...techniques.map((t) => h('option', { value: t.id }, t.name)),
  );
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Añadir');

  async function onCreate(event) {
    event.preventDefault();
    const title = titleInput.value.trim();
    if (!title) return;

    const when = buildSchedule(dueInput.value, schedule.from.value, schedule.to.value);
    if (when.error) {
      toast(when.error, 'error');
      return;
    }

    addButton.disabled = true;
    try {
      await api.post('/tasks', {
        title,
        ...when.value,
        technique_id: techSelect.value ? Number(techSelect.value) : null,
      });
      form.reset();
      schedule.sync();
      await loadTasks();
      renderList();
      toast('La tarea fue agregada correctamente', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      addButton.disabled = false;
      titleInput.focus();
    }
  }

  const form = h(
    'form',
    { class: 'card stack', onsubmit: onCreate },
    titleInput,
    h(
      'div',
      { class: 'grid-2 grid-2-keep' },
      h('label', { class: 'field' }, h('span', {}, 'Fecha límite (opcional)'), dueInput),
      h('label', { class: 'field' }, h('span', {}, 'Técnica de estudio'), techSelect),
    ),
    schedule.el,
    addButton,
  );

  // ---------- Armado de la pantalla ----------
  const el = h(
    'div',
    { class: 'view' },
    h(
      'header',
      { class: 'topbar' },
      h('h1', {}, 'Mis tareas'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => signOut() }, 'Salir'),
    ),
    progressEl,
    form,
    filtersEl,
    listEl,
  );

  renderProgress();
  renderFilters();
  renderList();

  return { el };
}
