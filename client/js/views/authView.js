import { h, toast } from '../ui.js';
import { signIn, signUp, authErrorMessage } from '../auth.js';

// Pantalla de inicio de sesión / registro (correo y contraseña).
// onUseLocal: entra sin cuenta (los datos se quedan en este dispositivo). Si falla, lanza un error con mensaje.
// notice: texto opcional arriba del formulario (por ejemplo, cuando llegas desde un enlace de invitación).
export function buildAuth({ onUseLocal, notice = null } = {}) {
  const el = h('div', { class: 'auth' });
  let mode = 'login'; // 'login' | 'register'

  function draw() {
    const isLogin = mode === 'login';

    const email = h('input', {
      type: 'email',
      required: true,
      autocomplete: 'email',
      placeholder: 'tucorreo@ejemplo.com',
    });
    const password = h('input', {
      id: 'auth-password',
      type: 'password',
      required: true,
      minlength: 6,
      autocomplete: isLogin ? 'current-password' : 'new-password',
      placeholder: 'Mínimo 6 caracteres',
    });
    // Botón para ver u ocultar lo que se escribe en la contraseña
    let shown = false;
    const toggle = h(
      'button',
      {
        type: 'button',
        class: 'password-toggle',
        'aria-label': 'Mostrar contraseña',
        // Evita que el botón le quite el foco al campo (en el celular se cerraría el teclado)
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
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, isLogin ? 'Iniciar sesión' : 'Crear cuenta');

    async function onSubmit(event) {
      event.preventDefault();
      submit.disabled = true;
      try {
        if (isLogin) {
          await signIn(email.value.trim(), password.value);
          // main.js detecta la nueva sesión y abre la pantalla principal
        } else {
          const { session } = await signUp(email.value.trim(), password.value);
          if (!session) {
            toast('Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.', 'success');
            mode = 'login';
            draw();
          }
        }
      } catch (error) {
        toast(authErrorMessage(error), 'error');
      } finally {
        submit.disabled = false;
      }
    }

    el.replaceChildren(
      h(
        'div',
        { class: 'brand' },
        h('div', { class: 'logo', 'aria-hidden': 'true' }, '✓'),
        h('h1', {}, 'Organizador de tareas'),
        h('p', { class: 'muted' }, 'Organiza tus tareas y estudia con método.'),
      ),
      notice && h('p', { class: 'card invite-notice', role: 'status' }, notice),
      h(
        'form',
        { class: 'card stack', onsubmit: onSubmit },
        h('label', { class: 'field' }, h('span', {}, 'Correo'), email),
        // Un div con su label (y no un label que envuelva todo): el botón de mostrar no puede ir dentro de un label
        h(
          'div',
          { class: 'field' },
          h('label', { for: 'auth-password' }, 'Contraseña'),
          h('div', { class: 'password-field' }, password, toggle),
        ),
        submit,
      ),
      h(
        'p',
        { class: 'center muted' },
        isLogin ? '¿Todavía no tienes cuenta? ' : '¿Ya tienes cuenta? ',
        h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              mode = isLogin ? 'register' : 'login';
              draw();
            },
          },
          isLogin ? 'Regístrate' : 'Inicia sesión',
        ),
      ),
      onUseLocal &&
        h(
          'div',
          { class: 'stack center' },
          h('p', { class: 'muted small' }, 'O úsala sin cuenta: tus tareas se guardan solo en este dispositivo y funcionan sin internet.'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: useLocal }, 'Usar sin cuenta'),
        ),
    );
  }

  async function useLocal(event) {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await onUseLocal(); // recarga la página: si todo sale bien, no vuelve aquí
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  }

  draw();
  return { el };
}
