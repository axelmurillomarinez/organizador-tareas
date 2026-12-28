import { h } from './ui.js';
import { openDialog } from './onlineDialogs.js';

// Accesibilidad y apariencia (menú Configuración, fases 3 y 4 del rediseño): tamaño de texto, alto contraste, tema
// claro, oscuro o automático, y el estilo visual (Clásico, Pop, Neón o Pastel). Se guarda en ESTE dispositivo
// (localStorage, no en la base de datos), así que también sirve sin cuenta, y cada cambio se aplica al momento.
// Se aplica con atributos en <html> (data-text, data-contrast, data-theme, data-style, data-motion, data-easy) que lee client/css/styles.css.

const KEY = 'organizador:a11y';
const TEXT_SIZES = [
  ['normal', 'Normal'],
  ['large', 'Grande'],
  ['xlarge', 'Muy grande'],
];
const THEMES = [
  ['auto', 'Automático (como tu dispositivo)'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
];
// [valor, nombre, descripción]. «classic» es el aspecto de siempre: sin bloque propio en el CSS.
const STYLES = [
  ['classic', 'Clásico', 'Morado tranquilo, el de siempre.'],
  ['pop', 'Pop', 'Bordes gruesos, sombras duras y colores vivos.'],
  ['neon', 'Neón', 'Brillos de neón y mucho color.'],
  ['pastel', 'Pastel', 'Colores suaves y esquinas redondeadas.'],
];
// Color de la barra del navegador en el celular (meta theme-color): el acento claro de cada estilo.
// shortcut: no sigue al tema oscuro del dispositivo; si hace falta, leer --accent al cambiar de tema.
const BAR_COLORS = { classic: '#7c3aed', pop: '#c4005a', neon: '#006f8f', pastel: '#0c726a' };

export function loadAccessibility() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    return {
      text: TEXT_SIZES.some(([value]) => value === saved.text) ? saved.text : 'normal',
      contrast: saved.contrast === true,
      theme: THEMES.some(([value]) => value === saved.theme) ? saved.theme : 'auto',
      style: STYLES.some(([value]) => value === saved.style) ? saved.style : 'classic',
      reduceMotion: saved.reduceMotion === true,
      easyRead: saved.easyRead === true,
    };
  } catch {
    return { text: 'normal', contrast: false, theme: 'auto', style: 'classic', reduceMotion: false, easyRead: false };
  }
}

export function applyAccessibility(settings = loadAccessibility()) {
  const root = document.documentElement;
  root.dataset.text = settings.text;
  root.dataset.contrast = settings.contrast ? 'high' : 'normal';
  root.dataset.theme = settings.theme;
  root.dataset.style = settings.style;
  root.dataset.motion = settings.reduceMotion ? 'reduce' : 'auto';
  root.dataset.easy = settings.easyRead ? 'on' : 'off';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLORS[settings.style]);
}

// shortcut: si el navegador no deja guardar (modo privado), el cambio vale solo hasta cerrar la pestaña
function save(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* sin almacenamiento */
  }
}

// Las dos ventanas comparten cómo leen, guardan y aplican; cada una arma su contenido (content) con estas piezas.
function settingsDialog(title, content) {
  return openDialog({
    title,
    className: 'notice-dialog',
    build: (close) => {
      const settings = loadAccessibility();
      const change = (patch) => {
        Object.assign(settings, patch);
        save(settings);
        applyAccessibility(settings);
      };
      const group = (legend, name, options, current, onPick) =>
        h(
          'fieldset',
          { class: 'reason-list' },
          h('legend', { class: 'field-legend' }, legend),
          options.map(([value, label, hint]) =>
            h(
              'label',
              { class: 'check-row' },
              h('input', { type: 'radio', name, value, checked: value === current, onchange: () => onPick(value) }),
              hint ? h('span', { class: `swatch swatch-${value}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : null,
              hint ? h('span', { class: 'style-text' }, h('span', {}, label), h('span', { class: 'muted small' }, hint)) : h('span', {}, label),
            ),
          ),
        );
      return content({ settings, change, group, close });
    },
  });
}

export function openAppearance() {
  return settingsDialog('Apariencia', ({ settings, change, group, close }) => [
    h('p', { class: 'muted small' }, 'El cambio se aplica al momento y se guarda en este dispositivo. El alto contraste y el tema (en «Accesibilidad») siguen funcionando con cualquier estilo.'),
    group('Estilo', 'look-style', STYLES, settings.style, (style) => change({ style })),
    h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => close() }, 'Listo'),
  ]);
}

export function openAccessibility() {
  return settingsDialog('Accesibilidad', ({ settings, change, group, close }) => [
    h('p', { class: 'muted small' }, 'Los cambios se aplican al momento y se guardan en este dispositivo.'),
    group('Tamaño del texto', 'a11y-text', TEXT_SIZES, settings.text, (text) => change({ text })),
    h(
      'label',
      { class: 'check-row' },
      h('input', { type: 'checkbox', checked: settings.contrast, onchange: (event) => change({ contrast: event.currentTarget.checked }) }),
      h('span', {}, 'Alto contraste'),
    ),
    group('Tema', 'a11y-theme', THEMES, settings.theme, (theme) => change({ theme })),
    h(
      'label',
      { class: 'check-row' },
      h('input', { type: 'checkbox', checked: settings.reduceMotion, onchange: (event) => change({ reduceMotion: event.currentTarget.checked }) }),
      h('span', {}, 'Reducir movimiento (sin animaciones ni confeti)'),
    ),
    h(
      'label',
      { class: 'check-row' },
      h('input', { type: 'checkbox', checked: settings.easyRead, onchange: (event) => change({ easyRead: event.currentTarget.checked }) }),
      h('span', {}, 'Letra y espacio para leer más fácil'),
    ),
    h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => close() }, 'Listo'),
  ]);
}
