// Panel lateral «Cómo funciona» con la guía de una técnica de estudio. Los textos viven en
// techniqueGuides.js; aquí solo se arma y se abre el panel (un <dialog>, como la ventana de rangos).
import { h } from './ui.js';
import { TECHNIQUE_GUIDES } from './techniqueGuides.js';

let openPanel = null; // solo hay un panel abierto a la vez

export function closeGuidePanel() {
  openPanel?.close();
}

// technique: una fila de GET /api/techniques ({ code, name, ... }).
export function openGuidePanel(technique) {
  const guide = TECHNIQUE_GUIDES[technique?.code];
  if (!guide) return;
  closeGuidePanel();

  const section = (title, ...content) => h('section', { class: 'stack' }, h('h3', {}, title), ...content);

  const dialog = h(
    'dialog',
    { class: 'guide-panel', 'aria-labelledby': 'guide-title' },
    h(
      'div',
      { class: 'guide-head' },
      h(
        'div',
        {},
        h('p', { class: 'eyebrow' }, 'Cómo funciona'),
        h('h2', { id: 'guide-title' }, technique.name),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-ghost guide-close',
          'aria-label': 'Cerrar guía',
          autofocus: true,
          onclick: () => dialog.close(),
        },
        '✕',
      ),
    ),
    h(
      'div',
      { class: 'guide-body stack' },
      section('¿Qué es?', h('p', {}, guide.what)),
      section('¿Cuándo usarla?', h('p', {}, guide.when)),
      section('Pasos', h('ol', { class: 'guide-steps' }, ...guide.steps.map((step) => h('li', {}, step)))),
      section('Ejemplo', h('p', { class: 'guide-example' }, guide.example)),
    ),
  );

  // Un toque fuera del panel también lo cierra (el fondo cuenta como el propio <dialog>)
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (openPanel === dialog) openPanel = null;
  });

  openPanel = dialog;
  document.body.append(dialog);
  dialog.showModal();
}
