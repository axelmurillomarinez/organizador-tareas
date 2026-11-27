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
}

// 'YYYY-MM-DD' → Date en hora local (evita el desfase de zona horaria de new Date('YYYY-MM-DD'))
function parseDate(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDate(iso) {
  return parseDate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function isOverdue(iso) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return parseDate(iso) < today;
}
