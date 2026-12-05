// Modo enfoque: mientras la app está abierta, recuerda cada 5 minutos la tarea que la persona
// eligió con «Enfocar». Vive fuera de las pantallas (main.js lo conecta a la sesión) y todo se
// guarda en este dispositivo (localStorage): no usa la base de datos ni la API, salvo para
// comprobar que la tarea sigue existiendo cuando toca avisar.
import { api } from './api.js';
import { h, toast } from './ui.js';
import { parseState, parseSettings, isDue, clockWentBack } from './focusState.js';

const CHECK_MS = 5000; // cada cuánto se revisa si ya toca avisar
const CLAIM_WAIT_MS = 120; // espera para saber qué pestaña se quedó con el turno de avisar
const STATE_KEY = 'organizador:focus';
const SETTINGS_KEY = 'organizador:focus-settings';
const NOTIFICATION_TAG = 'organizador-enfoque';
// El aviso del sistema puede verse en una pantalla bloqueada: no lleva el título de la tarea.
const SYSTEM_TITLE = 'Modo enfoque';
const SYSTEM_TEXT = 'Sigue con tu tarea en curso.';

// ---------- Almacenamiento del dispositivo ----------
// Si el navegador no deja usar localStorage, el enfoque sigue funcionando mientras la pestaña viva.
const memory = new Map();
let useMemory = false;

function guard(action, fallback) {
  if (!useMemory) {
    try {
      return action();
    } catch {
      useMemory = true;
    }
  }
  return fallback();
}
const store = {
  get: (key) =>
    guard(
      () => localStorage.getItem(key),
      () => memory.get(key) ?? null,
    ),
  set: (key, value) =>
    guard(
      () => localStorage.setItem(key, value),
      () => memory.set(key, value),
    ),
  remove: (key) =>
    guard(
      () => localStorage.removeItem(key),
      () => memory.delete(key),
    ),
};

// ---------- Estado ----------
const tabId = Math.random().toString(36).slice(2); // distingue esta pestaña de otras abiertas
let state = null; // { userId, taskId, title, lastAlertAt } o null si no hay enfoque
let currentUserId = null; // quién tiene la sesión abierta
let timer = null;
let card = null; // tarjeta de aviso en pantalla, o null
let listeningStorage = false;
let audio = null; // AudioContext para el sonido (se crea con el primer toque)
const listeners = new Set();

const readSettings = () => parseSettings(store.get(SETTINGS_KEY));
function saveSetting(key, value) {
  store.set(SETTINGS_KEY, JSON.stringify({ ...readSettings(), [key]: value }));
}
function writeState(next) {
  state = next;
  store.set(STATE_KEY, JSON.stringify(next));
}
const notify = () => listeners.forEach((listener) => listener());

const supportsVibration = () => typeof navigator.vibrate === 'function';
const supportsNotifications = () => 'Notification' in window;

// ---------- API para las pantallas ----------
export const isFocused = (taskId) => state?.taskId === taskId;

// Avisa cuando se activa o se apaga el enfoque. Devuelve la función para dejar de escuchar.
export function onFocusChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Se llama al abrir la app con sesión o al iniciar sesión. Si lo guardado es de otra cuenta, se borra.
export function resumeFocus(userId) {
  currentUserId = userId;
  if (!listeningStorage) {
    listeningStorage = true;
    window.addEventListener('storage', onStorage); // cambios hechos desde otra pestaña
  }
  const saved = parseState(store.get(STATE_KEY));
  if (saved && saved.userId === userId) {
    state = saved;
    ensureTimer();
  } else {
    if (saved) store.remove(STATE_KEY);
    state = null;
  }
  notify();
}

// Se llama al cerrar la sesión: el enfoque se apaga y no queda nada de la cuenta en el dispositivo.
export function clearFocus() {
  currentUserId = null;
  stopFocus();
}

// Debe llamarse desde un toque: el navegador solo deja pedir permisos y activar el sonido así.
export function startFocus(task) {
  if (!currentUserId) return;
  const changed = state && state.taskId !== task.id;
  writeState({ userId: currentUserId, taskId: task.id, title: task.title, lastAlertAt: Date.now() });
  hideCard();
  ensureTimer();
  unlockAudio();
  notify();
  toast(
    changed
      ? 'El enfoque pasó a esta tarea. Te la recordaré cada 5 minutos.'
      : 'Modo enfoque activado: te recordaré esta tarea cada 5 minutos.',
    'success',
  );
  if (readSettings().system && supportsNotifications() && Notification.permission === 'default') {
    askPermission().then((result) => {
      if (result === 'denied') {
        toast('El navegador no permitió los avisos del sistema. El enfoque sigue con la tarjeta.');
      }
    });
  }
}

export function stopFocus() {
  const wasOn = Boolean(state);
  state = null;
  store.remove(STATE_KEY);
  stopTimer();
  hideCard();
  if (wasOn) notify();
}

// Para cuando una tarea se completa o se elimina
export function stopFocusIf(taskId) {
  if (state?.taskId === taskId) stopFocus();
}

// ---------- Reloj ----------
function ensureTimer() {
  if (!state || timer) return;
  timer = setInterval(check, CHECK_MS);
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  document.addEventListener('keydown', unlockAudio, { once: true, capture: true });
}

function stopTimer() {
  clearInterval(timer);
  timer = null;
  document.removeEventListener('visibilitychange', onVisible);
}

// Al volver a la app (por ejemplo tras apagar y encender la pantalla) se revisa de inmediato.
// Salga lo que salga, es un solo aviso, no uno por cada intervalo perdido.
function onVisible() {
  if (document.visibilityState === 'visible') check();
}

// Otra pestaña activó, cambió o apagó el enfoque
function onStorage(event) {
  if (event.key !== STATE_KEY) return;
  const saved = parseState(event.newValue);
  if (!saved || saved.userId !== currentUserId) {
    state = null;
    stopTimer();
    hideCard();
  } else {
    if (saved.taskId !== state?.taskId) hideCard();
    state = saved;
    ensureTimer();
  }
  notify();
}

async function check() {
  if (!state) return;
  const saved = parseState(store.get(STATE_KEY));
  if (!saved || saved.userId !== currentUserId) {
    stopFocus();
    return;
  }
  state = saved;

  const now = Date.now();
  if (clockWentBack(state, now)) {
    writeState({ ...state, lastAlertAt: now });
    return;
  }
  if (!isDue(state, now)) return;

  // Con dos pestañas abiertas pueden llegar aquí casi a la vez. Cada una anota su turno, espera
  // un instante y se queda con él solo la que escribió al último; la otra no avisa.
  writeState({ ...state, lastAlertAt: now, claim: tabId });
  await new Promise((resolve) => setTimeout(resolve, CLAIM_WAIT_MS));
  const claimed = parseState(store.get(STATE_KEY));
  if (!claimed || claimed.claim !== tabId) return;
  state = claimed;

  await remind();
}

async function remind() {
  const taskId = state.taskId;
  // La tarea pudo completarse o eliminarse desde otro lado; de paso se refresca su título.
  try {
    const task = await api.get(`/tasks/${taskId}`);
    if (state?.taskId !== taskId) return; // cambió o se apagó mientras se esperaba
    if (task.status === 'completed') {
      stopFocus();
      return;
    }
    if (task.title !== state.title) writeState({ ...state, title: task.title });
  } catch (error) {
    if (error.status === 404) {
      stopFocusIf(taskId);
      return;
    }
    // Sin conexión o con el servidor caído se avisa igual, con el título que ya se tenía
  }
  if (state?.taskId !== taskId) return;

  const settings = readSettings();
  const visible = document.visibilityState === 'visible';
  showCard();
  if (settings.vibrate && visible && supportsVibration()) navigator.vibrate([200, 100, 200]);
  // Con la app en segundo plano el aviso del sistema lleva su propio sonido
  const notified = settings.system && !visible ? await showSystemNotification(settings.sound) : false;
  if (settings.sound && !notified) playChime();
}

// ---------- Sonido ----------
function unlockAudio() {
  if (audio) {
    audio.resume?.();
    return;
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    audio = new AudioContextClass();
    audio.resume?.();
  } catch {
    audio = null;
  }
}

// Dos notas suaves y cortas
function playChime() {
  if (!audio) return;
  try {
    audio.resume?.();
    const start = audio.currentTime;
    [
      [660, 0],
      [880, 0.18],
    ].forEach(([frequency, delay]) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + delay);
      gain.gain.exponentialRampToValueAtTime(0.08, start + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.3);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(start + delay);
      oscillator.stop(start + delay + 0.32);
    });
  } catch {
    // sin sonido: el aviso en pantalla sigue ahí
  }
}

// ---------- Aviso del sistema ----------
// Resuelve con 'granted', 'denied' o 'default' (si se cerró la pregunta sin elegir)
function askPermission() {
  return new Promise((resolve) => {
    try {
      const result = Notification.requestPermission(resolve); // Safari antiguo usa callback
      if (result?.then) result.then(resolve, () => resolve('default'));
    } catch {
      resolve('default');
    }
  });
}

// Devuelve true si el aviso salió. En Android solo se puede mostrar desde el service worker.
async function showSystemNotification(withSound) {
  if (!supportsNotifications() || Notification.permission !== 'granted') return false;
  const options = {
    body: SYSTEM_TEXT,
    tag: NOTIFICATION_TAG,
    renotify: true,
    icon: '/icons/icon-192.png',
    silent: !withSound,
  };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.showNotification) await registration.showNotification(SYSTEM_TITLE, options);
    else new Notification(SYSTEM_TITLE, options);
    return true;
  } catch {
    return false;
  }
}

// ---------- Tarjeta de aviso ----------
function hideCard() {
  card?.remove();
  card = null;
  document.body.classList.remove('has-focus-card');
}

function endFocusFromCard() {
  stopFocus();
  toast('Modo enfoque terminado');
}

function optionRow(key, label, { checked, disabled = false, hint = '', onchange }) {
  return h(
    'label',
    { class: 'focus-option' },
    h('input', { type: 'checkbox', checked, disabled, 'data-option': key, onchange }),
    h('span', {}, hint ? `${label} (${hint})` : label),
  );
}

function buildOptions() {
  const settings = readSettings();
  const rows = [];

  if (supportsVibration()) {
    rows.push(
      optionRow('vibrate', 'Vibración', {
        checked: settings.vibrate,
        onchange: (event) => saveSetting('vibrate', event.currentTarget.checked),
      }),
    );
  }

  rows.push(
    optionRow('sound', 'Sonido', {
      checked: settings.sound,
      onchange: (event) => saveSetting('sound', event.currentTarget.checked),
    }),
  );

  if (supportsNotifications()) {
    const blocked = Notification.permission === 'denied';
    rows.push(
      optionRow('system', 'Aviso del sistema', {
        checked: settings.system && !blocked,
        disabled: blocked,
        hint: blocked ? 'bloqueado en el navegador' : '',
        onchange: async (event) => {
          const input = event.currentTarget;
          saveSetting('system', input.checked);
          if (input.checked && Notification.permission === 'default') {
            if ((await askPermission()) === 'denied') {
              input.checked = false;
              input.disabled = true;
              toast('El navegador no permitió los avisos del sistema.');
            }
          }
        },
      }),
    );
  }

  return h('div', { class: 'focus-options' }, ...rows);
}

// Se queda en pantalla hasta que la persona la cierre; si llega otro aviso, se reemplaza.
function showCard() {
  hideCard();
  card = h(
    'section',
    { class: 'focus-card', role: 'status', 'aria-label': 'Modo enfoque' },
    h('p', { class: 'eyebrow' }, 'Modo enfoque'),
    h('p', { class: 'focus-title' }, 'Sigue con: ', h('strong', {}, state.title)),
    buildOptions(),
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: hideCard }, 'Entendido'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: endFocusFromCard }, 'Terminar enfoque'),
    ),
  );
  document.body.append(card);
  // Se deja espacio al final de la página para que la tarjeta no tape las últimas tareas
  document.body.style.setProperty('--focus-card-space', `${card.offsetHeight + 90}px`);
  document.body.classList.add('has-focus-card');
}
