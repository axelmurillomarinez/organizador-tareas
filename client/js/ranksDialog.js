// Ventana con todos los rangos: el actual resaltado, los que aún no se alcanzan atenuados
// y la barra hacia el siguiente. Los rangos vienen de GET /api/ranks.
import { api } from './api.js';
import { h } from './ui.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// progress: la fila de GET /api/progress (la misma que muestra la pantalla de inicio).
export async function openRanksDialog(progress) {
  const ranks = await api.get('/ranks');
  const remaining = progress.next_rank_id ? progress.next_rank_min_tasks - progress.completed_tasks : 0;

  const items = ranks.map((rank) => {
    const current = rank.id === progress.rank_id;
    const locked = rank.min_tasks > progress.completed_tasks;
    return h(
      'li',
      {
        class: `rank-item${current ? ' current' : ''}${locked ? ' locked' : ''}`,
        'aria-current': current ? 'true' : null,
      },
      h('span', { class: 'rank-item-name' }, rank.name, current && h('span', { class: 'chip chip-accent' }, 'Tu rango')),
      h(
        'span',
        { class: 'muted small' },
        rank.min_tasks === 0 ? 'Desde el inicio' : plural(rank.min_tasks, 'tarea', 'tareas'),
      ),
    );
  });

  const fill = h('div', { class: 'xp-fill' });
  const bar = h(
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
  );

  const dialog = h(
    'dialog',
    { class: 'ranks-dialog', 'aria-labelledby': 'ranks-title' },
    h(
      'div',
      { class: 'stack ranks-body' },
      h('h2', { id: 'ranks-title' }, 'Rangos'),
      h('ul', { class: 'rank-list' }, ...items),
      bar,
      h(
        'p',
        { class: 'muted small' },
        progress.next_rank_id
          ? `Te faltan ${plural(remaining, 'tarea', 'tareas')} para ser ${progress.next_rank_name}`
          : '¡Alcanzaste el rango máximo!',
      ),
      h(
        'button',
        { type: 'button', class: 'btn btn-ghost btn-block', autofocus: true, onclick: () => dialog.close() },
        'Cerrar',
      ),
    ),
  );

  // Un toque fuera de la ventana también la cierra
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();

  // La barra se anima de 0 al valor real, como la de la pantalla de inicio
  requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = `${progress.progress_pct}%`)));
}
