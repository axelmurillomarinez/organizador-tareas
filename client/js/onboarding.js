import { api } from './api.js';
import { h, toast } from './ui.js';
import { userMessage } from './errors.js';
import { openDialog } from './onlineDialogs.js';
import { isoOf } from './weekStats.js';

// Primer uso (fase 13): 3 pantallas cortas y, al final, una tarea de ejemplo opcional (una tarea normal: se borra como
// cualquier otra). Sale una sola vez por dispositivo y solo si la persona no tiene tareas; se puede abrir otra vez
// desde «Configuración → Guía de inicio».
const KEY = 'organizador:onboarding';

// Si el navegador no deja guardar, se da por vista: mejor no repetirla en cada visita
export function isOnboardingSeen() {
  try {
    return localStorage.getItem(KEY) === 'seen';
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(KEY, 'seen');
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

const SCREENS = [
  ['Anota lo que tienes que estudiar', 'En «Hoy» escribes una tarea en una línea. Si pones «mañana», «el viernes» o «15 de enero», la app entiende la fecha límite.'],
  ['Empieza por aquí', 'La app te sugiere una sola tarea para empezar (la más urgente). Toca «Empezar» y usa el modo enfoque para estudiar sin distracciones.'],
  ['Una semana a la vez', 'Tu meta es estudiar 4 días a la semana, no todos. Si un día no puedes, no se rompe nada: lo ves en «Mi semana».'],
];

// Devuelve 'created' si la persona creó la tarea de ejemplo (para que la pantalla se vuelva a leer), si no undefined
export async function openOnboarding() {
  const result = await openDialog({
    title: 'Así funciona',
    build: (close) => {
      let step = 0;
      const body = h('div', { class: 'stack' });

      async function createExample() {
        try {
          await api.post('/tasks', { title: 'Tarea de ejemplo: repasar 10 minutos', due_date: isoOf(new Date()), technique_id: null });
          close('created');
        } catch (error) {
          toast(userMessage(error), 'error');
        }
      }

      function render() {
        const [title, text] = SCREENS[step];
        const last = step === SCREENS.length - 1;
        body.replaceChildren(
          h('p', { class: 'muted small' }, `${step + 1} de ${SCREENS.length}`),
          h('h3', {}, title),
          h('p', {}, text),
          h(
            'div',
            { class: 'row' },
            step > 0 && h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (step--, render()) }, 'Atrás'),
            last
              ? h('button', { type: 'button', class: 'btn btn-primary', onclick: createExample }, 'Probar con una tarea de ejemplo')
              : h('button', { type: 'button', class: 'btn btn-primary', onclick: () => (step++, render()) }, 'Siguiente'),
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close() }, last ? 'Empezar sin ejemplo' : 'Saltar'),
          ),
        );
        body.querySelector('h3')?.setAttribute('tabindex', '-1');
        body.querySelector('h3')?.focus();
      }
      render();
      return body;
    },
  });
  markSeen();
  return result;
}
