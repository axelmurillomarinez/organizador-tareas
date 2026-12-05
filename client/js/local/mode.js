// Modo «sin cuenta»: la app funciona sin Supabase ni servidor y los datos viven en este dispositivo.
// Cambiar de modo siempre recarga la página, para que ningún estado del otro modo se quede a medias.
import { FriendlyError } from '../errors.js';

const MODE_KEY = 'organizador:mode';
const NOTICE_KEY = 'organizador:local-notice';

// Valor de modo enfoque (focus.js) para quien usa la app sin cuenta
export const LOCAL_USER_ID = 'local';

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Se lee una sola vez al cargar la página: si otra pestaña cambia de modo, esta no cambia sola.
export const LOCAL_MODE = read(MODE_KEY) === 'local';

function reload() {
  history.replaceState(null, '', location.pathname);
  location.reload();
}

// Pide al navegador que no borre estos datos por falta de espacio. Puede no concederlo: es solo un intento.
async function requestPersistence() {
  try {
    if (navigator.storage?.persist) {
      await Promise.race([navigator.storage.persist(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    }
  } catch {
    // no pasa nada: la persona puede hacer copias de seguridad
  }
}

// ¿El navegador marcó los datos como protegidos? true / false, o null si no se puede saber.
export async function isStoragePersisted() {
  try {
    return navigator.storage?.persisted ? await navigator.storage.persisted() : null;
  } catch {
    return null;
  }
}

// Debe llamarse desde un toque (el navegador solo deja pedir la protección de datos así).
export async function enterLocalMode() {
  try {
    localStorage.setItem(MODE_KEY, 'local');
  } catch {
    throw new FriendlyError(
      'Este navegador no deja guardar datos en el dispositivo (¿navegación privada o almacenamiento bloqueado?), así que no se puede usar sin cuenta.',
    );
  }
  await requestPersistence();
  reload();
}

// Sale al inicio de sesión. Los datos del dispositivo se conservan.
export function leaveLocalMode() {
  try {
    localStorage.removeItem(MODE_KEY);
  } catch {
    // si no se pudo quitar, al recargar seguirá en modo sin cuenta
  }
  reload();
}

// Aviso de la primera vez (se muestra en la pantalla de inicio hasta que la persona lo cierra)
export const isNoticeSeen = () => read(NOTICE_KEY) === 'seen';
export function markNoticeSeen() {
  try {
    localStorage.setItem(NOTICE_KEY, 'seen');
  } catch {
    // si no se puede guardar, el aviso volverá a salir: no es grave
  }
}
