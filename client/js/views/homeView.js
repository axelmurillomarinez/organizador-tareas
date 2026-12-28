import { api } from '../api.js';
import { getTechniques, techniqueOptions } from '../techniques.js';
import { h, toast, celebrateCompletion, formatDeadline, isOverdue, scheduleFields, buildSchedule } from '../ui.js';
import { openRanksDialog } from '../ranksDialog.js';
import { askVerification } from '../verifyDialog.js';
import { createBoard, KANBAN_BOARD } from '../board.js';
import { openGuidePanel, closeGuidePanel } from '../guidePanel.js';
import { createNavMenu } from '../nav.js';
import { stopFocusIf } from '../focus.js';
import { DEFAULT_PROFILE } from '../avatars.js';
import { avatarNode } from '../photos.js';
import { loadSubjects, subjectOptions } from '../subjectSelect.js';
import { buildReviewCard } from './homeReview.js';
import { LOCAL_MODE, isNoticeSeen, markNoticeSeen } from '../local/mode.js';
import { buildFriendsCard } from './homeFriends.js';
import { buildGroupsCard, buildRankingCard } from './homeSocial.js';

const VIEWS = [
  ['list', 'Lista'],
  ['difficulty', 'Por dificultad'],
  ['kanban', 'Kanban'],
];
const DEFAULT_PREFERENCES = { task_view: 'list', difficulty_order: 'desc' };

const EMPTY_MESSAGE = 'Aún no tienes tareas. Añade la primera arriba.';

// Pantalla principal: rango y barra de experiencia, nueva tarea y lista de tareas.
const completedText = (n) => `${n} ${n === 1 ? 'tarea completada' : 'tareas completadas'}`;

// El número sube contando en lo que tarda la barra (0.6 s); con «reducir movimiento» salta directo.
function countUp(el, from, to, text) {
  if (from === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // ya trae el número final
  el.textContent = text(from);
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min((now - start) / 600, 1);
    el.textContent = text(Math.round(from + (to - from) * t));
    if (t < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export async function buildHome() {
  const [techniques, initialProgress, initialTasks, preferences, profile, subjects] = await Promise.all([
    getTechniques(),
    api.get('/progress'),
    api.get('/tasks'),
    // Si las preferencias no cargan, la app abre en «Lista» y sigue funcionando
    api.get('/preferences').catch(() => DEFAULT_PREFERENCES),
    // Lo mismo con el perfil: si no carga, se muestra el avatar por defecto y sin apodo
    api.get('/profile').catch(() => DEFAULT_PROFILE),
    loadSubjects(),
  ]);
  const techById = new Map(techniques.map((t) => [t.id, t]));
  const subjectById = new Map(subjects.map((s) => [s.id, s]));

  let progress = initialProgress;
  let tasks = initialTasks;
  let shownPct = 0; // lo que la barra ya mostró: al completar una tarea avanza desde aquí
  let shownCount = null; // tareas completadas ya mostradas; null = primera vez, sin contar
  let view = preferences.task_view; // 'list' | 'difficulty' | 'kanban' (se recuerda en la cuenta)
  let order = preferences.difficulty_order; // 'desc' (mayor a menor) | 'asc' (se recuerda en la cuenta)

  const progressEl = h('section', { class: 'card stack', 'aria-label': 'Tu progreso' });
  // Tarjeta de amigos (solo con cuenta): carga aparte, sin retrasar el resto de la pantalla
  // Debajo van las tarjetas de Grupos y Ranking: salen cuando la de amigos sabe que el modo online está encendido
  const groupsCard = LOCAL_MODE ? null : buildGroupsCard();
  const rankingCard = LOCAL_MODE ? null : buildRankingCard();
  const friendsCard = LOCAL_MODE
    ? null
    : buildFriendsCard({
        getMine: () => ({ nickname: profile.nickname, avatar: profile.avatar, photo: profile.photo, rank_id: progress.rank_id, rank_name: progress.rank_name }),
        onState: (state) => {
          groupsCard.start(state);
          rankingCard.start(state);
        },
      });
  const reviewCard = buildReviewCard(); // «Repasar hoy»: sale solo si hay tarjetas que repasar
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
    fill.style.width = `${progress.progress_pct >= shownPct ? shownPct : 0}%`; // si subiste de rango, la barra vuelve a 0 y sube
    const countEl = h('p', { class: 'muted small' }, completedText(progress.completed_tasks));

    progressEl.replaceChildren(
      h(
        'div',
        { class: 'rank-row' },
        h(
          'div',
          { class: 'rank-lead' },
          avatarNode(profile),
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
        countEl,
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

    // Se anima desde lo que ya se veía (0 la primera vez) al valor real
    requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = `${progress.progress_pct}%`)));
    countUp(countEl, shownCount ?? progress.completed_tasks, progress.completed_tasks, completedText);
    shownPct = progress.progress_pct;
    shownCount = progress.completed_tasks;
  }

  async function loadTasks() {
    tasks = await api.get('/tasks');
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
      rankingCard?.refresh();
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
          subjectById.get(task.subject_id) && h('span', { class: 'chip' }, subjectById.get(task.subject_id).name),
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
      listEl.replaceChildren(h('p', { class: 'empty muted' }, EMPTY_MESSAGE));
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
      rankingCard?.refresh();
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
    orderButton.textContent = order === 'desc' ? 'Mayor → menor' : 'Menor → mayor';
    orderButton.setAttribute(
      'aria-label',
      `Invertir el orden de las columnas. Ahora van de ${order === 'desc' ? 'mayor a menor' : 'menor a mayor'}`,
    );
  }

  function setView(value) {
    if (value === view) return;
    view = value;
    renderViewBar();
    savePreference({ task_view: view });
    renderList();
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
    ...techniqueOptions(techniques),
  );
  const subjectSelect = subjects.length > 0 ? h('select', { 'aria-label': 'Materia' }, ...subjectOptions(subjects)) : null;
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
        ...(subjectSelect && subjectSelect.value ? { subject_id: subjectSelect.value } : {}),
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
    subjectSelect && h('label', { class: 'field' }, h('span', {}, 'Materia (opcional)'), subjectSelect),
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
    { class: 'view view-home' },
    h(
      'header',
      { class: 'topbar' },
      // Sin cuenta, una etiqueta recuerda dónde están los datos
      h('div', { class: 'title-block' }, h('h1', {}, 'Mis tareas'), LOCAL_MODE && h('span', { class: 'chip' }, 'Sin cuenta')),
      nav.el,
    ),
    LOCAL_MODE && !isNoticeSeen() && buildLocalNotice(),
    progressEl,
    reviewCard.el,
    friendsCard?.el,
    groupsCard?.el,
    rankingCard?.el,
    form,
    viewBarEl,
    listEl,
  );

  renderProgress();
  renderViewBar();
  renderList();
  reviewCard.start();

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
