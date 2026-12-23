import { h } from './ui.js';
import { openDialog } from './onlineDialogs.js';

// Accesibilidad (menú Configuración, fase 3 del rediseño): tamaño de texto, alto contraste y tema claro, oscuro
// o automático. Se guarda en ESTE dispositivo (localStorage, no en la base de datos), así que también sirve sin
// cuenta, y cada cambio se aplica al momento. Se aplica con atributos en <html> (data-text, data-contrast,
// data-theme) que lee client/css/styles.css.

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

export function loadAccessibility() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    return {
      text: TEXT_SIZES.some(([value]) => value === saved.text) ? saved.text : 'normal',
      contrast: saved.contrast === true,
      theme: THEMES.some(([value]) => value === saved.theme) ? saved.theme : 'auto',
    };
  } catch {
    return { text: 'normal', contrast: false, theme: 'auto' };
  }
}

export function applyAccessibility(settings = loadAccessibility()) {
  const root = document.documentElement;
  root.dataset.text = settings.text;
  root.dataset.contrast = settings.contrast ? 'high' : 'normal';
  root.dataset.theme = settings.theme;
}

// shortcut: si el navegador no deja guardar (modo privado), el cambio vale solo hasta cerrar la pestaña
function save(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* sin almacenamiento */
  }
}

export function openAccessibility() {
  return openDialog({
    title: 'Accesibilidad',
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
          options.map(([value, label]) =>
            h(
              'label',
              { class: 'check-row' },
              h('input', { type: 'radio', name, value, checked: value === current, onchange: () => onPick(value) }),
              h('span', {}, label),
            ),
          ),
        );
      return [
        h('p', { class: 'muted small' }, 'Los cambios se aplican al momento y se guardan en este dispositivo.'),
        group('Tamaño del texto', 'a11y-text', TEXT_SIZES, settings.text, (text) => change({ text })),
        h(
          'label',
          { class: 'check-row' },
          h('input', { type: 'checkbox', checked: settings.contrast, onchange: (event) => change({ contrast: event.currentTarget.checked }) }),
          h('span', {}, 'Alto contraste'),
        ),
        group('Tema', 'a11y-theme', THEMES, settings.theme, (theme) => change({ theme })),
        h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => close() }, 'Listo'),
      ];
    },
  });
}
