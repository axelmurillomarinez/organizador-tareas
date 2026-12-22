import { api } from '../api.js';
import { getTechniques } from '../techniques.js';
import { h, toast, celebrateCompletion, formatDeadline, isOverdue, scheduleFields, buildSchedule } from '../ui.js';
import { openRanksDialog } from '../ranksDialog.js';
import { askVerification } from '../verifyDialog.js';
import { createBoard, KANBAN_BOARD } from '../board.js';
import { openGuidePanel, closeGuidePanel } from '../guidePanel.js';
import { createNavMenu } from '../nav.js';
import { stopFocusIf } from '../focus.js';
import { DEFAULT_PROFILE, avatarEmoji } from '../avatars.js';
import { LOCAL_MODE, isNoticeSeen, markNoticeSeen } from '../local/mode.js';
import { buildFriendsCard } from './homeFriends.js';

const FILTERS = [
  ['all', 'Todas'],
  ['pending', 'Pendientes'],
  ['in_progress', 'En progreso'],
  ['completed', 'Completadas'],
];

const VIEWS = [
  ['list', 'Lista'],
  ['difficulty', 'Por dificultad'],
  ['kanban', 'Kanban'],
];
const DEFAULT_PREFERENCES = { task_view: 'list', difficulty_order: 'desc' };

const EMPTY_MESSAGES = {
  all: 'Aún no tienes tareas. Añade la primera arriba.',
  pending: 'No tienes tareas pendientes.',
  in_progress: 'No tienes tareas en progreso.',
  completed: 'Todavía no has completado ninguna tarea.',
};

// Pantalla principal: rango y barra de experiencia, nueva tarea y lista de tareas.
export async function buildHome() {
  const [techniques, initialProgress, initialTasks, preferences, profile] = await Promise.all([
    getTechniques(),
    api.get('/progress'),
    api.get('/tasks'),
    // Si las preferencias no cargan, la app abre en «Lista» y sigue funcionando
    api.get('/preferences').catch(() => DEFAULT_PREFERENCES),
    // Lo mismo con el perfil: si no carga, se muestra el avatar por defecto y sin apodo
    api.get('/profile').catch(() => DEFAULT_PROFILE),
  ]);
  const techById = new Map(techniques.map((t) => [t.id, t]));

  let progress = initialProgress;
  let tasks = initialTasks;
  let filter = 'all';
  let view = preferences.task_view; // 'list' | 'difficulty' | 'kanban' (se recuerda en la cuenta)
  let order = preferences.difficulty_order; // 'desc' (mayor a menor) | 'asc' (se recuerda en la cuenta)

  const progressEl = h('section', { class: 'card stack', 'aria-label': 'Tu progreso' });
  // Tarjeta de amigos (solo con cuenta): carga aparte, sin retrasar el resto de la pantalla
  const friendsCard = LOCAL_MODE
    ? null
    : buildFriendsCard({
        getMine: () => ({ nickname: profile.nickname, avatar: profile.avatar, rank_id: progress.rank_id, rank_name: progress.rank_name }),
      });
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
          { class: 'rank-lead' },
          h('span', { class: 'avatar', 'aria-hidden': 'true' }, avatarEmoji(profile.avatar)),
          h(
            'div',
            {},
            profile.nickname && h('p', { class: 'profile-name' }, profile.nickname),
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
    // El Kanban ya separa por estado, así que siempre trae todas las tareas
    tasks = await api.get(view === 'kanban' || filter === 'all' ? '/tasks' : `/tasks?status=${filter}`);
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
      // Con técnica, primero se revisa la evidencia (verifyDialog.js); siempre se puede finalizar
      const choice = await askVerification(task, { canOpen: true });
      if (choice.action === 'open') {
        location.hash = `#/task/${task.id}`;
        return;
      }
      if (choice.action === 'cancel') {
        renderList();
        return;
      }
      const result = await api.post(`/tasks/${task.id}/complete`, choice.body);
      progress = result.progress;
      stopFocusIf(task.id);
      await loadTasks();
      renderProgress();
      friendsCard?.refresh();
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
          done && technique && h('span', { class: `chip${task.verified_at ? ' chip-accent' : ''}` }, task.verified_at ? '✓ Verificada' : 'Sin verificar'),
          task.status === 'in_progress' && h('span', { class: 'chip' }, 'En progreso'),
          task.due_date &&
            h('span', { class: `due${!done && isOverdue(task) ? ' overdue' : ''}` }, formatDeadline(task)),
        ),
      ),
    );
  }

  function renderList() {
    if (tasks.length === 0) {
      listEl.replaceChildren(h('p', { class: 'empty muted' }, EMPTY_MESSAGES[view === 'kanban' ? 'all' : filter]));
    } else if (view === 'difficulty' || view === 'kanban') {
      const active = view === 'kanban' ? kanban : board;
      active.update(tasks, order);
      if (active.el.parentNode !== listEl) listEl.replaceChildren(active.el);
    } else {
      listEl.replaceChildren(h('ul', { class: 'tasks' }, ...tasks.map(taskItem)));
    }
  }

  // ---------- Tableros: arrastrar cambia la dificultad (o el estado) y se guardan las preferencias ----------
  const board = createBoard({ renderCard: taskItem, onMove: (task, level) => saveField(task, 'difficulty', level) });
  const kanban = createBoard({ renderCard: taskItem, onMove: setStatus, kind: KANBAN_BOARD });

  // Último valor pedido por tarea y campo, y cola de guardado por tarea (los cambios llegan en orden)
  const wanted = new Map();
  const queues = new Map();

  function showField(id, field, value) {
    const current = tasks.find((task) => task.id === id);
    if (!current || current[field] === value) return;
    current[field] = value;
    renderList();
  }

  // Al soltar una tarjeta en otra columna: se ve al instante y se guarda; si falla, vuelve.
  // Devuelve true si se guardó.
  async function saveField(task, field, value) {
    const previous = task[field] ?? null;
    const key = `${task.id}:${field}`;
    wanted.set(key, value);
    showField(task.id, field, value);

    const run = (queues.get(task.id) ?? Promise.resolve()).then(() =>
      api.patch(`/tasks/${task.id}`, { [field]: value }),
    );
    queues.set(task.id, run.catch(() => {}));
    try {
      await run;
      if (wanted.get(key) === value) showField(task.id, field, value); // por si la lista se recargó
      return true;
    } catch (error) {
      if (wanted.get(key) === value) showField(task.id, field, previous);
      toast(error.message, 'error');
      return false;
    } finally {
      if (wanted.get(key) === value) wanted.delete(key);
    }
  }

  // Kanban: «Hecho» pasa por el mismo verificador y «Finalizar» que el botón ✓; salir de «Hecho» pregunta,
  // porque reabrir quita la marca de verificada y baja el conteo del rango.
  async function setStatus(task, status) {
    if (status === 'completed') return complete(task);
    const reopening = task.status === 'completed';
    if (reopening && !confirm('¿Reabrir esta tarea? Perderá la marca de verificada y bajará tu conteo de tareas completadas.')) {
      return renderList();
    }
    if (!(await saveField(task, 'status', status)) || !reopening) return;
    try {
      progress = await api.get('/progress');
      renderProgress();
      friendsCard?.refresh();
    } catch (error) {
      toast(error.message, 'error');
    }
    renderList();
  }

  // La vista y el sentido se guardan en la cuenta, en segundo plano y en orden
  let savingPreferences = Promise.resolve();
  function savePreference(change) {
    savingPreferences = savingPreferences
      .then(() => api.patch('/preferences', change))
      .catch(() => toast('No se pudo guardar tu preferencia de orden', 'error'));
  }

  const viewButtons = VIEWS.map(([value, label]) =>
    h('button', { type: 'button', class: 'segment', onclick: () => setView(value) }, label),
  );
  const orderButton = h('button', { type: 'button', class: 'btn btn-ghost order-btn', onclick: toggleOrder });
  const viewBarEl = h(
    'div',
    { class: 'view-bar' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Vista de las tareas' }, ...viewButtons),
    orderButton,
  );

  // Se actualiza en su lugar (sin recrear los botones) para no perder el foco del teclado
  function renderViewBar() {
    viewButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(view === VIEWS[i][0])));
    orderButton.hidden = view !== 'difficulty';
    filtersEl.hidden = view === 'kanban'; // las columnas ya separan por estado
    orderButton.textContent = order === 'desc' ? 'Mayor → menor' : 'Menor → mayor';
    orderButton.setAttribute(
      'aria-label',
      `Invertir el orden de las columnas. Ahora van de ${order === 'desc' ? 'mayor a menor' : 'menor a mayor'}`,
    );
  }

  async function setView(value) {
    if (value === view) return;
    const crossing = (value === 'kanban') !== (view === 'kanban');
    view = value;
    renderViewBar();
    savePreference({ task_view: view });
    // Entrar o salir del Kanban cambia qué tareas hay que traer (todas, o las del filtro activo)
    if (crossing && filter !== 'all') {
      try {
        await loadTasks();
      } catch (error) {
        toast(error.message, 'error');
      }
    }
    if (view === value) renderList();
  }

  function toggleOrder() {
    order = order === 'desc' ? 'asc' : 'desc';
    renderViewBar();
    renderList();
    savePreference({ difficulty_order: order });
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
  // Botón que abre el panel con la guía de la técnica elegida (desactivado con «Sin técnica»)
  const guideButton = h(
    'button',
    {
      type: 'button',
      class: 'guide-link',
      onclick: () => openGuidePanel(techById.get(Number(techSelect.value))),
    },
    '¿Cómo funciona?',
  );
  const syncGuideButton = () => (guideButton.disabled = !techSelect.value);
  techSelect.addEventListener('change', syncGuideButton);
  syncGuideButton();
  const addButton =h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Añadir');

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
      syncGuideButton();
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
      h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Técnica de estudio'), techSelect), guideButton),
    ),
    schedule.el,
    addButton,
  );

  // ---------- Aviso de la primera vez (solo sin cuenta) ----------
  // Se queda en la pantalla de inicio hasta que la persona lo cierra.
  function buildLocalNotice() {
    const dismiss = () => {
      markNoticeSeen();
      notice.remove();
    };
    const notice = h(
      'section',
      { class: 'card stack', 'aria-label': 'Aviso sobre tus datos' },
      h('h2', {}, 'Tus datos están solo en este dispositivo'),
      h(
        'p',
        {},
        'Sin cuenta, tus tareas se guardan en este navegador y funcionan sin internet. Si borras los datos del navegador o cambias de teléfono, se pierden. Descarga una copia de seguridad de vez en cuando.',
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-primary', onclick: dismiss }, 'Entendido'),
        h('a', { class: 'btn btn-ghost', href: '#/device', onclick: markNoticeSeen }, 'Datos del dispositivo'),
      ),
    );
    return notice;
  }

  // ---------- Armado de la pantalla ----------
  const nav = createNavMenu();
  const el = h(
    'div',
    { class: 'view' },
    h(
      'header',
      { class: 'topbar' },
      // Sin cuenta, una etiqueta recuerda dónde están los datos
      h('div', { class: 'title-block' }, h('h1', {}, 'Mis tareas'), LOCAL_MODE && h('span', { class: 'chip' }, 'Sin cuenta')),
      nav.el,
    ),
    LOCAL_MODE && !isNoticeSeen() && buildLocalNotice(),
    progressEl,
    friendsCard?.el,
    form,
    filtersEl,
    viewBarEl,
    listEl,
  );

  renderProgress();
  renderFilters();
  renderViewBar();
  renderList();

  return {
    el,
    cleanup: () => {
      nav.destroy();
      board.destroy();
      kanban.destroy();
      closeGuidePanel();
    },
  };
}
