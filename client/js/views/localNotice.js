import { h } from '../ui.js';
import { markNoticeSeen } from '../local/mode.js';

// Aviso de la primera vez (solo sin cuenta). Sale en «Hoy» y en «Todas mis tareas» hasta que la persona lo cierra.
export function buildLocalNotice() {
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
