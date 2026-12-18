import { HttpError } from '../utils/errors.js';

// Límite de peticiones por persona (por user.id), después de requireAuth. Ventana fija de un minuto
// en memoria del proceso: se borra al reiniciar y no se comparte entre varias instancias.
// shortcut: la ventana fija deja pasar hasta el doble en el cambio de minuto; si hace falta más
// precisión, pasar a ventana deslizante.
export const MAX_REQUESTS_PER_MINUTE = 120;
const WINDOW_MS = 60_000;
const MAX_TRACKED_USERS = 5000; // tope para no crecer sin límite en el plan Free de Render

const windows = new Map(); // user.id -> { count, resetAt }

export function limitPerUser(req, res, next) {
  const now = Date.now();
  const id = req.user.id;

  let entry = windows.get(id);
  if (!entry || entry.resetAt <= now) {
    if (windows.size >= MAX_TRACKED_USERS) {
      for (const [key, other] of windows) {
        if (other.resetAt <= now) windows.delete(key);
      }
      // Si sigue llena se descarta la más antigua (el Map conserva el orden de inserción).
      if (windows.size >= MAX_TRACKED_USERS) windows.delete(windows.keys().next().value);
    }
    entry = { count: 0, resetAt: now + WINDOW_MS };
    windows.set(id, entry);
  }

  entry.count += 1;
  if (entry.count > MAX_REQUESTS_PER_MINUTE) {
    res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
    throw new HttpError(429, 'Demasiadas peticiones. Espera unos segundos e inténtalo de nuevo.');
  }
  next();
}
