import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { openReview } from '../reviewDialog.js';
import { cardsTool } from './cards.js';

// Repaso espaciado (Leitner): las mismas tarjetas de Active Recall, con caja (1 a 5) y «Repasar tarjetas».
// shortcut: «Repasar» pide hasta 50 tarjetas de todas las tareas y se queda con las de esta; con más de 50 vencidas
// puede mostrar menos, cuando pase de ahí conviene un filtro por tarea en GET /cards/due.
export function leitnerTool(root, task, technique) {
  const top = h('div', { class: 'stack leitner-top' });
  const cardsRoot = h('div', { class: 'stack' });
  root.append(top, cardsRoot);

  function drawCards() {
    cardsRoot.replaceChildren();
    cardsTool(cardsRoot, task, technique, drawTop);
  }

  async function drawTop() {
    let due = [];
    try {
      due = (await api.get('/cards/due')).filter((c) => c.task_id === task.id);
    } catch (error) {
      toast(error.message, 'error');
    }
    top.replaceChildren(
      h('p', { class: 'muted' }, due.length > 0 ? `Hoy te toca repasar ${due.length} ${due.length === 1 ? 'tarjeta' : 'tarjetas'}.` : 'No hay tarjetas para repasar hoy.'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary',
          disabled: due.length === 0,
          onclick: async () => {
            if ((await openReview(due)) > 0) {
              drawCards(); // las cajas cambiaron
              drawTop();
            }
          },
        },
        'Repasar tarjetas',
      ),
    );
  }

  drawCards();
  drawTop();
}
