// Ventanas de amigos y grupos: invitar con enlace y QR, reportar, elegir a una persona y crear un grupo.
// El texto de otras personas (apodos, nombres de grupo) siempre se inserta como texto con h(), nunca como HTML.
import { h, toast } from './ui.js';
import { api } from './api.js';
import { userMessage } from './errors.js';
import { avatarNode } from './photos.js';
import { qrSvg } from './qr.js';
import { inviteUrl, copyText } from './invite.js';
import { openDialog } from './onlineDialogs.js';

// Fila con el avatar y el apodo de una persona; extra va debajo del apodo (por ejemplo, su rango).
export function person({ nickname, avatar, photo }, extra) {
  return h(
    'div',
    { class: 'person' },
    avatarNode({ avatar, photo }),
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
  ['inappropriate_photo', 'Foto inapropiada'],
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
          // '' y no null: replaceChildren escribe el texto «null» si recibe null
          qr ? h('div', { class: 'qr-box' }, qr) : '',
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

// ---------- Crear un grupo (o una clase, si es maestro) ----------
// onCreate(nombre) debe crear el grupo y devolver su resultado, o lanzar un error con mensaje (se
// muestra aquí y la ventana sigue abierta para corregir). Devuelve ese resultado, o undefined si cancela.
// Con rename = { name } cambia el nombre de un grupo o clase que ya existe (solo su creador): onCreate recibe el nombre nuevo.
export function askCreateGroup({ onCreate, isClass = false, rename = null }) {
  const noun = isClass ? 'clase' : 'grupo';
  const action = rename ? 'Guardar nombre' : `Crear ${noun}`;
  return openDialog({
    title: rename ? `Cambiar el nombre de la ${noun}` : isClass ? 'Crear una clase' : 'Crear un grupo',
    build: (close) => {
      const input = h('input', {
        type: 'text',
        id: 'group-name',
        maxlength: 40,
        value: rename?.name ?? '',
        autocomplete: 'off',
        placeholder: isClass ? 'Ej. Matemáticas 3A' : 'Ej. Cálculo 3B',
        'aria-describedby': 'group-name-hint group-name-error',
        oninput: update,
      });
      const error = h('p', { class: 'form-error', id: 'group-name-error', role: 'alert', hidden: true });
      const create = h('button', { type: 'submit', class: 'btn btn-primary btn-block', disabled: true }, action);
      let busy = false;
      function update() {
        create.disabled = busy || input.value.trim() === '';
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || input.value.trim() === '') return;
        busy = true;
        create.textContent = rename ? 'Guardando…' : 'Creando…';
        update();
        try {
          close(await onCreate(input.value));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          create.textContent = action;
          create.disabled = input.value.trim() === '';
        }
      }
      update();
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h(
          'p',
          { class: 'muted small' },
          rename
            ? `El código y los ${isClass ? 'alumnos' : 'miembros'} no cambian; solo el nombre que ven todos.`
            : isClass
              ? 'Recibirás un código para compartir con tus alumnos (hasta 60 por clase). Puedes crear hasta 10 clases.'
              : 'Recibirás un código para compartir con tu clase o tu grupo. Puedes crear hasta 3 grupos y estar en hasta 5.',
        ),
        h(
          'div',
          { class: 'field' },
          h('label', { for: 'group-name' }, isClass ? 'Nombre de la clase' : 'Nombre del grupo'),
          input,
          // Misma regla que db/schema.sql (group_name_is_valid) y que los apodos
          h('p', { class: 'muted small', id: 'group-name-hint' }, 'Letras, números, espacios y . _ - (hasta 40 caracteres).'),
          error,
        ),
        create,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}

// ---------- Código de maestro ----------
// onSubmit(código) debe canjearlo y devolver algo (o lanzar un error con mensaje: se muestra aquí y la ventana
// sigue abierta). Devuelve ese resultado, o undefined si cancela. El código nunca se guarda en el navegador.
export function askTeacherCode({ onSubmit }) {
  return openDialog({
    title: 'Soy maestro',
    build: (close) => {
      const input = h('input', {
        type: 'text',
        id: 'teacher-code',
        maxlength: 14,
        autocomplete: 'off',
        autocapitalize: 'characters',
        spellcheck: 'false',
        placeholder: 'ABCD-EFGH-JKLM',
        'aria-describedby': 'teacher-code-hint teacher-code-error',
        oninput: update,
      });
      const error = h('p', { class: 'form-error', id: 'teacher-code-error', role: 'alert', hidden: true });
      const send = h('button', { type: 'submit', class: 'btn btn-primary btn-block', disabled: true }, 'Activar cuenta de maestro');
      let busy = false;
      function update() {
        send.disabled = busy || input.value.trim() === '';
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || input.value.trim() === '') return;
        busy = true;
        send.textContent = 'Comprobando…';
        update();
        try {
          close(await onSubmit(input.value));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          send.textContent = 'Activar cuenta de maestro';
          send.disabled = input.value.trim() === '';
        }
      }
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'Con un código de maestro puedes crear clases y escribir su temario. Te lo da quien administra la app y sirve una sola vez.'),
        h('div', { class: 'field' }, h('label', { for: 'teacher-code' }, 'Código de maestro'), input, h('p', { class: 'muted small', id: 'teacher-code-hint' }, 'No lo compartas ni lo publiques.'), error),
        send,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}

// ---------- Temario de una clase ----------
export const SYLLABUS_MAX = 5000; // mismo tope que db/schema.sql (study_groups_syllabus_check)

// onSave(texto) guarda el temario (o lanza un error con mensaje: se muestra aquí y la ventana sigue abierta).
// Devuelve { text } con lo guardado (texto vacío = sin temario), o undefined si cancela.
export function askSyllabus({ name, text, onSave }) {
  return openDialog({
    title: `Temario de ${name}`,
    build: (close) => {
      const area = h('textarea', {
        id: 'syllabus',
        rows: 10,
        maxlength: SYLLABUS_MAX,
        spellcheck: 'true',
        'aria-describedby': 'syllabus-count syllabus-error',
        oninput: update,
      });
      area.value = text ?? '';
      const count = h('p', { class: 'muted small', id: 'syllabus-count' });
      const error = h('p', { class: 'form-error', id: 'syllabus-error', role: 'alert', hidden: true });
      const save = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Guardar temario');
      let busy = false;
      function update() {
        count.textContent = `${area.value.length} de ${SYLLABUS_MAX} caracteres`;
        save.disabled = busy;
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy) return;
        busy = true;
        save.textContent = 'Guardando…';
        update();
        try {
          await onSave(area.value);
          close({ text: area.value.trim() });
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          save.textContent = 'Guardar temario';
          save.disabled = false;
        }
      }
      update();
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'Lo ven todos los alumnos de la clase. Es una sola materia: escribe las unidades o temas, uno por línea.'),
        h('div', { class: 'field' }, h('label', { for: 'syllabus' }, 'Temario'), area, count, error),
        save,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}

// ---------- Tarea de clase (fase 11B) ----------
// Mismos topes que db/schema.sql (create_class_task: título 200, descripción 2000, 30 tareas por clase).
export const CLASS_TASK_TITLE_MAX = 200;
export const CLASS_TASK_DESCRIPTION_MAX = 2000;
export const CLASS_TASK_MAX = 30;

// onSave({ title, description, due_date }) debe publicar la tarea y devolver algo (o lanzar un error con
// mensaje: se muestra aquí y la ventana sigue abierta). Devuelve ese resultado, o undefined si cancela.
export function askClassTask({ name, onSave }) {
  return openDialog({
    title: `Nueva tarea de ${name}`,
    build: (close) => {
      const title = h('input', {
        type: 'text',
        id: 'ct-title',
        maxlength: CLASS_TASK_TITLE_MAX,
        autocomplete: 'off',
        placeholder: 'Ej. Ejercicios 1 a 10',
        'aria-describedby': 'ct-error',
        oninput: update,
      });
      const description = h('textarea', {
        id: 'ct-description',
        rows: 4,
        maxlength: CLASS_TASK_DESCRIPTION_MAX,
        spellcheck: 'true',
        'aria-describedby': 'ct-count ct-error',
        oninput: update,
      });
      const due = h('input', { type: 'date', id: 'ct-due', 'aria-describedby': 'ct-error', oninput: update });
      const count = h('p', { class: 'muted small', id: 'ct-count' });
      const error = h('p', { class: 'form-error', id: 'ct-error', role: 'alert', hidden: true });
      const save = h('button', { type: 'submit', class: 'btn btn-primary btn-block', disabled: true }, 'Publicar tarea');
      let busy = false;
      function update() {
        count.textContent = `${description.value.length} de ${CLASS_TASK_DESCRIPTION_MAX} caracteres`;
        save.disabled = busy || title.value.trim() === '';
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || title.value.trim() === '') return;
        busy = true;
        save.textContent = 'Publicando…';
        update();
        try {
          close(await onSave({ title: title.value, description: description.value.trim() || null, due_date: due.value || null }));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
        } finally {
          busy = false;
          save.textContent = 'Publicar tarea';
          save.disabled = title.value.trim() === '';
        }
      }
      update();
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'La ven todos los alumnos de la clase y cada uno decide si la agrega a sus tareas. De quienes la agreguen a sus tareas verás su estado en «Ver progreso».'),
        h('div', { class: 'field' }, h('label', { for: 'ct-title' }, 'Título'), title),
        h('div', { class: 'field' }, h('label', { for: 'ct-description' }, 'Descripción (opcional)'), description, count),
        h('div', { class: 'field' }, h('label', { for: 'ct-due' }, 'Fecha límite (opcional)'), due, error),
        save,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}
