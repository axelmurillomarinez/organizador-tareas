// Reglas puras del modo enfoque (sin pantalla ni almacenamiento), para poder probarlas solas.
// Lo que se guarda en el dispositivo se vuelve a validar al leerlo: puede venir de otra versión
// de la app o haber sido modificado.

export const FOCUS_INTERVAL_MS = 5 * 60 * 1000; // cada cuánto se recuerda la tarea
const MAX_TITLE_LENGTH = 200; // igual que el título de una tarea

// Estado del enfoque: { userId, taskId, title, lastAlertAt, claim? }
// lastAlertAt es el momento (ms) del último aviso, o del inicio del enfoque.
export function parseState(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const { userId, taskId, title, lastAlertAt, claim } = data;
  if (typeof userId !== 'string' || !userId) return null;
  if (typeof taskId !== 'string' || !taskId) return null;
  if (typeof title !== 'string') return null;
  if (typeof lastAlertAt !== 'number' || !Number.isFinite(lastAlertAt)) return null;
  const state = { userId, taskId, title: title.slice(0, MAX_TITLE_LENGTH), lastAlertAt };
  if (typeof claim === 'string') state.claim = claim;
  return state;
}

// Señales extra. Todas empiezan encendidas; cada persona las apaga en la tarjeta.
export const DEFAULT_SETTINGS = { vibrate: true, sound: true, system: true };

export function parseSettings(raw) {
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    // se usan los valores por defecto
  }
  const settings = { ...DEFAULT_SETTINGS };
  if (data && typeof data === 'object') {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof data[key] === 'boolean') settings[key] = data[key];
    }
  }
  return settings;
}

// ¿Ya toca avisar? Si el reloj del dispositivo se atrasó (lastAlertAt quedó en el futuro)
// no se avisa: quien llama reinicia la cuenta con la hora actual.
export function isDue(state, now) {
  return state.lastAlertAt <= now && now - state.lastAlertAt >= FOCUS_INTERVAL_MS;
}

export const clockWentBack = (state, now) => state.lastAlertAt > now;
