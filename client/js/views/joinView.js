import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast } from '../ui.js';
import { createNavMenu } from '../nav.js';
import { NOTICE_VERSION } from '../privacyNotice.js';
import { askEnableOnline, openNoticeDialog } from '../onlineDialogs.js';
import { avatarEmoji } from '../avatars.js';
import { savePendingInvite, clearPendingInvite } from '../invite.js';
import { leaveLocalMode } from '../local/mode.js';

// Pantalla que se abre con un enlace o QR de invitación (#/join/<enlace>). Muestra quién invita y
// deja aceptar o no. Aceptar los vuelve amigos de inmediato. Nada se hace sin que la persona toque «Aceptar».

function shell(content) {
  const nav = createNavMenu();
  const el = h(
    'div',
    { class: 'view' },
    h('header', { class: 'topbar' }, h('a', { class: 'back', href: '#/' }, '← Mis tareas'), nav.el),
    h('h1', {}, 'Invitación de amistad'),
    content,
  );
  return { el, cleanup: () => nav.destroy() };
}

// Con cuenta: vista previa de quién invita y botones para aceptar o no.
export async function buildJoin(token) {
  let preview;
  try {
    preview = await api.post('/online/invite/preview', { token });
  } catch (error) {
    // Un enlace que no sirve se explica aquí mismo (no como «Algo salió mal»)
    return shell(
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, 'No se pudo abrir la invitación'),
        h('p', { role: 'alert' }, userMessage(error)),
        h('a', { class: 'btn btn-primary btn-block', href: '#/' }, 'Ir a mis tareas'),
      ),
    );
  }

  const who = preview.nickname ?? 'Alguien';
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const accept = h('button', { type: 'button', class: 'btn btn-primary btn-block' }, 'Aceptar');
  const later = h('a', { class: 'btn btn-ghost btn-block', href: '#/' }, 'Ahora no');

  // Para aceptar hace falta el modo online con el aviso vigente: si no, se pide aceptarlo aquí mismo.
  async function ensureOnline() {
    const state = await api.get('/online');
    if (state.enabled && (state.notice_version ?? 0) >= NOTICE_VERSION) return true;
    const accepted = await askEnableOnline(
      state.enabled
        ? { title: 'El aviso de privacidad cambió', intro: 'Ahora incluye las clases y maestros, el ranking mensual entre amigos, las fotos (de perfil y de apuntes), los cuestionarios con calificaciones, además de grupos, invitaciones por enlace y reportes. Léelo para continuar.', confirmLabel: 'Aceptar' }
        : {},
    );
    if (!accepted) return false;
    await api.post('/online/enable', { age_confirmed: true, notice_version: NOTICE_VERSION });
    return true;
  }

  accept.onclick = async () => {
    accept.disabled = true;
    error.hidden = true;
    try {
      if (!(await ensureOnline())) {
        accept.disabled = false;
        return;
      }
      const friend = await api.post('/online/invite/accept', { token });
      toast(`Ahora eres amigo de ${friend.nickname ?? 'esa persona'}`, 'success');
      location.hash = '#/friends';
      return;
    } catch (err) {
      error.textContent = userMessage(err);
      error.hidden = false;
    }
    accept.disabled = false;
  };

  const card = preview.already_friends
    ? h(
        'section',
        { class: 'card stack' },
        h('div', { class: 'person' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, avatarEmoji(preview.avatar)), h('span', { class: 'person-name' }, who)),
        h('p', {}, 'Ya son amigos. No hace falta aceptar nada.'),
        h('a', { class: 'btn btn-primary btn-block', href: '#/friends' }, 'Ver mis amigos'),
      )
    : h(
        'section',
        { class: 'card stack' },
        h('div', { class: 'person' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, avatarEmoji(preview.avatar)), h('span', { class: 'person-name' }, who)),
        h('p', {}, `${who} te invitó a ser su amigo en Organizador de tareas.`),
        h('p', { class: 'muted small' }, 'Si aceptas, se vuelven amigos al instante. Se verán el apodo, el avatar y el rango; nunca tus tareas, tus notas ni tu correo.'),
        error,
        accept,
        later,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: openNoticeDialog }, 'Leer el aviso de privacidad'),
      );

  return shell(card);
}

// Sin cuenta: para ser amigos hace falta una cuenta. Se guarda la invitación para retomarla al entrar.
export function buildJoinLocal(token) {
  return shell(
    h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Necesitas una cuenta'),
      h('p', {}, 'Estás usando la app sin cuenta, y para ser amigos se necesita una cuenta. Tus tareas de este dispositivo se conservan.'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-block',
          onclick: () => {
            savePendingInvite(token);
            leaveLocalMode(); // recarga: al iniciar sesión se retoma la invitación
          },
        },
        'Crear cuenta o iniciar sesión',
      ),
      h('a', { class: 'btn btn-ghost btn-block', href: '#/', onclick: clearPendingInvite }, 'Ahora no'),
    ),
  );
}
