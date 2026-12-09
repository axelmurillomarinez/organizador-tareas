// Avisos de grupos al abrir la app (con cuenta): por ahora, «El grupo X fue borrado», que deja el
// creador al borrar un grupo. Cada aviso se muestra una sola vez: el servidor lo borra al entregarlo.
// Si algo falla (sin internet, base sin la migración de la fase 9…), no se muestra nada y la app
// sigue normal.
import { h } from './ui.js';
import { api } from './api.js';
import { openDialog } from './onlineDialogs.js';

let running = false;

export async function showGroupNotices() {
  if (running) return;
  running = true;
  try {
    const notices = (await api.post('/groups/notices')).filter((n) => n.kind === 'group_deleted');
    if (notices.length === 0) return;
    await openDialog({
      title: notices.length === 1 ? 'Se borró un grupo' : 'Se borraron algunos grupos',
      build: (close) =>
        h(
          'div',
          { class: 'stack' },
          h(
            'ul',
            { class: 'plain-list' },
            notices.map((n) => h('li', {}, `El grupo «${n.group_name}» fue borrado por su creador.`)),
          ),
          h('p', { class: 'muted small' }, 'Ya no aparece en tu lista de grupos. Puedes crear uno o unirte a otro con un código.'),
          h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => close() }, 'Entendido'),
        ),
    });
  } catch {
    // Sin aviso: no es importante como para interrumpir.
  } finally {
    running = false;
  }
}
