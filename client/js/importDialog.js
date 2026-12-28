import { h } from './ui.js';
import { openDialog } from './onlineDialogs.js';

// Ventana «pegar texto» (fase 13), común a las tarjetas desde tus notas y a los cuestionarios. Muestra al momento cuántas
// líneas sirven y cuáles tienen error (con su número de línea); «Importar» agrega solo las buenas.
// parse(text) → { items, errors: [{ line, message }] }. Devuelve los items válidos si se confirmó, o undefined.
export function openImport({ title, help, example, placeholder, parse, noun }) {
  return openDialog({
    title,
    className: 'quiz-dialog',
    build: (close) => {
      let items = [];
      const area = h('textarea', { rows: 8, 'aria-label': 'Texto para importar', placeholder, oninput: check });
      const status = h('p', { class: 'muted', role: 'status' });
      const errorsEl = h('ul', { class: 'import-errors', 'aria-label': 'Líneas con error' });
      const go = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true, onclick: () => close(items) }, 'Importar');

      function check() {
        const result = parse(area.value);
        items = result.items;
        status.textContent = area.value.trim() === '' ? '' : `${items.length} ${items.length === 1 ? noun[0] : noun[1]} para importar${result.errors.length ? ` y ${result.errors.length} ${result.errors.length === 1 ? 'línea con error' : 'líneas con error'}` : ''}.`;
        errorsEl.replaceChildren(...result.errors.map((e) => h('li', {}, e.line > 0 ? h('strong', {}, `Línea ${e.line}: `) : null, e.message)));
        go.disabled = items.length === 0;
        go.textContent = items.length > 0 ? `Importar ${items.length} ${items.length === 1 ? noun[0] : noun[1]}` : 'Importar';
      }

      return h(
        'div',
        { class: 'stack' },
        h('p', { class: 'muted small' }, help),
        example && h('pre', { class: 'import-example' }, example),
        area,
        status,
        errorsEl,
        go,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}
