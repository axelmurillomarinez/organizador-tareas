import { api } from './api.js';
import { userMessage } from './errors.js';
import { h, toast } from './ui.js';
import { openDialog } from './onlineDialogs.js';
import { person, pickPerson, askReportReason } from './socialDialogs.js';
import { canUseSocial } from './views/homeSocial.js';

// Herramientas de amigos del menú «Configuración» (fase 3 del rediseño): reportar, bloquear y ver los bloqueados.
// Salen del menú de cualquier pantalla, así que cada una pide lo que necesita (no dependen de la pantalla Amigos).
// Si el modo online está apagado o falta aceptar el aviso vigente, solo explican cómo activarlo. Al terminar
// avisan con el evento FRIENDS_CHANGED, para que la pantalla Amigos (si está abierta) recargue sus listas.

export const FRIENDS_CHANGED = 'friends-changed';
const changed = () => window.dispatchEvent(new Event(FRIENDS_CHANGED));

export const blockText = (nickname) =>
  `¿Bloquear a ${nickname ?? 'esta persona'}? Dejarán de ser amigos y no podrá enviarte solicitudes. No se entera de que la bloqueaste. Puedes desbloquearla en «Configuración», «Personas bloqueadas».`;

// true si se puede seguir; si no, explica qué hacer (el estado se pide cada vez: puede haber cambiado)
async function ready() {
  let state;
  try {
    state = await api.get('/online');
  } catch (error) {
    toast(userMessage(error), 'error');
    return false;
  }
  if (canUseSocial(state)) return true;
  await openDialog({
    title: 'Primero activa el modo online',
    build: (close) => [
      h('p', {}, 'Esto funciona con el modo online. Entra a «Amigos», lee el aviso de privacidad y actívalo (si ya estaba activo, acepta el aviso nuevo).'),
      h('a', { class: 'btn btn-primary btn-block', href: '#/friends', onclick: () => close() }, 'Ir a Amigos'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cerrar'),
    ],
  });
  return false;
}

async function load(path) {
  try {
    return await api.get(path);
  } catch (error) {
    toast(userMessage(error), 'error');
    return null;
  }
}

async function perform(run, success) {
  try {
    await run();
    toast(success, 'success');
  } catch (error) {
    toast(userMessage(error), 'error');
  }
  changed(); // también si falló: quizá la otra persona ya cambió algo
}

export async function reportFriend() {
  if (!(await ready())) return;
  const friends = await load('/online/friends');
  if (!friends) return;
  const friend = await pickPerson({
    title: 'Reportar a un amigo',
    intro: 'Elige a quién quieres reportar.',
    people: friends,
    actionLabel: 'Reportar',
    empty: 'Aún no tienes amigos a quienes reportar.',
  });
  if (!friend) return;
  const reason = await askReportReason({ nickname: friend.nickname });
  if (!reason) return;
  await perform(() => api.post(`/online/friendships/${friend.id}/report`, { reason }), 'Reporte enviado. Gracias por avisar.');
}

export async function blockFriend() {
  if (!(await ready())) return;
  const friends = await load('/online/friends');
  if (!friends) return;
  const friend = await pickPerson({
    title: 'Bloquear a un amigo',
    intro: 'Elige a quién quieres bloquear.',
    people: friends,
    actionLabel: 'Bloquear',
    danger: true,
    empty: 'Aún no tienes amigos a quienes bloquear.',
  });
  if (!friend || !confirm(blockText(friend.nickname))) return;
  await perform(() => api.post(`/online/friendships/${friend.id}/block`), 'Persona bloqueada');
}

// Lista de bloqueados dentro de una ventana; al desbloquear se actualiza en su lugar.
export async function openBlocked() {
  if (!(await ready())) return;
  let blocks = await load('/online/blocks');
  if (!blocks) return;
  return openDialog({
    title: 'Personas bloqueadas',
    className: 'notice-dialog',
    build: (close) => {
      const box = h('div', { class: 'stack' });
      function draw() {
        box.replaceChildren(
          blocks.length === 0
            ? h('p', { class: 'muted' }, 'No tienes a nadie bloqueado.')
            : h(
                'ul',
                { class: 'people' },
                blocks.map((block) =>
                  h(
                    'li',
                    { class: 'person-item' },
                    person(block),
                    h(
                      'div',
                      { class: 'person-actions' },
                      h(
                        'button',
                        {
                          type: 'button',
                          class: 'btn btn-ghost',
                          'aria-label': `Desbloquear a ${block.nickname ?? 'esta persona'}`,
                          onclick: async (event) => {
                            event.currentTarget.disabled = true;
                            await perform(() => api.delete(`/online/blocks/${block.id}`), 'Persona desbloqueada');
                            blocks = (await load('/online/blocks')) ?? blocks;
                            draw();
                          },
                        },
                        'Desbloquear',
                      ),
                    ),
                  ),
                ),
              ),
        );
      }
      draw();
      return [box, h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cerrar')];
    },
  });
}
