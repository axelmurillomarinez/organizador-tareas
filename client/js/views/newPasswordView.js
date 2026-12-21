import { h, toast } from '../ui.js';
import { updatePassword, authErrorMessage, MIN_PASSWORD } from '../auth.js';
import { passwordField } from './passwordField.js';

// Pantalla «Contraseña nueva»: se abre al llegar desde el enlace del correo de «¿Olvidaste tu contraseña?».
// El enlace ya abrió la sesión; aquí se elige la contraseña con la que se entrará de ahora en adelante.
// onDone: la contraseña se guardó · onCancel: sale sin cambiarla (cierra la sesión que abrió el enlace).
export function buildNewPassword({ onDone, onCancel }) {
  const password = h('input', {
    id: 'new-password',
    type: 'password',
    required: true,
    minlength: MIN_PASSWORD,
    autocomplete: 'new-password',
    placeholder: `Mínimo ${MIN_PASSWORD} caracteres`,
  });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Guardar contraseña');

  async function onSubmit(event) {
    event.preventDefault();
    submit.disabled = true;
    try {
      await updatePassword(password.value);
    } catch (error) {
      toast(authErrorMessage(error), 'error');
      submit.disabled = false;
      return;
    }
    toast('Contraseña cambiada. Ya puedes usar la app con la nueva.', 'success');
    onDone();
  }

  const el = h(
    'div',
    { class: 'auth' },
    h(
      'div',
      { class: 'brand' },
      h('div', { class: 'logo', 'aria-hidden': 'true' }, '✓'),
      h('h1', {}, 'Contraseña nueva'),
      h('p', { class: 'muted' }, 'Elige la contraseña con la que vas a entrar de ahora en adelante.'),
    ),
    h(
      'form',
      { class: 'card stack', onsubmit: onSubmit },
      h('div', { class: 'field' }, h('label', { for: 'new-password' }, 'Contraseña nueva'), passwordField(password)),
      submit,
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: onCancel }, 'Cancelar y salir'),
    ),
  );
  return { el };
}
