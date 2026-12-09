// Ventanas de amigos y grupos: invitar con enlace y QR, reportar, elegir a una persona, crear un grupo
// y cambiarle el nombre.
// El texto de otras personas (apodos, nombres de grupo) siempre se inserta como texto con h(), nunca como HTML.
import { h, toast } from './ui.js';
import { api } from './api.js';
import { userMessage } from './errors.js';
import { avatarEmoji } from './avatars.js';
import { qrSvg } from './qr.js';
import { inviteUrl, copyText } from './invite.js';
import { openDialog } from './onlineDialogs.js';

// Fila con el avatar y el apodo de una persona; extra va debajo del apodo (por ejemplo, su rango).
export function person({ nickname, avatar }, extra) {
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

// Motivos de un reporte: los mismos que acepta el servidor (REPORT_REASONS en online.service.js).
export const REPORT_REASONS = [
  ['offensive_nickname', 'Apodo o avatar ofensivo'],
  ['harassment', 'Acoso o insultos'],
  ['spam', 'Spam o publicidad'],
  ['impersonation', 'Se hace pasar por otra persona'],
  ['other', 'Otro motivo'],
];

const formatDay = (iso) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' });

// ---------- Invitar amigos: enlace y QR ----------
export function openInviteDialog() {
  return openDialog({
    title: 'Invitar amigos',
    className: 'notice-dialog',
    build: (close) => {
      const body = h('div', { class: 'stack', 'aria-live': 'polite' });
      const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cerrar');

      async function load() {
        body.replaceChildren(h('p', { class: 'muted' }, 'Preparando tu enlace…'));
        try {
          show(await api.post('/online/invite'));
        } catch (error) {
          body.replaceChildren(
            h('p', { class: 'form-error', role: 'alert' }, userMessage(error)),
            h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: load }, 'Reintentar'),
          );
        }
      }

      function show(invite) {
        const url = inviteUrl(invite.token);
        let qr = null;
        try {
          qr = qrSvg(url, { label: 'Código QR de tu enlace de invitación' });
        } catch {
          // si el QR no se puede dibujar, el enlace sigue sirviendo
        }
        const field = h('input', {
          type: 'text',
          id: 'invite-link',
          class: 'invite-link',
          readonly: true,
          value: url,
          onfocus: (event) => event.target.select(),
        });
        const share =
          typeof navigator.share === 'function' &&
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost',
              onclick: async () => {
                try {
                  await navigator.share({
                    title: 'Organizador de tareas',
                    text: 'Sé mi amigo en Organizador de tareas',
                    url,
                  });
                } catch {
                  // la persona cerró el menú de compartir: no es un error
                }
              },
            },
            'Compartir',
          );
        const cancel = h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: async () => {
              if (!confirm('El enlace dejará de funcionar. Tus amistades no cambian. ¿Cancelarlo?')) return;
              cancel.disabled = true;
              try {
                await api.delete('/online/invite');
                body.replaceChildren(
                  h('p', {}, 'Enlace cancelado. Ya nadie puede usarlo.'),
                  h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: load }, 'Crear un enlace nuevo'),
                );
              } catch (error) {
                toast(userMessage(error), 'error');
                cancel.disabled = false;
              }
            },
          },
          'Cancelar este enlace',
        );
        body.replaceChildren(
          h('p', {}, 'Comparte tu enlace o muestra el código QR. Quien lo abra, inicie sesión (o cree su cuenta) y lo acepte será tu amigo al instante.'),
          qr && h('div', { class: 'qr-box' }, qr),
          h('div', { class: 'field' }, h('label', { for: 'invite-link' }, 'Tu enlace'), field),
          h(
            'div',
            { class: 'row' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-primary',
                onclick: async () => toast((await copyText(url)) ? 'Enlace copiado' : 'No se pudo copiar. Mantén presionado el enlace para copiarlo.'),
              },
              'Copiar enlace',
            ),
            share,
            cancel,
          ),
          h(
            'p',
            { class: 'muted small' },
            `Sirve para hasta ${invite.max_uses} personas (lo han usado ${invite.uses}) y caduca el ${formatDay(invite.expires_at)}.`,
          ),
          h('p', { class: 'muted small' }, 'Cualquiera que tenga el enlace puede hacerse tu amigo sin que tú lo apruebes: compártelo solo con personas que conozcas.'),
        );
      }

      load();
      return [body, closeButton];
    },
  });
}

// ---------- Elegir a una persona de una lista ----------
// Devuelve la persona elegida, o undefined si se cierra la ventana.
export function pickPerson({ title, intro, people, actionLabel, danger = false, empty = 'No hay a quién elegir.' }) {
  return openDialog({
    title,
    className: 'notice-dialog',
    build: (close) => [
      intro && h('p', { class: 'muted small' }, intro),
      people.length === 0
        ? h('p', { class: 'muted' }, empty)
        : h(
            'ul',
            { class: 'people' },
            people.map((p) =>
              h(
                'li',
                { class: 'person-item' },
                person(p, p.rank_name && h('span', { class: 'chip chip-accent' }, p.rank_name)),
                h(
                  'div',
                  { class: 'person-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      class: `btn ${danger ? 'btn-danger' : 'btn-ghost'}`,
                      'aria-label': `${actionLabel} a ${p.nickname ?? 'esta persona'}`,
                      onclick: () => close(p),
                    },
                    actionLabel,
                  ),
                ),
              ),
            ),
          ),
      h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cerrar'),
    ],
  });
}

// ---------- Reportar ----------
// Devuelve el motivo elegido (ver REPORT_REASONS), o undefined si cancela.
export function askReportReason({ nickname }) {
  return openDialog({
    title: `Reportar a ${nickname ?? 'esta persona'}`,
    className: 'notice-dialog',
    build: (close) => {
      let chosen = null;
      const send = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true, onclick: () => close(chosen) }, 'Enviar reporte');
      const options = REPORT_REASONS.map(([value, label], i) => {
        const input = h('input', {
          type: 'radio',
          name: 'report-reason',
          id: `report-reason-${i}`,
          value,
          onchange: () => {
            chosen = value;
            send.disabled = false;
          },
        });
        return h('label', { class: 'check-row', for: `report-reason-${i}` }, input, h('span', {}, label));
      });
      return [
        h('fieldset', { class: 'reason-list' }, h('legend', { class: 'sr-only' }, 'Motivo del reporte'), options),
        h(
          'p',
          { class: 'muted small' },
          'Tu reporte se guarda y lo revisa la persona que administra la app. No recibirás una respuesta automática y la otra persona no se entera. Si no quieres volver a ver a alguien, también puedes bloquearla.',
        ),
        send,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      ];
    },
  });
}

// ---------- Crear un grupo ----------
// onCreate(nombre) debe crear el grupo y devolver su resultado, o lanzar un error con mensaje (se
// muestra aquí y la ventana sigue abierta para corregir). Devuelve ese resultado, o undefined si cancela.
export function askCreateGroup({ onCreate }) {
  return openDialog({
    title: 'Crear un grupo',
    build: (close) => {
      const input = h('input', {
        type: 'text',
        id: 'group-name',
        maxlength: 40,
        autocomplete: 'off',
        placeholder: 'Ej. Cálculo 3B',
        'aria-describedby': 'group-name-error',
        oninput: update,
      });
      const error = h('p', { class: 'form-error', id: 'group-name-error', role: 'alert', hidden: true });
      const create = h('button', { type: 'submit', class: 'btn btn-primary btn-block', disabled: true }, 'Crear grupo');
      let busy = false;
      function update() {
        create.disabled = busy || input.value.trim() === '';
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || input.value.trim() === '') return;
        busy = true;
        create.textContent = 'Creando…';
        update();
        try {
          close(await onCreate(input.value));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          create.textContent = 'Crear grupo';
          create.disabled = input.value.trim() === '';
        }
      }
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'Recibirás un código para compartir con tu clase o tu grupo. Puedes crear hasta 3 grupos y estar en hasta 5.'),
        h('div', { class: 'field' }, h('label', { for: 'group-name' }, 'Nombre del grupo'), input, error),
        create,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}

// Ventana para cambiarle el nombre a un grupo (solo el creador, una vez cada 24 horas). onRename(name)
// llama a la API; si falla, el error se muestra debajo del campo. Resuelve con el grupo renombrado o
// undefined si se cancela.
export function askRenameGroup({ name, onRename }) {
  return openDialog({
    title: 'Cambiar el nombre del grupo',
    build: (close) => {
      const input = h('input', {
        type: 'text',
        id: 'group-rename',
        maxlength: 40,
        autocomplete: 'off',
        value: name,
        'aria-describedby': 'group-rename-error',
        oninput: update,
      });
      const error = h('p', { class: 'form-error', id: 'group-rename-error', role: 'alert', hidden: true });
      const save = h('button', { type: 'submit', class: 'btn btn-primary btn-block', disabled: true }, 'Guardar nombre');
      let busy = false;
      const unchanged = () => input.value.trim() === '' || input.value.trim().replace(/\s+/g, ' ') === name;
      function update() {
        save.disabled = busy || unchanged();
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || unchanged()) return;
        busy = true;
        save.textContent = 'Guardando…';
        update();
        try {
          close(await onRename(input.value));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          save.textContent = 'Guardar nombre';
          save.disabled = unchanged();
        }
      }
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'Todos los miembros verán el nombre nuevo. Solo puedes cambiarlo una vez cada 24 horas.'),
        h('div', { class: 'field' }, h('label', { for: 'group-rename' }, 'Nombre del grupo'), input, error),
        save,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}
