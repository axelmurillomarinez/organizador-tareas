// Tablero: una columna por valor; las tarjetas se arrastran de una columna a otra. Sirve para el tablero
// por dificultad (el de siempre) y para el Kanban por estado: cada uno dice cuáles son sus columnas.
// El arrastre usa eventos de puntero, así funciona igual con ratón, lápiz y dedo.
import { h, DIFFICULTY_LEVELS, difficultyLabel } from './ui.js';

const LONG_PRESS_MS = 400; // con el dedo: mantener presionada la tarjeta para «levantarla»
const TOUCH_SLOP_PX = 10; // con el dedo: moverse más que esto antes de levantarla es un deslizamiento
const MOUSE_DRAG_PX = 6; // con ratón o lápiz: movimiento mínimo para empezar a arrastrar
const EDGE_PX = 48; // cerca de los bordes del tablero, este se desplaza solo
const SCROLL_STEP_PX = 14; // cuánto se desplaza por fotograma
const MOVED_PX = 8; // lo que hay que mover tras levantar la tarjeta para activar el desplazamiento solo
const CLICK_GUARD_MS = 400; // tras arrastrar, se ignora el clic que el navegador pueda generar

// Niveles de las columnas, de izquierda a derecha. null = «Sin dificultad», que cuenta como el
// nivel más bajo: va al final de mayor a menor (desc) y al principio de menor a mayor (asc).
export function columnLevels(order) {
  return order === 'asc' ? [null, ...DIFFICULTY_LEVELS] : [...DIFFICULTY_LEVELS].reverse().concat(null);
}

// Por dificultad: la clave de cada columna es el nivel (1 a 5, o null = «Sin dificultad»).
export const DIFFICULTY_BOARD = {
  label: 'Tablero por dificultad',
  columns: columnLevels, // recibe el sentido: 'desc' o 'asc'
  keyOf: (task) => task.difficulty ?? null,
  title: difficultyLabel,
};

// Kanban: la clave de cada columna es el estado de la tarea.
const KANBAN_TITLES = { pending: 'Por hacer', in_progress: 'En progreso', completed: 'Hecho' };
export const KANBAN_BOARD = {
  label: 'Tablero Kanban',
  cls: 'board-kanban', // tres columnas: se reparten el ancho para verse juntas en pantallas grandes
  columns: () => Object.keys(KANBAN_TITLES),
  keyOf: (task) => task.status,
  title: (key) => KANBAN_TITLES[key],
};

// renderCard(task) devuelve el <li class="task"> de la tarea; onMove(task, clave) se llama al soltar una
// tarjeta en otra columna (clave = nivel 1 a 5 o null en dificultad; el estado en Kanban).
export function createBoard({ renderCard, onMove, kind = DIFFICULTY_BOARD }) {
  const { keyOf, title } = kind;
  const el = h('div', { class: kind.cls ? `board ${kind.cls}` : 'board', role: 'group', 'aria-label': kind.label });
  let keys = []; // claves de las columnas dibujadas; data-level las guarda como texto
  const taskOfCard = new WeakMap();
  let drag = null;
  let justDragged = false;

  // ---------- Dibujo ----------
  function card(task) {
    const li = renderCard(task);
    li.querySelector('a')?.setAttribute('draggable', 'false'); // que el navegador no arrastre el enlace
    taskOfCard.set(li, task);
    return li;
  }

  function column(key, tasks) {
    const count = `${tasks.length} ${tasks.length === 1 ? 'tarea' : 'tareas'}`;
    return h(
      'section',
      { class: 'board-col', 'data-level': key ?? 'none', 'aria-label': `${title(key)}: ${count}` },
      h(
        'header',
        { class: 'board-col-head' },
        h('h3', {}, title(key)),
        h('span', { class: 'chip', 'aria-hidden': 'true' }, String(tasks.length)),
      ),
      tasks.length === 0
        ? h('p', { class: 'board-empty muted small' }, 'Sin tareas')
        : h('ul', { class: 'tasks' }, ...tasks.map(card)),
    );
  }

  // Redibuja las columnas sin perder el desplazamiento lateral. Dentro de cada columna se
  // conserva el orden de `tasks` (la más reciente primero).
  function update(tasks, order) {
    const scrollLeft = el.scrollLeft;
    keys = kind.columns(order);
    el.replaceChildren(
      ...keys.map((key) =>
        column(
          key,
          tasks.filter((task) => keyOf(task) === key),
        ),
      ),
    );
    el.scrollLeft = scrollLeft;
  }

  // ---------- Arrastre ----------
  function moveGhost() {
    drag.ghost.style.transform = `translate(${drag.x - drag.offX}px, ${drag.y - drag.offY}px) rotate(2deg)`;
  }

  function updateTarget() {
    const under = document.elementFromPoint(drag.x, drag.y);
    const col = under?.closest('.board-col');
    const target = col && el.contains(col) ? col : null;
    if (target === drag.overCol) return;
    drag.overCol?.classList.remove('drop-target');
    target?.classList.add('drop-target');
    drag.overCol = target;
  }

  function autoScroll() {
    if (!drag?.active) return;
    if (drag.moved) {
      const rect = el.getBoundingClientRect();
      if (drag.x < rect.left + EDGE_PX) el.scrollLeft -= SCROLL_STEP_PX;
      else if (drag.x > rect.right - EDGE_PX) el.scrollLeft += SCROLL_STEP_PX;
      updateTarget();
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function activate() {
    if (!drag || drag.active) return;
    clearTimeout(drag.timer);
    drag.active = true;
    drag.ax = drag.x;
    drag.ay = drag.y;

    const rect = drag.card.getBoundingClientRect();
    drag.offX = drag.x - rect.left;
    drag.offY = drag.y - rect.top;
    drag.ghost = drag.card.cloneNode(true);
    drag.ghost.classList.add('drag-ghost');
    drag.ghost.setAttribute('aria-hidden', 'true');
    drag.ghost.style.width = `${rect.width}px`;
    document.body.append(drag.ghost);

    drag.card.classList.add('drag-origin');
    el.classList.add('is-dragging');
    moveGhost();
    updateTarget();
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function finish(drop) {
    const d = drag;
    drag = null;
    clearTimeout(d.timer);
    cancelAnimationFrame(d.raf);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('keydown', onKeyDown);
    if (!d.active) return; // un toque o clic normal: el navegador sigue su camino

    d.ghost.remove();
    d.card.classList.remove('drag-origin');
    d.overCol?.classList.remove('drop-target');
    el.classList.remove('is-dragging');

    justDragged = true;
    setTimeout(() => (justDragged = false), CLICK_GUARD_MS);

    if (drop && d.overCol) {
      const key = keys.find((k) => String(k ?? 'none') === d.overCol.dataset.level);
      if (key !== undefined && key !== keyOf(d.task)) onMove(d.task, key);
    }
  }

  function onPointerDown(event) {
    if (drag) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const cardEl = target?.closest('.task');
    if (!cardEl || !el.contains(cardEl) || target.closest('.check')) return;
    const task = taskOfCard.get(cardEl);
    if (!task) return;

    drag = {
      card: cardEl,
      task,
      pointerId: event.pointerId,
      touch: event.pointerType === 'touch',
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
      moved: false,
      overCol: null,
      timer: null,
      raf: 0,
    };
    if (drag.touch) drag.timer = setTimeout(activate, LONG_PRESS_MS);

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown);
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;

    if (!drag.active) {
      const distance = Math.hypot(drag.x - drag.startX, drag.y - drag.startY);
      if (drag.touch) {
        if (distance > TOUCH_SLOP_PX) finish(false); // era un deslizamiento: el navegador desplaza la pantalla
      } else if (distance >= MOUSE_DRAG_PX) {
        activate();
      }
      return;
    }

    if (!drag.moved && Math.hypot(drag.x - drag.ax, drag.y - drag.ay) > MOVED_PX) drag.moved = true;
    moveGhost();
    updateTarget();
  }

  function onPointerUp(event) {
    if (drag && event.pointerId === drag.pointerId) finish(true);
  }

  function onPointerCancel(event) {
    if (drag && event.pointerId === drag.pointerId) finish(false);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && drag) finish(false);
  }

  el.addEventListener('pointerdown', onPointerDown);
  // Ya levantada la tarjeta, el dedo no debe desplazar la página
  el.addEventListener('touchmove', (event) => {
    if (drag?.active && event.cancelable) event.preventDefault();
  }, { passive: false });
  // En el celular, mantener presionado un enlace abre un menú: aquí significa «levantar»
  el.addEventListener('contextmenu', (event) => {
    if (drag?.touch) event.preventDefault();
  });
  el.addEventListener('dragstart', (event) => event.preventDefault());
  // Después de arrastrar no se debe abrir la tarea
  el.addEventListener(
    'click',
    (event) => {
      if (!justDragged) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  return { el, update, destroy: () => drag && finish(false) };
}
