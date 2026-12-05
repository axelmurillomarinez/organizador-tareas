// Enlaces de invitación: armar la dirección, copiar texto y recordar una invitación mientras la
// persona crea su cuenta o inicia sesión.

const PENDING_KEY = 'organizador:pending-invite';
const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // lo que dura un enlace

export const TOKEN_PATTERN = /^[0-9a-f]{32}$/i;

// La invitación va en la parte de la dirección después de «#»: el navegador no la manda al servidor,
// así que no queda en sus registros.
export const inviteUrl = (token) => `${location.origin}${location.pathname}#/join/${token}`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// Guarda la invitación en este dispositivo para retomarla después de iniciar sesión (o de confirmar
// el correo, que puede abrir la app en otra pestaña).
export function savePendingInvite(token) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ token, at: Date.now() }));
  } catch {
    // sin almacenamiento: solo se pierde la comodidad de retomarla
  }
}

export function clearPendingInvite() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // nada que borrar
  }
}

// Devuelve la invitación guardada (si sigue vigente) y la borra: solo se retoma una vez.
export function takePendingInvite() {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');
    clearPendingInvite();
    if (saved && TOKEN_PATTERN.test(saved.token) && Date.now() - saved.at < PENDING_MAX_AGE_MS) return saved.token;
  } catch {
    clearPendingInvite();
  }
  return null;
}
