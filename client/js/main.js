import { h, toast } from './ui.js';
import { userMessage } from './errors.js';
import { initAuth, getSession, onAuthChange, signOut, isRecovering, finishRecovery, takeLinkError } from './auth.js';
import { buildAuth } from './views/authView.js';
import { buildNewPassword } from './views/newPasswordView.js';
import { buildHome } from './views/homeView.js';
import { buildToday } from './views/todayView.js';
import { buildWeek } from './views/weekView.js';
import { buildTask } from './views/taskView.js';
import { buildProfile } from './views/profileView.js';
import { buildFriends } from './views/friendsView.js';
import { buildDevice } from './views/deviceView.js';
import { buildSubjects, buildSubject } from './views/subjectsView.js';
import { buildJoin, buildJoinLocal } from './views/joinView.js';
import { TOKEN_PATTERN, savePendingInvite, clearPendingInvite, takePendingInvite } from './invite.js';
import { resumeFocus, clearFocus } from './focus.js';
import { LOCAL_MODE, LOCAL_USER_ID, enterLocalMode } from './local/mode.js';
import { applyAccessibility } from './accessibility.js';
import { stopSpeaking } from './speech.js';

applyAccessibility(); // tamaño de texto, contraste y tema de este dispositivo, antes de dibujar nada

const app = document.getElementById('app');

let loggedIn = false;
let booted = false;
let routeRun = 0; // identifica la navegación más reciente
let cleanup = null; // limpieza de la vista actual (temporizadores, etc.)
let linkNotice = null; // aviso en el acceso si el enlace del correo venció o ya se usó
const INVITE_NOTICE = 'Te invitaron a ser amigo en Organizador de tareas. Inicia sesión o crea una cuenta y podrás aceptar la invitación.';

// Entrar sin cuenta desde la pantalla de error (por ejemplo, si no hay internet al abrir la app)
async function useLocal(event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await enterLocalMode(); // recarga la página
  } catch (error) {
    toast(userMessage(error), 'error');
    button.disabled = false;
  }
}

function showError(error) {
  // Si la app no pudo ni arrancar (sin internet, por ejemplo), se puede entrar sin cuenta
  const offerLocal = !booted && !LOCAL_MODE;
  app.replaceChildren(
    h(
      'div',
      { class: 'stack center' },
      h('h1', {}, 'Algo salió mal'),
      h('p', { class: 'muted' }, userMessage(error)),
      h(
        'div',
        { class: 'row row-center' },
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => (booted ? route() : boot()) }, 'Reintentar'),
        h('a', { class: 'btn btn-ghost', href: '#/' }, 'Ir al inicio'),
        // Sin cuenta, si los datos del dispositivo no se pueden leer, ahí se pueden descargar o borrar
        LOCAL_MODE && h('a', { class: 'btn btn-ghost', href: '#/device' }, 'Datos del dispositivo'),
      ),
      offerLocal &&
        h(
          'div',
          { class: 'stack' },
          h(
            'p',
            { class: 'muted small' },
            'También puedes usar la app sin cuenta: verás solo lo que tengas guardado en este dispositivo, no las tareas de tu cuenta.',
          ),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: useLocal }, 'Usar sin cuenta'),
        ),
    ),
  );
}

async function route() {
  const run = ++routeRun;
  stopSpeaking(); // la lectura en voz alta no sigue en la pantalla siguiente
  cleanup?.();
  cleanup = null;
  if (!app.firstChild) app.replaceChildren(h('p', { class: 'muted center' }, 'Cargando…'));

  try {
    let view;
    // Enlace o QR de invitación: #/join/<enlace de 32 letras y números>
    const join = location.hash.match(/^#\/join\/([0-9a-fA-F]{32})$/);
    const invite = join && TOKEN_PATTERN.test(join[1]) ? join[1].toLowerCase() : null;
    if (loggedIn && isRecovering()) {
      // Llegó por el enlace del correo de «¿Olvidaste tu contraseña?»: antes de usar la app elige una contraseña nueva
      view = buildNewPassword({
        onDone: () => {
          finishRecovery();
          route();
        },
        onCancel: async () => {
          finishRecovery();
          await signOut(); // cierra la sesión que abrió el enlace; onAuthChange abre el acceso
        },
      });
    } else if (!loggedIn) {
      // Sin sesión se guarda la invitación para retomarla al entrar o al crear la cuenta
      if (invite) savePendingInvite(invite);
      view = buildAuth({ onUseLocal: enterLocalMode, notice: invite ? INVITE_NOTICE : linkNotice });
    } else if (invite) {
      clearPendingInvite(); // ya se está viendo: no se vuelve a abrir sola
      view = LOCAL_MODE ? buildJoinLocal(invite) : await buildJoin(invite);
    } else {
      // Recién iniciada la sesión, si había una invitación guardada se abre ahora (una sola vez)
      const pending = LOCAL_MODE ? null : takePendingInvite();
      if (pending) {
        location.replace(`#/join/${pending}`); // dispara route() de nuevo
        return;
      }
      const match = location.hash.match(/^#\/task\/([\w-]+)$/);
      if (match) view = await buildTask(match[1]);
      else if (location.hash === '#/tasks') view = await buildHome();
      else if (location.hash === '#/week') view = await buildWeek();
      else if (location.hash === '#/profile') view = await buildProfile();
      else if (!LOCAL_MODE && location.hash === '#/friends') view = await buildFriends('friends');
      else if (!LOCAL_MODE && location.hash === '#/friends/groups') view = await buildFriends('groups');
      else if (!LOCAL_MODE && location.hash === '#/friends/ranking') view = await buildFriends('ranking');
      else if (!LOCAL_MODE && location.hash === '#/subjects') view = await buildSubjects();
      else if (!LOCAL_MODE && /^#\/subjects\/[0-9a-fA-F-]{36}$/.test(location.hash)) view = await buildSubject(location.hash.slice(11).toLowerCase());
      else if (location.hash === '#/device' && LOCAL_MODE) view = await buildDevice();
      else view = await buildToday();
    }
    // Si mientras cargaba el usuario navegó a otra pantalla, se descarta esta
    if (run !== routeRun) {
      view.cleanup?.();
      return;
    }
    cleanup = view.cleanup ?? null;
    app.replaceChildren(view.el);
    window.scrollTo(0, 0);
  } catch (error) {
    if (run === routeRun) showError(error);
  }
}

// Sin cuenta: no hay sesión ni servidor. Todo vive en este dispositivo y la app abre sin internet.
function bootLocal() {
  loggedIn = true;
  resumeFocus(LOCAL_USER_ID);
  window.addEventListener('hashchange', route);
  booted = true;
  route();
}

async function boot() {
  if (LOCAL_MODE) {
    bootLocal();
    return;
  }
  try {
    await initAuth();
    const session = await getSession();
    loggedIn = Boolean(session);
    if (session) resumeFocus(session.user.id);
    else finishRecovery(); // el enlace del correo no abrió sesión (venció o ya se usó): no hay contraseña que cambiar
    linkNotice = takeLinkError();
    // La librería ya leyó el enlace: fuera de la dirección, para que el token no quede en el historial
    if (/access_token|error_code/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  } catch (error) {
    showError(error);
    return;
  }

  onAuthChange((session, event) => {
    const now = Boolean(session);
    // Con el enlace del correo puede llegar «contraseña nueva» con la sesión ya abierta: se vuelve a dibujar
    if (now === loggedIn && event === 'PASSWORD_RECOVERY') return void setTimeout(route, 0);
    if (now === loggedIn) return;
    loggedIn = now;
    if (now) linkNotice = null;
    // El modo enfoque es de cada cuenta: se apaga al salir y se retoma al entrar
    if (now) resumeFocus(session.user.id);
    else clearFocus();
    if (!now) history.replaceState(null, '', location.pathname); // al salir, vuelve al inicio
    setTimeout(route, 0); // fuera del callback de Supabase, para no bloquear su sesión
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('auth:expired', () => signOut());

  booted = true;
  route();
}

boot();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
