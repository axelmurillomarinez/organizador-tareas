import { api } from '../api.js';
import { h } from '../ui.js';
import { openReview } from '../reviewDialog.js';

// Tarjeta «Repasar hoy» del inicio (fase 12): las tarjetas de tus tareas con la técnica de repaso espaciado (Leitner) que
// ya les toca. Sale solo si hay alguna; carga aparte para no retrasar el resto de la pantalla.
export function buildReviewCard() {
  const el = h('section', { class: 'card stack', 'aria-label': 'Repasar hoy', hidden: true });

  async function refresh() {
    let due = [];
    try {
      due = await api.get('/cards/due');
    } catch {
      /* sin la tarjeta: el resto del inicio funciona igual */
    }
    el.hidden = due.length === 0;
    const tasks = new Set(due.map((c) => c.task_id)).size;
    el.replaceChildren(
      ...(due.length === 0
        ? []
        : [
            h('h2', {}, 'Repasar hoy'),
            h('p', { class: 'muted' }, `Te ${due.length === 1 ? 'toca' : 'tocan'} ${due.length} ${due.length === 1 ? 'tarjeta' : 'tarjetas'} de ${tasks} ${tasks === 1 ? 'tarea' : 'tareas'}.`),
            h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => ((await openReview(due)) > 0 ? refresh() : null) }, 'Repasar ahora'),
          ]),
    );
  }

  return { el, start: refresh, refresh };
}
