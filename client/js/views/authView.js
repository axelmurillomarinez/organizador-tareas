import { h, toast } from '../ui.js';
import { signIn, signUp, requestPasswordReset, authErrorMessage, captchaEnabled, mountCaptcha, MIN_PASSWORD } from '../auth.js';
import { passwordField } from './passwordField.js';

// Pantalla de inicio de sesión / registro (correo y contraseña) y «¿Olvidaste tu contraseña?» (manda un enlace al correo).
// onUseLocal: entra sin cuenta (los datos se quedan en este dispositivo). Si falla, lanza un error con mensaje.
// notice: texto opcional arriba del formulario (por ejemplo, cuando llegas desde un enlace de invitación).
export function buildAuth({ onUseLocal, notice = null } = {}) {
  const el = h('div', { class: 'auth' });
  let mode = 'login'; // 'login' | 'register' | 'forgot' (pide el enlace) | 'sent' (enlace enviado)
  let carry = ''; // el correo ya escrito pasa de «Iniciar sesión» a «¿Olvidaste tu contraseña?»
  let sentTo = ''; // a qué correo se pidió el enlace
  let captcha = null; // widget de Turnstile (solo si el servidor entrega la clave de sitio)

  const brand = () =>
    h(
      'div',
      { class: 'brand' },
      h('div', { class: 'logo', 'aria-hidden': 'true' }, '✓'),
      h('h1', {}, 'Organizador de tareas'),
      h('p', { class: 'muted' }, 'Organiza tus tareas y estudia con método.'),
    );

  function draw() {
    const isLogin = mode === 'login';
    const isForgot = mode === 'forgot';
    captcha?.remove();
    captcha = null;

    if (mode === 'sent') {
      el.replaceChildren(
        brand(),
        h(
          'div',
          { class: 'card stack', role: 'status' },
          h('h2', {}, 'Revisa tu correo'),
          h('p', {}, `Si ${sentTo} tiene una cuenta, te mandamos un enlace para elegir una contraseña nueva. Vale 1 hora.`),
          h('p', { class: 'muted' }, 'Si no lo ves en unos minutos, revisa también la carpeta de spam.'),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () => {
                mode = 'login';
                draw();
              },
            },
            'Volver a iniciar sesión',
          ),
        ),
      );
      return;
    }

    const email = h('input', {
      type: 'email',
      required: true,
      autocomplete: 'email',
      placeholder: 'tucorreo@ejemplo.com',
      value: carry,
    });
    carry = '';
    const password = h('input', {
      id: 'auth-password',
      type: 'password',
      required: true,
      // El mínimo solo vale al crear la cuenta: quien se registró antes con 6 o 7 caracteres debe poder entrar
      minlength: isLogin ? null : MIN_PASSWORD,
      autocomplete: isLogin ? 'current-password' : 'new-password',
      placeholder: isLogin ? 'Tu contraseña' : `Mínimo ${MIN_PASSWORD} caracteres`,
    });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, isLogin ? 'Iniciar sesión' : isForgot ? 'Enviar enlace' : 'Crear cuenta');

    // Contenedor del widget: con el mismo alto que el widget para que la pantalla no salte al cargarlo
    const captchaBox = captchaEnabled() ? h('div', { class: 'captcha' }) : null;

    async function onSubmit(event) {
      event.preventDefault();
      const used = captcha;
      // Widget cargado y comprobando: se espera a que termine. Si no cargó (bloqueador, sin conexión) se deja
      // intentar: si Supabase exige el CAPTCHA, el error sale explicado (captcha_failed).
      if (used?.waiting) {
        toast('Espera un momento: se está comprobando que eres una persona. Si aparece una casilla, márcala.', 'info');
        return;
      }
      submit.disabled = true;
      let leaving = false; // sesión iniciada: main.js reemplaza esta pantalla
      try {
        if (isForgot) {
          await requestPasswordReset(email.value.trim(), used?.token ?? undefined);
          sentTo = email.value.trim();
          mode = 'sent';
          draw();
        } else if (isLogin) {
          await signIn(email.value.trim(), password.value, used?.token ?? undefined);
          leaving = true; // main.js detecta la nueva sesión y abre la pantalla principal
        } else {
          const { session } = await signUp(email.value.trim(), password.value, used?.token ?? undefined);
          if (session) {
            leaving = true;
          } else {
            toast('Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.', 'success');
            mode = 'login';
            draw();
          }
        }
      } catch (error) {
        toast(authErrorMessage(error), 'error');
      } finally {
        submit.disabled = false;
        // Cada token vale una sola vez: tras cada intento se pide uno nuevo (o se quita el widget si ya entró)
        if (leaving) used?.remove();
        else if (captcha === used) used?.reset();
      }
    }

    el.replaceChildren(
      brand(),
      // '' y no null: replaceChildren escribe el texto «null» si recibe null
      notice ? h('p', { class: 'card invite-notice', role: 'status' }, notice) : '',
      h(
        'form',
        { class: 'card stack', onsubmit: onSubmit },
        isForgot && h('p', { class: 'muted' }, 'Escribe el correo de tu cuenta y te mandamos un enlace para elegir una contraseña nueva.'),
        h('label', { class: 'field' }, h('span', {}, 'Correo'), email),
        // Un div con su label (y no un label que envuelva todo): el botón de mostrar no puede ir dentro de un label
        !isForgot &&
          h('div', { class: 'field' }, h('label', { for: 'auth-password' }, 'Contraseña'), passwordField(password)),
        captchaBox,
        captchaBox &&
          h('p', { class: 'muted small' }, 'Protegido con Cloudflare Turnstile: Cloudflare recibe tu dirección IP y datos de tu navegador para comprobar que eres una persona.'),
        submit,
        isLogin &&
          h(
            'p',
            { class: 'center small' },
            h(
              'button',
              {
                type: 'button',
                class: 'link',
                onclick: () => {
                  carry = email.value.trim();
                  mode = 'forgot';
                  draw();
                },
              },
              '¿Olvidaste tu contraseña?',
            ),
          ),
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
    if (captchaBox) captcha = mountCaptcha(captchaBox); // el contenedor ya está en la página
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
