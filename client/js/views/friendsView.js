import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast } from '../ui.js';
import { createNavMenu } from '../nav.js';
import { NOTICE_VERSION } from '../privacyNotice.js';
import { askEnableOnline, openNoticeDialog, openDialog } from '../onlineDialogs.js';
import { copyText } from '../invite.js';
import { person, openInviteDialog, pickPerson, askReportReason } from '../socialDialogs.js';
import { buildGroupsPanel } from './groupsView.js';
import { buildRankingPanel } from './rankingView.js';

// Pantalla de amigos (solo con cuenta) y, con la misma pantalla, «Grupos» y «Ranking»: no hay pestañas,
// a Grupos y Ranking se llega desde sus tarjetas del inicio. Con el modo online apagado solo explica y pide
// aceptar el aviso. Con el modo encendido, Amigos muestra tus amigos, solicitudes, tu código y cómo agregar
// a alguien. Arriba a la izquierda va «← Mis tareas» y a la derecha «Configuración de amigos» (reportar,
// bloquear y los bloqueados), con el menú de siempre debajo; justo debajo del título va el botón de la
// pantalla («Invitar amigos» en Amigos, «Crear grupo» en Grupos). Lo único que se ve de otra persona es su
// apodo, su avatar y el nombre de su rango y, en el ranking mensual, cuántas tareas completó ese mes.

const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

const loadLists = async () => {
  const [friends, requests, blocks] = await Promise.all([
    api.get('/online/friends'),
    api.get('/online/requests'),
    api.get('/online/blocks'),
  ]);
  return { friends, requests, blocks };
};

const blockText = (nickname) =>
  `¿Bloquear a ${nickname ?? 'esta persona'}? Dejarán de ser amigos y no podrá enviarte solicitudes. No se entera de que la bloqueaste. Puedes desbloquearla en «Configuración de amigos».`;

export async function buildFriends(tab = 'friends') {
  let state = await api.get('/online'); // { enabled, friend_code, ... } (si falla, main.js ofrece «Reintentar»)
  let lists = state.enabled ? await loadLists() : null;
  let panel = null; // pantalla Grupos
  let rankPanel = null; // pantalla Ranking
  let busy = false;
  let nav = null;

  const content = h('div', { class: 'stack' });
  const top = h('header', { class: 'topbar' });
  const title = h('h1', {});
  const actionEl = h('div', { class: 'row' }); // botón principal de la pantalla (donde antes iban las pestañas)
  const el = h('div', { class: 'view' }, top, title, actionEl, content);

  // El aviso cambió desde que la persona activó el modo online: las funciones nuevas lo piden de nuevo
  const needsNotice = () => state.enabled && (state.notice_version ?? 0) < NOTICE_VERSION;

  // ---------- Piezas ----------
  // Botón que ejecuta una acción de la API: se desactiva mientras trabaja, avisa si falla y al
  // terminar recarga las listas (también si falla, porque quizá la otra persona ya cambió algo).
  async function perform({ run, success, confirmText }) {
    if (busy) return;
    if (confirmText && !confirm(confirmText)) return;
    const wasEnabled = state.enabled;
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
    // Si se apagó el modo online cambia toda la pantalla, no solo el contenido
    if (state.enabled !== wasEnabled) {
      setTitle();
      renderAction();
      renderTop();
    }
    renderContent();
  }

  function action(label, { kind = 'btn-ghost', ariaLabel, ...options }) {
    return h('button', { type: 'button', class: `btn ${kind}`, 'aria-label': ariaLabel, onclick: () => perform(options) }, label);
  }

  const list = (items) => h('ul', { class: 'people' }, items);
  const item = (...children) => h('li', { class: 'person-item' }, ...children);

  // ---------- Aviso actualizado ----------
  async function acceptNotice() {
    const accepted = await askEnableOnline({
      title: 'El aviso de privacidad cambió',
      intro: 'Ahora incluye las clases y maestros y el ranking mensual entre amigos, además de grupos, invitaciones por enlace y reportes. Léelo para usar esas funciones.',
      confirmLabel: 'Aceptar',
    });
    if (!accepted) return false;
    try {
      state = await api.post('/online/enable', { age_confirmed: true, notice_version: NOTICE_VERSION });
      toast('Aviso aceptado', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
      return false;
    }
    await remount();
    return true;
  }

  // Corre fn solo si la persona ya aceptó la versión actual del aviso (se lo pide si hace falta)
  const withNotice = (fn) => async () => {
    if (needsNotice() && !(await acceptNotice())) return;
    await fn();
  };

  // ---------- Modo apagado ----------
  async function enable() {
    if (busy) return;
    const accepted = await askEnableOnline();
    if (!accepted) return;
    busy = true;
    try {
      state = await api.post('/online/enable', { age_confirmed: true, notice_version: NOTICE_VERSION });
      toast('Modo online activado', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
      busy = false;
      return;
    }
    busy = false;
    await remount();
  }

  function renderOff() {
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Modo online'),
      h('p', {}, 'Agrega amigos con un código o un enlace, y únete a grupos o clases. Es opcional y está apagado.'),
      h(
        'ul',
        { class: 'plain-list' },
        h('li', {}, 'Tus amigos y los miembros de tus grupos solo ven tu apodo, tu avatar y tu rango.'),
        h('li', {}, 'Nunca ven tu correo, tus tareas ni tus notas. En el ranking mensual de amigos ven cuántas tareas completaste en el mes (solo el número) y puedes salirte cuando quieras.'),
        h('li', {}, 'Nadie puede buscarte: solo quien tenga tu código o tu enlace puede agregarte.'),
        h('li', {}, 'Lo puedes apagar cuando quieras.'),
      ),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: enable }, 'Activar modo online'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: openNoticeDialog }, 'Leer el aviso de privacidad'),
    );
  }

  // ---------- Pestaña Amigos ----------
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
      h('p', { class: 'muted small' }, 'Tus amigos ven tu apodo, avatar y rango, y en el ranking cuántas tareas completaste en el mes. ', h('a', { href: '#/profile' }, 'Cambia tu apodo y avatar en tu perfil'), '.'),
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
        renderContent();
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
      h('h2', {}, 'Agregar un amigo con su código'),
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

  function renderFriends() {
    const { friends } = lists;
    return h(
      'section',
      { class: 'card stack', 'aria-label': 'Tus amigos' },
      h('h2', {}, friends.length > 0 ? `Amigos (${friends.length})` : 'Amigos'),
      friends.length === 0
        ? h('p', { class: 'muted' }, 'Aún no tienes amigos. Usa «Invitar amigos», comparte tu código o escribe el de un amigo.')
        : list(
            friends.map((friend) =>
              item(
                person(friend, h('span', { class: 'chip chip-accent' }, friend.rank_name ?? 'Sin rango')),
                h(
                  'div',
                  { class: 'person-actions' },
                  action('Quitar', {
                    ariaLabel: `Quitar a ${friend.nickname ?? 'esta persona'} de mis amigos`,
                    confirmText: `¿Quitar a ${friend.nickname ?? 'esta persona'} de tus amigos? Para volver a ser amigos tendrán que enviarse otra solicitud o usar una invitación.`,
                    run: () => api.delete(`/online/friendships/${friend.id}`),
                    success: 'Amigo quitado',
                  }),
                ),
              ),
            ),
          ),
    );
  }

  function renderPrivacy() {
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Privacidad'),
      h('p', { class: 'muted small' }, 'Si apagas el modo online, tus amigos y los miembros de tus grupos dejan de verte y tú dejas de verlos. No se borra nada: tus amistades y grupos vuelven si lo activas otra vez.'),
      h(
        'div',
        { class: 'row' },
        action('Apagar modo online', {
          confirmText: '¿Apagar el modo online? Tus amigos y los miembros de tus grupos dejarán de verte y tú dejarás de verlos. No se borra nada.',
          run: async () => {
            state = await api.post('/online/disable');
          },
          success: 'Modo online apagado',
          // al apagarlo cambia toda la pantalla (barra superior, botón de acción)
        }),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: openNoticeDialog }, 'Aviso de privacidad'),
      ),
    );
  }

  // ---------- Configuración de amigos ----------
  async function reportFriend() {
    const friend = await pickPerson({
      title: 'Reportar a un amigo',
      intro: 'Elige a quién quieres reportar.',
      people: lists.friends,
      actionLabel: 'Reportar',
      empty: 'Aún no tienes amigos a quienes reportar.',
    });
    if (!friend) return;
    const reason = await askReportReason({ nickname: friend.nickname });
    if (!reason) return;
    await perform({
      run: () => api.post(`/online/friendships/${friend.id}/report`, { reason }),
      success: 'Reporte enviado. Gracias por avisar.',
    });
  }

  async function blockFriend() {
    const friend = await pickPerson({
      title: 'Bloquear a un amigo',
      intro: 'Elige a quién quieres bloquear.',
      people: lists.friends,
      actionLabel: 'Bloquear',
      danger: true,
      empty: 'Aún no tienes amigos a quienes bloquear.',
    });
    if (!friend) return;
    await perform({
      confirmText: blockText(friend.nickname),
      run: () => api.post(`/online/friendships/${friend.id}/block`),
      success: 'Persona bloqueada',
    });
  }

  // Lista de bloqueados dentro de una ventana; al desbloquear se actualiza en su lugar.
  function openBlocked() {
    return openDialog({
      title: 'Personas bloqueadas',
      className: 'notice-dialog',
      build: (close) => {
        const box = h('div', { class: 'stack' });
        function draw() {
          box.replaceChildren(
            lists.blocks.length === 0
              ? h('p', { class: 'muted' }, 'No tienes a nadie bloqueado.')
              : list(
                  lists.blocks.map((block) =>
                    item(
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
                              try {
                                await api.delete(`/online/blocks/${block.id}`);
                                toast('Persona desbloqueada', 'success');
                              } catch (error) {
                                toast(userMessage(error), 'error');
                              }
                              try {
                                lists = await loadLists();
                              } catch (error) {
                                toast(userMessage(error), 'error');
                              }
                              draw();
                              renderContent();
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

  // ---------- Armado ----------
  // Botón principal de la pantalla, debajo del título. Sin modo online, o sin el aviso vigente aceptado en
  // Grupos, no hay nada que hacer y la fila se oculta.
  function renderAction() {
    let button = null;
    if (state.enabled && tab === 'friends') {
      button = h('button', { type: 'button', class: 'btn btn-primary', onclick: withNotice(openInviteDialog) }, 'Invitar amigos');
    } else if (state.enabled && tab === 'groups' && panel) {
      button = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => panel.createGroup() }, 'Crear grupo');
    }
    actionEl.replaceChildren(...(button ? [button] : []));
    actionEl.hidden = !button;
  }

  function renderTop() {
    nav?.destroy();
    const back = h('a', { class: 'back', href: '#/' }, '← Mis tareas');
    nav =
      state.enabled && tab === 'friends'
        ? createNavMenu({
            label: 'Configuración de amigos',
            icon: '⚙',
            extraItems: [
              { label: 'Reportar a un amigo', onclick: withNotice(reportFriend) },
              { label: 'Bloquear a un amigo', onclick: blockFriend },
              { label: 'Personas bloqueadas', onclick: openBlocked },
            ],
          })
        : createNavMenu();
    top.replaceChildren(back, nav.el);
  }

  // Tarjeta que pide aceptar el aviso nuevo antes de usar Grupos o Ranking
  const noticeGate = (heading, text) =>
    h(
      'section',
      { class: 'card stack' },
      h('h2', {}, heading),
      h('p', {}, text),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: acceptNotice }, 'Leer y aceptar'),
    );

  function renderContent() {
    if (!state.enabled) {
      content.replaceChildren(renderOff());
    } else if (tab === 'groups') {
      content.replaceChildren(
        panel ? panel.el : noticeGate('Grupos o clases', 'El aviso de privacidad cambió. Léelo y acéptalo para usar los grupos.'),
      );
    } else if (tab === 'ranking') {
      content.replaceChildren(
        rankPanel
          ? rankPanel.el
          : noticeGate('Ranking mensual', 'El aviso de privacidad cambió: ahora explica el ranking mensual entre amigos. Léelo y acéptalo para verlo.'),
      );
    } else {
      content.replaceChildren(...[renderFriends(), renderRequests(), renderCode(), renderAdd(), renderPrivacy()].filter(Boolean));
    }
  }

  const setTitle = () => {
    title.textContent = !state.enabled ? 'Amigos' : tab === 'groups' ? 'Grupos' : tab === 'ranking' ? 'Ranking' : 'Amigos';
  };

  // Solo se arma el panel de la pantalla abierta, y solo si la persona ya aceptó el aviso vigente
  async function buildPanels() {
    const ready = state.enabled && !needsNotice();
    panel = ready && tab === 'groups' ? await buildGroupsPanel() : null;
    rankPanel = ready && tab === 'ranking' ? await buildRankingPanel({ onState: (next) => { state = next; } }) : null;
  }

  // Vuelve a cargar todo y a dibujar la pantalla (al activar el modo o aceptar el aviso nuevo)
  async function mount() {
    state = await api.get('/online');
    lists = state.enabled ? await loadLists() : null;
    await buildPanels();
    setTitle();
    renderAction();
    renderTop();
    renderContent();
  }

  async function remount() {
    try {
      await mount();
    } catch (error) {
      toast(userMessage(error), 'error');
    }
  }

  setTitle();
  await buildPanels();
  renderAction();
  renderTop();
  renderContent();

  return { el, cleanup: () => nav?.destroy() };
}
