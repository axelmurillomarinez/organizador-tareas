// Menú «Configuración» de la barra superior (botón con una lista desplegable): primero los ajustes, que son
// acciones (amigos, reportar un error, apariencia, accesibilidad), y debajo las pantallas de la app y «Salir».
import { h } from './ui.js';
import { signOut } from './auth.js';
import { LOCAL_MODE, leaveLocalMode } from './local/mode.js';
import { reportFriend, blockFriend, openBlocked } from './friendTools.js';
import { openErrorReport } from './errorReport.js';
import { openAccessibility, openAppearance } from './accessibility.js';
import { openOnboarding } from './onboarding.js';

// Si la persona crea la tarea de ejemplo, se vuelve a Hoy (aunque ya esté ahí) para que la vea
async function showOnboarding() {
  if ((await openOnboarding()) !== 'created') return;
  if (location.hash === '#/' || location.hash === '') window.dispatchEvent(new Event('hashchange'));
  else location.hash = '#/';
}

// Entradas del menú. Para agregar una pantalla nueva, suma una línea aquí: { label, href }.
// «Salir» no está en la lista porque es una acción, no una pantalla: siempre va al final.
// Sin cuenta hay una entrada más (copias de seguridad) y la última acción lleva a iniciar sesión.
export const NAV_ITEMS = [
  { label: 'Hoy', href: '#/' },
  { label: 'Todas mis tareas', href: '#/tasks' },
  { label: 'Mi semana', href: '#/week' },
  ...(LOCAL_MODE ? [] : [{ label: 'Mis materias', href: '#/subjects' }]),
  { label: 'Perfil', href: '#/profile' },
  ...(LOCAL_MODE ? [{ label: 'Datos del dispositivo', href: '#/device' }] : []),
];
// Ajustes: acciones que salen arriba, { label, onclick }. Amigos y «Reportar un error» necesitan cuenta (sin ella
// no hay servidor): sin cuenta solo quedan Apariencia y Accesibilidad, que se guardan en el dispositivo.
export const SETTINGS_ITEMS = [
  ...(LOCAL_MODE
    ? []
    : [
        { label: 'Reportar a un amigo', onclick: reportFriend },
        { label: 'Bloquear a un amigo', onclick: blockFriend },
        { label: 'Personas bloqueadas', onclick: openBlocked },
        { label: 'Reportar un error', onclick: openErrorReport },
      ]),
  { label: 'Apariencia', onclick: openAppearance },
  { label: 'Accesibilidad', onclick: openAccessibility },
  { label: 'Guía de inicio', onclick: showOnboarding },
];
// A dónde lleva «←» en las demás pantallas: a Hoy o a la lista completa, según de cuál vino la persona.
// Se recuerda mientras la página siga abierta (si se recarga, vuelve a Hoy).
let lastHome = '#/';
export const rememberHome = (href) => {
  lastHome = href;
};
export const homeHref = () => lastHome;
export const homeLabel = () => (lastHome === '#/tasks' ? '← Mis tareas' : '← Inicio');
export const backLink = () => h('a', { class: 'back', href: lastHome }, homeLabel());

const EXIT_LABEL = LOCAL_MODE ? 'Iniciar sesión o crear cuenta' : 'Salir';

let menuCount = 0; // para dar un id distinto a cada menú

// beforeSignOut (opcional): función que se espera antes de cerrar la sesión. Si devuelve false,
// no se sale (por ejemplo, porque la pantalla tiene cambios sin guardar).
// Devuelve { el, destroy }: destroy se llama al salir de la pantalla.
export function createNavMenu({ beforeSignOut } = {}) {
  const listId = `nav-list-${++menuCount}`;
  let isOpen = false;

  const links = NAV_ITEMS.map(({ label, href }) =>
    h('a', { class: 'nav-item', role: 'menuitem', href, onclick: () => close(true) }, label),
  );
  const exitButton = h('button', { type: 'button', class: 'nav-item', role: 'menuitem', onclick: onExit }, EXIT_LABEL);
  const extras = SETTINGS_ITEMS.map(({ label, onclick }) =>
    h(
      'button',
      {
        type: 'button',
        class: 'nav-item',
        role: 'menuitem',
        onclick: () => {
          close();
          onclick();
        },
      },
      label,
    ),
  );
  const items = [...extras, ...links, exitButton];

  const list = h(
    'div',
    { class: 'nav-list', role: 'menu', id: listId, hidden: true },
    ...extras,
    h('hr', { class: 'nav-sep', role: 'separator' }),
    ...links,
    exitButton,
  );
  const button = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-ghost',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-controls': listId,
      onclick: () => (isOpen ? close(true) : open()),
    },
    h('span', { 'aria-hidden': 'true' }, '⚙'),
    'Configuración',
  );
  const el = h('div', { class: 'nav-menu' }, button, list);

  function open() {
    if (isOpen) return;
    isOpen = true;
    // La entrada de la pantalla donde estás se marca como actual
    const here = location.hash || '#/';
    links.forEach((link, i) => {
      const href = NAV_ITEMS[i].href;
      if (here === href || (href !== '#/' && here.startsWith(`${href}/`))) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    items[0].focus();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
  }

  // returnFocus: devuelve el foco al botón (Escape, o al elegir una entrada)
  function close(returnFocus = false) {
    if (!isOpen) return;
    isOpen = false;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown);
    if (returnFocus) button.focus();
  }

  // Tocar fuera del menú lo cierra
  function onPointerDown(event) {
    if (!el.contains(event.target)) close();
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      close(); // el foco sigue su camino normal
      return;
    }
    const index = items.indexOf(document.activeElement);
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    items[(move + items.length) % items.length].focus();
  }

  async function onExit() {
    close();
    exitButton.disabled = true;
    try {
      if (beforeSignOut && !(await beforeSignOut())) return;
      // Sin cuenta no hay sesión que cerrar: se vuelve al inicio de sesión y los datos del dispositivo se conservan
      if (LOCAL_MODE) leaveLocalMode();
      else await signOut();
    } finally {
      exitButton.disabled = false;
    }
  }

  return { el, destroy: () => close() };
}
