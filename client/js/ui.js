// Utilidades de interfaz: crear elementos, avisos (toast), celebración y formato de fechas.
import { launchConfetti } from './confetti.js';

// h('div', { class: 'card', onclick: fn }, 'texto', otroElemento)
// El texto se inserta como texto (no como HTML), así que no hay riesgo de inyección.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child);
  }
  return el;
}

export const STATUS_LABELS = {
  pending: 'Pendiente',
  in_progress: 'En progreso',
  completed: 'Completada',
};

// Dificultad de las tareas: niveles del 1 al 5 (se guardan como número). Una tarea sin nivel tiene
// difficulty null. Los nombres son solo para mostrar en pantalla.
export const DIFFICULTY_LEVELS = [1, 2, 3, 4, 5];
const DIFFICULTY_NAMES = {
  1: 'Muy fácil',
  2: 'Fácil',
  3: 'Media',
  4: 'Difícil',
  5: 'Muy difícil',
};
export const difficultyLabel = (level) => (level == null ? 'Sin dificultad' : DIFFICULTY_NAMES[level]);

const TOAST_MS = 3000;

// Aviso breve en #toast. kind: 'info' | 'success' | 'error'. Sin sonido.
let toastTimer;
export function toast(message, kind = 'info') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = 'toast';
  }, TOAST_MS);
}

// Celebra que una tarea se completó: aviso y confeti. Si con esta tarea sube de rango,
// el mismo aviso lo dice. rankBefore = rank_min_tasks del progreso de ANTES de completarla;
// progress = el progreso que devuelve POST /api/tasks/:id/complete.
export function celebrateCompletion(rankBefore, progress) {
  const rankedUp = progress.rank_min_tasks > rankBefore;
  toast(
    rankedUp ? `Tarea completada · ¡Subiste de rango! Ahora eres ${progress.rank_name}` : 'Tarea completada',
    'success',
  );
  launchConfetti();
  globalThis.navigator?.vibrate?.(30); // vibración corta (Android); donde no existe, no pasa nada
}

// ---------- Fechas y horas ----------
// La fecha límite se guarda como día ('YYYY-MM-DD') y el horario como instantes exactos (ISO).
// Todo se muestra y se captura en la zona horaria del dispositivo de cada usuario.

const pad = (n) => String(n).padStart(2, '0');
const DAY_FORMAT = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME_FORMAT = { hour: 'numeric', minute: '2-digit' };

// 'YYYY-MM-DD' → Date en hora local (evita el desfase de zona horaria de new Date('YYYY-MM-DD'))
function parseDate(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDate(iso) {
  return parseDate(iso).toLocaleDateString('es-MX', DAY_FORMAT);
}

const formatDay = (date) => date.toLocaleDateString('es-MX', DAY_FORMAT);
const formatTime = (date) => date.toLocaleTimeString('es-MX', TIME_FORMAT);

// Instante ISO (lo que guarda el servidor) → valor de un campo del formulario, en hora local
const dateValue = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const timeValue = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

// Valores de los campos (hora local) → instante ISO en UTC, como lo pide el servidor
function localToIso(date, time) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

// Lo que muestran los campos de fecha límite y horario para una tarea del servidor.
// Con horario, la fecha sale del instante de "Hasta" en la zona del dispositivo.
export function scheduleFormValues(task) {
  if (!task.end_at) return { date: task.due_date ?? '', from: '', to: '' };
  const end = new Date(task.end_at);
  const start = task.start_at ? new Date(task.start_at) : null;
  return {
    date: dateValue(end),
    from: start ? `${dateValue(start)}T${timeValue(start)}` : '',
    to: `${dateValue(end)}T${timeValue(end)}`,
  };
}

// Convierte lo escrito en el formulario a { due_date, start_at, end_at } para el servidor,
// o devuelve { error } si el horario no tiene sentido. from y to son 'AAAA-MM-DDTHH:MM'.
// Con «Hasta», la fecha límite es el día de «Hasta» (así nunca se contradicen).
export function buildSchedule(date, from, to) {
  const none = { due_date: null, start_at: null, end_at: null };
  if (!date) return { value: none };
  if (!to) {
    if (from) return { error: 'Pon también «Hasta» para guardar el horario' };
    return { value: { ...none, due_date: date } };
  }
  const [endDate, endTime] = to.split('T');
  const end = localToIso(endDate, endTime);
  if (!from) return { value: { due_date: endDate, start_at: null, end_at: end } };
  const [fromDate, fromTime] = from.split('T');
  const start = localToIso(fromDate, fromTime);
  if (new Date(start) >= new Date(end)) return { error: '«Desde» debe ser antes de «Hasta»' };
  return { value: { due_date: endDate, start_at: start, end_at: end } };
}

// Campos «Desde» y «Hasta» del horario, los dos con día y hora. Solo se ven mientras haya una
// fecha límite elegida en dateInput. El día de «Hasta» es la fecha límite: elegir uno mueve al otro.
// onChange se llama cuando el usuario cambia cualquiera de los tres (ya con todo sincronizado).
export function scheduleFields(dateInput, onChange = () => {}) {
  const from = h('input', { type: 'datetime-local', onchange: onChange });
  const to = h('input', { type: 'datetime-local' });
  const el = h(
    'div',
    { class: 'grid-2' },
    h('label', { class: 'field' }, h('span', {}, 'Desde (opcional)'), from),
    h('label', { class: 'field' }, h('span', {}, 'Hasta (opcional)'), to),
  );

  // Sin fecha límite no hay horario: se ocultan y se vacían
  function sync() {
    el.hidden = !dateInput.value;
    if (!dateInput.value) {
      from.value = '';
      to.value = '';
    }
  }
  // Un solo oyente por campo, en este orden: primero se sincroniza y después se avisa (así quien
  // guarda ve siempre fecha y «Hasta» de acuerdo)
  dateInput.addEventListener('input', sync);
  dateInput.addEventListener('change', () => {
    if (dateInput.value && to.value) to.value = `${dateInput.value}${to.value.slice(10)}`; // misma hora, día nuevo
    sync();
    onChange();
  });
  to.addEventListener('change', () => {
    if (to.value) dateInput.value = to.value.slice(0, 10);
    onChange();
  });
  sync();

  return { el, from, to, sync };
}

// Cómo se ve la fecha límite de una tarea: solo el día, el día con su hora límite,
// o el horario completo (el mismo día o de un día a otro).
export function formatDeadline(task) {
  if (!task.due_date) return '';
  if (!task.end_at) return formatDate(task.due_date);
  const end = new Date(task.end_at);
  if (!task.start_at) return `${formatDay(end)}, ${formatTime(end)}`;
  const start = new Date(task.start_at);
  if (formatDay(start) === formatDay(end)) {
    return `${formatDay(end)}, ${formatTime(start)} – ${formatTime(end)}`;
  }
  return `${formatDay(start)}, ${formatTime(start)} – ${formatDay(end)}, ${formatTime(end)}`;
}

// Con hora límite ("Hasta"), la tarea vence en cuanto pasa esa hora; sin ella, al terminar el día.
export function isOverdue(task, now = new Date()) {
  if (task.end_at) return new Date(task.end_at) < now;
  if (!task.due_date) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return parseDate(task.due_date) < today;
}

// Fecha de hoy (AAAA-MM-DD) en la zona horaria del dispositivo, para el nombre de los archivos que se descargan
export const todayStamp = () => dateValue(new Date());

// Descarga un texto como archivo (copia del modo sin cuenta, «Descargar mis datos» y el calendario .ics)
export function downloadFile(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const downloadJson = (text, filename) => downloadFile(text, filename, 'application/json');
