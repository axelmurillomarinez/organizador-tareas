import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast } from '../ui.js';
import { createNavMenu } from '../nav.js';
import { avatarEmoji } from '../avatars.js';
import { NOTICE_VERSION } from '../privacyNotice.js';
import { askEnableOnline, openNoticeDialog } from '../onlineDialogs.js';

// Pantalla de amigos (solo con cuenta). Dos estados: modo online apagado (explica y pide aceptar
// el aviso) y encendido (código, solicitudes, amigos y bloqueados). Lo único que se ve de otra
// persona es su apodo, su avatar y el nombre de su rango.

const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

const loadLists = async () => {
  const [friends, requests, blocks] = await Promise.all([
    api.get('/online/friends'),
    api.get('/online/requests'),
    api.get('/online/blocks'),
  ]);
  return { friends, requests, blocks };
};

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function buildFriends() {
  let state = await api.get('/online'); // { enabled, friend_code, ... } (si falla, main.js ofrece «Reintentar»)
  let lists = state.enabled ? await loadLists() : null;
  let busy = false;

  const content = h('div', { class: 'stack' });

  // ---------- Piezas ----------
  function person({ nickname, avatar }, extra) {
    return h(
      'div',
      { class: 'person' },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, avatarEmoji(avatar)),
      h(
        'div',
        { class: 'person-info' },
        h('span', { class: `person-name${nickname ? '' : ' muted'}` }, nickname ?? 'Sin apodo'),
        extra,
      ),
    );
  }

  // Botón que ejecuta una acción de la API: se desactiva mientras trabaja, avisa si falla y al
  // terminar recarga las listas (también si falla, porque quizá la otra persona ya cambió algo).
  function action(label, { kind = 'btn-ghost', ariaLabel, confirmText, run, success }) {
    return h(
      'button',
      {
        type: 'button',
        class: `btn ${kind}`,
        'aria-label': ariaLabel,
        onclick: async () => {
          if (busy) return;
          if (confirmText && !confirm(confirmText)) return;
          busy = true;
          content.setAttribute('aria-busy', 'true');
          try {
            await run();
            if (success) toast(success, 'success');
          } catch (error) {
            toast(userMessage(error), 'error');
          }
          try {
            lists = await loadLists();
          } catch (error) {
            toast(userMessage(error), 'error');
          } finally {
            busy = false;
            content.removeAttribute('aria-busy');
          }
          render();
        },
      },
      label,
    );
  }

  const list = (items) => h('ul', { class: 'people' }, items);
  const item = (...children) => h('li', { class: 'person-item' }, ...children);

  // ---------- Modo apagado ----------
  async function enable() {
    if (busy) return;
    const accepted = await askEnableOnline();
    if (!accepted) return;
    busy = true;
    try {
      state = await api.post('/online/enable', { age_confirmed: true, notice_version: NOTICE_VERSION });
      lists = await loadLists();
      toast('Modo online activado', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    } finally {
      busy = false;
    }
    render();
  }

  function renderOff() {
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Modo online'),
      h('p', {}, 'Agrega amigos con un código y mira el rango de cada quien. Es opcional y está apagado.'),
      h(
        'ul',
        { class: 'plain-list' },
        h('li', {}, 'Tus amigos solo ven tu apodo, tu avatar y tu rango.'),
        h('li', {}, 'Nunca ven tu correo, tus tareas ni tus notas.'),
        h('li', {}, 'Nadie puede buscarte: solo quien tenga tu código puede enviarte una solicitud, y tú decides si la aceptas.'),
        h('li', {}, 'Lo puedes apagar cuando quieras.'),
      ),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: enable }, 'Activar modo online'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: openNoticeDialog }, 'Leer el aviso de privacidad'),
    );
  }

  // ---------- Modo encendido ----------
  function renderCode() {
    const value = state.friend_code ?? '';
    const code = h(
      'code',
      { class: 'friend-code', 'aria-label': value ? `Tu código de amigo: ${value.split('').join(' ')}` : 'Sin código' },
      value ? formatCode(value) : '—',
    );
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Tu código de amigo'),
      code,
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            disabled: !value,
            onclick: async () => toast((await copyText(value)) ? 'Código copiado' : 'No se pudo copiar. Mantén presionado el código para copiarlo.'),
          },
          'Copiar',
        ),
        action('Cambiar código', {
          confirmText: 'El código anterior dejará de funcionar. Tus amistades no cambian. ¿Cambiarlo?',
          run: async () => {
            state = await api.post('/online/code');
          },
          success: 'Código nuevo listo',
        }),
      ),
      h('p', { class: 'muted small' }, 'Compártelo solo con personas que conozcas. Quien lo tenga puede enviarte una solicitud; tú decides si la aceptas.'),
      h('p', { class: 'muted small' }, 'Tus amigos ven tu apodo, avatar y rango. ', h('a', { href: '#/profile' }, 'Cámbialos en tu perfil'), '.'),
    );
  }

  function renderAdd() {
    const input = h('input', {
      type: 'text',
      id: 'friend-code',
      maxlength: 12,
      autocomplete: 'off',
      autocapitalize: 'characters',
      spellcheck: 'false',
      placeholder: 'ABCD-2345',
      'aria-describedby': 'friend-code-error',
      oninput: () => (error.hidden = true),
    });
    const error = h('p', { class: 'form-error', id: 'friend-code-error', role: 'alert', hidden: true });
    const send = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Enviar solicitud');

    async function submit(event) {
      event.preventDefault();
      if (busy) return;
      busy = true;
      send.disabled = true;
      error.hidden = true;
      try {
        const sent = await api.post('/online/requests', { code: input.value });
        toast(`Solicitud enviada a ${sent.nickname ?? 'esa persona'}`, 'success');
        input.value = '';
        lists = await loadLists();
        busy = false;
        render();
        return;
      } catch (err) {
        error.textContent = userMessage(err);
        error.hidden = false;
      }
      busy = false;
      send.disabled = false;
    }

    return h(
      'form',
      { class: 'card stack', novalidate: true, onsubmit: submit },
      h('h2', {}, 'Agregar un amigo'),
      h('div', { class: 'field' }, h('label', { for: 'friend-code' }, 'Código de tu amigo'), input, error),
      send,
    );
  }

  function renderRequests() {
    const { incoming, outgoing } = lists.requests;
    if (incoming.length === 0 && outgoing.length === 0) return null;
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Solicitudes'),
      incoming.length > 0 && [
        h('h3', { class: 'card-sub' }, 'Recibidas'),
        list(
          incoming.map((request) =>
            item(
              person(request),
              h(
                'div',
                { class: 'person-actions' },
                action('Aceptar', {
                  kind: 'btn-primary',
                  ariaLabel: `Aceptar a ${request.nickname ?? 'esta persona'}`,
                  run: () => api.post(`/online/requests/${request.id}/accept`),
                  success: 'Ahora son amigos',
                }),
                action('Rechazar', {
                  ariaLabel: `Rechazar a ${request.nickname ?? 'esta persona'}`,
                  run: () => api.delete(`/online/friendships/${request.id}`),
                  success: 'Solicitud rechazada',
                }),
                action('Bloquear', {
                  kind: 'btn-danger',
                  ariaLabel: `Bloquear a ${request.nickname ?? 'esta persona'}`,
                  confirmText: blockText(request.nickname),
                  run: () => api.post(`/online/friendships/${request.id}/block`),
                  success: 'Persona bloqueada',
                }),
              ),
            ),
          ),
        ),
      ],
      outgoing.length > 0 && [
        h('h3', { class: 'card-sub' }, 'Enviadas'),
        list(
          outgoing.map((request) =>
            item(
              person(request, h('span', { class: 'muted small' }, 'Esperando respuesta')),
              h(
                'div',
                { class: 'person-actions' },
                action('Cancelar', {
                  ariaLabel: `Cancelar la solicitud a ${request.nickname ?? 'esta persona'}`,
                  run: () => api.delete(`/online/friendships/${request.id}`),
                  success: 'Solicitud cancelada',
                }),
              ),
            ),
          ),
        ),
      ],
    );
  }

  const blockText = (nickname) =>
    `¿Bloquear a ${nickname ?? 'esta persona'}? Dejarán de ser amigos y no podrá enviarte solicitudes. No se entera de que la bloqueaste. Puedes desbloquearla en «Bloqueados».`;

  function renderFriends() {
    const { friends } = lists;
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, friends.length > 0 ? `Amigos (${friends.length})` : 'Amigos'),
      friends.length === 0
        ? h('p', { class: 'muted' }, 'Aún no tienes amigos. Comparte tu código o escribe el de un amigo.')
        : list(
            friends.map((friend) =>
              item(
                person(friend, h('span', { class: 'chip chip-accent' }, friend.rank_name ?? 'Sin rango')),
                h(
                  'div',
                  { class: 'person-actions' },
                  action('Quitar', {
                    ariaLabel: `Quitar a ${friend.nickname ?? 'esta persona'} de mis amigos`,
                    confirmText: `¿Quitar a ${friend.nickname ?? 'esta persona'} de tus amigos? Para volver a ser amigos tendrán que enviarse otra solicitud.`,
                    run: () => api.delete(`/online/friendships/${friend.id}`),
                    success: 'Amigo quitado',
                  }),
                  action('Bloquear', {
                    kind: 'btn-danger',
                    ariaLabel: `Bloquear a ${friend.nickname ?? 'esta persona'}`,
                    confirmText: blockText(friend.nickname),
                    run: () => api.post(`/online/friendships/${friend.id}/block`),
                    success: 'Persona bloqueada',
                  }),
                ),
              ),
            ),
          ),
    );
  }

  function renderBlocks() {
    const { blocks } = lists;
    if (blocks.length === 0) return null;
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Bloqueados'),
      list(
        blocks.map((block) =>
          item(
            person(block),
            h(
              'div',
              { class: 'person-actions' },
              action('Desbloquear', {
                ariaLabel: `Desbloquear a ${block.nickname ?? 'esta persona'}`,
                run: () => api.delete(`/online/blocks/${block.id}`),
                success: 'Persona desbloqueada',
              }),
            ),
          ),
        ),
      ),
    );
  }

  function renderSettings() {
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Privacidad'),
      h('p', { class: 'muted small' }, 'Si apagas el modo online, tus amigos dejan de verte y tú dejas de verlos. No se borra nada: tus amistades vuelven si lo activas otra vez.'),
      h(
        'div',
        { class: 'row' },
        action('Apagar modo online', {
          confirmText: '¿Apagar el modo online? Tus amigos dejarán de verte y tú dejarás de verlos. No se borra nada.',
          run: async () => {
            state = await api.post('/online/disable');
          },
          success: 'Modo online apagado',
        }),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: openNoticeDialog }, 'Aviso de privacidad'),
      ),
    );
  }

  function renderOn() {
    return [renderCode(), renderAdd(), renderRequests(), renderFriends(), renderBlocks(), renderSettings()];
  }

  // ---------- Armado ----------
  function render() {
    content.replaceChildren(...[state.enabled ? renderOn() : renderOff()].flat().filter(Boolean));
  }

  const nav = createNavMenu();
  const el = h(
    'div',
    { class: 'view' },
    h('header', { class: 'topbar' }, h('a', { class: 'back', href: '#/' }, '← Mis tareas'), nav.el),
    h('h1', {}, 'Amigos'),
    content,
  );

  render();

  return { el, cleanup: () => nav.destroy() };
}
