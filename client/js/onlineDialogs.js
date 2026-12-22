// Ventanas del modo online y de la privacidad: leer el aviso, activar el modo online y borrar la cuenta.
import { h } from './ui.js';
import { MIN_AGE, CONFIRM_WORD, renderNotice } from './privacyNotice.js';

let dialogCount = 0;

// Crea una ventana modal con el contenido dado. close(value) la cierra y resuelve la promesa.
// build(close) devuelve los elementos del contenido. La ventana se cierra sola si cambias de pantalla.
export function openDialog({ title, className = '', build }) {
  return new Promise((resolve) => {
    const titleId = `online-dialog-${++dialogCount}`;
    let result;
    const dialog = h('dialog', { class: `ranks-dialog ${className}`.trim(), 'aria-labelledby': titleId });
    const close = (value) => {
      result = value;
      dialog.close();
    };
    dialog.append(h('div', { class: 'stack ranks-body' }, h('h2', { id: titleId }, title), build(close)));

    const onNavigate = () => dialog.close();
    window.addEventListener('hashchange', onNavigate);
    // Un toque fuera de la ventana también la cierra
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      window.removeEventListener('hashchange', onNavigate);
      dialog.remove();
      resolve(result);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

const noticeBox = () =>
  h('div', { class: 'notice-scroll', role: 'region', 'aria-label': 'Aviso de privacidad', tabindex: 0 }, renderNotice());

// Muestra el aviso de privacidad (solo lectura).
export function openNoticeDialog() {
  return openDialog({
    title: 'Aviso de privacidad',
    className: 'notice-dialog',
    build: (close) => [
      noticeBox(),
      h('button', { type: 'button', class: 'btn btn-ghost btn-block', autofocus: true, onclick: () => close() }, 'Cerrar'),
    ],
  });
}

function checkbox(id, text, onchange) {
  const input = h('input', { type: 'checkbox', id, onchange });
  return { input, row: h('label', { class: 'check-row', for: id }, input, h('span', {}, text)) };
}

// Pide leer el aviso y declarar la edad mínima. Devuelve true si la persona acepta, o undefined si cancela.
// Sirve también para aceptar una versión nueva del aviso: pasa otro título, texto y botón.
export function askEnableOnline({
  title = 'Activar el modo online',
  intro = 'Tus amigos verán tu apodo, tu avatar y tu rango y, en el ranking mensual, cuántas tareas completas (solo el número). Puedes apagarlo o salir del ranking cuando quieras.',
  confirmLabel = 'Activar',
} = {}) {
  return openDialog({
    title,
    className: 'notice-dialog',
    build: (close) => {
      const read = checkbox('notice-read', 'Leí el aviso de privacidad', update);
      const age = checkbox('notice-age', `Declaro tener ${MIN_AGE} años o más`, update);
      const accept = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true, onclick: () => close(true) }, confirmLabel);
      function update() {
        accept.disabled = !(read.input.checked && age.input.checked);
      }
      return [
        h('p', { class: 'muted small' }, intro),
        noticeBox(),
        read.row,
        age.row,
        accept,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      ];
    },
  });
}

// Pide la contraseña y escribir BORRAR y, si la persona confirma, ejecuta onConfirm(contraseña) (que
// debe lanzar un error con mensaje si algo falla, por ejemplo una contraseña incorrecta: el mensaje se
// muestra aquí y la ventana sigue abierta para reintentar). La contraseña solo se guarda en el campo
// y se manda en esa llamada. Devuelve true si la cuenta se borró, o undefined si cancela.
export function askDeleteAccount({ onConfirm }) {
  return openDialog({
    title: 'Borrar mi cuenta y mis datos',
    build: (close) => {
      const password = h('input', {
        type: 'password',
        id: 'delete-password',
        autocomplete: 'current-password',
        'aria-describedby': 'delete-error',
        oninput: update,
      });
      let shown = false;
      const toggle = h(
        'button',
        {
          type: 'button',
          class: 'password-toggle',
          'aria-label': 'Mostrar contraseña',
          // Igual que en el inicio de sesión: no le quita el foco al campo (en el celular se cerraría el teclado)
          onmousedown: (event) => event.preventDefault(),
          onclick: () => {
            shown = !shown;
            password.type = shown ? 'text' : 'password';
            toggle.textContent = shown ? 'Ocultar' : 'Mostrar';
            toggle.setAttribute('aria-label', shown ? 'Ocultar contraseña' : 'Mostrar contraseña');
          },
        },
        'Mostrar',
      );
      const input = h('input', {
        type: 'text',
        id: 'delete-confirm',
        autocomplete: 'off',
        autocapitalize: 'characters',
        spellcheck: 'false',
        'aria-describedby': 'delete-error',
        oninput: update,
      });
      const error = h('p', { class: 'form-error', id: 'delete-error', role: 'alert', hidden: true });
      const confirmButton = h('button', { type: 'submit', class: 'btn btn-danger btn-block', disabled: true }, 'Borrar para siempre');
      let busy = false;
      const typed = () => password.value !== '' && input.value.trim().toUpperCase() === CONFIRM_WORD;
      function update() {
        confirmButton.disabled = busy || !typed();
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || !typed()) return;
        busy = true;
        confirmButton.textContent = 'Borrando…';
        update();
        try {
          await onConfirm(password.value);
          close(true);
        } catch (err) {
          error.textContent = err?.message || 'No se pudo borrar la cuenta. Inténtalo de nuevo.';
          error.hidden = false;
        } finally {
          busy = false;
          confirmButton.textContent = 'Borrar para siempre';
          confirmButton.disabled = !typed();
        }
      }
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', {}, 'Se borrarán para siempre tu cuenta y todo lo que guardaste:'),
        h(
          'ul',
          { class: 'plain-list' },
          h('li', {}, 'tus tareas, notas, tarjetas y sesiones de enfoque,'),
          h('li', {}, 'tu perfil, tu rango y tus preferencias,'),
          h('li', {}, 'tus amistades, solicitudes y bloqueos.'),
        ),
        h('p', {}, h('strong', {}, 'No se puede deshacer.')),
        h('p', { class: 'muted small' }, 'Si quieres conservar algo, cierra esta ventana y toca «Descargar mis datos» en esta misma pantalla antes de borrar.'),
        h('div', { class: 'field' }, h('label', { for: 'delete-password' }, 'Tu contraseña'), h('div', { class: 'password-field' }, password, toggle)),
        h(
          'div',
          { class: 'field' },
          h('label', { for: 'delete-confirm' }, `Para confirmar, escribe ${CONFIRM_WORD}`),
          input,
          error,
        ),
        confirmButton,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}
