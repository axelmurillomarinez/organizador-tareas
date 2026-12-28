// «Para concentrarme mejor» (fase 12): ayudas opcionales para cuando cuesta enfocarse o empezar. Sirven para cualquier
// persona y con cualquier técnica. No se pregunta ni se guarda nada sobre la persona (ni si tiene TDA ni ningún dato de
// salud): solo el texto de los pasos y dos interruptores que viven en este dispositivo (localStorage).
//   · Pasos pequeños: de 3 a 7 pasos con casilla (GET/PUT /api/tasks/:id/steps). Si hay pasos, el verificador pide que
//     estén todos hechos.
//   · Modo «solo esto»: oculta los datos de la tarea para ver solo la herramienta.
//   · Recompensa por bloque: al terminar un bloque de enfoque sale confeti y un mensaje.
import { api } from './api.js';
import { h, toast } from './ui.js';
import { launchConfetti } from './confetti.js';
import { openGuidePanel } from './guidePanel.js';

export const MIN_STEPS = 3;
export const MAX_STEPS = 7;
export const STEP_MAX = 200;

const SOLO_KEY = 'organizador-solo';
const REWARD_KEY = 'organizador-reward';

// Si el navegador no deja usar localStorage, las opciones valen solo mientras la pestaña esté abierta.
const memory = {};
function readFlag(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return memory[key] === true;
  }
}
function writeFlag(key, on) {
  memory[key] = on;
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* sin almacenamiento: queda en memoria */
  }
}

export const rewardEnabled = () => readFlag(REWARD_KEY);

const REWARDS = ['¡Bloque terminado! Te lo ganaste.', '¡Eso es! Otro bloque hecho.', '¡Bien hecho! Avanzas paso a paso.', '¡Qué bien te concentraste!'];
export function rewardForBlock(count) {
  launchConfetti();
  toast(`${REWARDS[count % REWARDS.length]} Toca descansar.`, 'success');
}

// id: id de la tarea. opts.onSolo(on): avisa si el modo «solo esto» está activo.
// Devuelve { el, start, destroy }: start() carga los pasos y avisa el modo inicial.
export function buildFocusAids(id, { onSolo }) {
  let steps = []; // [{ text, done }] como los guarda el servidor
  let editing = false;
  let alive = true;

  const soloInput = h('input', { type: 'checkbox', id: 'aid-solo', onchange: () => setSolo(soloInput.checked) });
  const rewardInput = h('input', {
    type: 'checkbox',
    id: 'aid-reward',
    onchange: () => writeFlag(REWARD_KEY, rewardInput.checked),
  });
  const stepsEl = h('div', { class: 'stack' });
  const status = h('p', { class: 'muted small', role: 'status', 'aria-live': 'polite' });

  function setSolo(on) {
    writeFlag(SOLO_KEY, on);
    onSolo(on);
  }

  const list = () => steps.map(({ text, done }) => ({ text, done }));

  async function save(next, okMessage) {
    status.textContent = 'Guardando…';
    try {
      steps = (await api.put(`/tasks/${id}/steps`, { steps: next })).map(({ text, done }) => ({ text, done }));
      editing = false;
      status.textContent = okMessage ?? '';
      return true;
    } catch (error) {
      status.textContent = '';
      toast(error.message, 'error');
      return false;
    } finally {
      if (alive) draw();
    }
  }

  function drawEditor() {
    const area = h('textarea', {
      rows: 6,
      maxlength: MAX_STEPS * (STEP_MAX + 1),
      'aria-label': 'Pasos pequeños, uno por renglón',
      placeholder: 'Un paso por renglón. Ejemplo:\nLeer el tema 3\nHacer 5 tarjetas\nResolver 3 ejercicios',
    }, steps.map((s) => s.text).join('\n'));
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const saveButton = h('button', { type: 'button', class: 'btn btn-primary' }, 'Guardar pasos');
    saveButton.onclick = async () => {
      const lines = area.value.split('\n').map((line) => line.trim()).filter(Boolean);
      if (lines.length < MIN_STEPS || lines.length > MAX_STEPS) {
        error.textContent = `Escribe de ${MIN_STEPS} a ${MAX_STEPS} pasos, uno por renglón (llevas ${lines.length}).`;
        error.hidden = false;
        return;
      }
      if (lines.some((line) => line.length > STEP_MAX)) {
        error.textContent = `Cada paso puede tener hasta ${STEP_MAX} caracteres.`;
        error.hidden = false;
        return;
      }
      saveButton.disabled = true;
      // Un paso que no cambió de lugar ni de texto conserva su casilla
      await save(lines.map((text, i) => ({ text, done: steps[i]?.text === text && steps[i].done })));
      saveButton.disabled = false;
    };
    stepsEl.replaceChildren(
      h('label', { class: 'field' }, h('span', {}, `Pasos pequeños (${MIN_STEPS} a ${MAX_STEPS}, uno por renglón)`), area),
      error,
      h(
        'div',
        { class: 'row' },
        saveButton,
        steps.length > 0 && h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => ((editing = false), draw()) }, 'Cancelar'),
      ),
    );
  }

  function drawList() {
    const done = steps.filter((s) => s.done).length;
    stepsEl.replaceChildren(
      h('p', { class: 'muted small' }, `Pasos hechos: ${done} de ${steps.length}`),
      h(
        'ul',
        { class: 'plain-list step-list' },
        ...steps.map((step, i) => {
          const box = h('input', {
            type: 'checkbox',
            id: `aid-step-${i}`,
            checked: step.done,
            onchange: async () => {
              const next = list();
              next[i].done = box.checked;
              if (!(await save(next))) return;
              if (steps.every((s) => s.done)) toast('¡Terminaste todos los pasos!', 'success');
            },
          });
          return h('li', {}, h('label', { class: 'check-row', for: `aid-step-${i}` }, box, h('span', { class: step.done ? 'step-done' : '' }, step.text)));
        }),
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => ((editing = true), draw()) }, 'Editar pasos'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: async () => {
              if (confirm('¿Quitar los pasos pequeños de esta tarea?')) await save([]);
            },
          },
          'Quitar pasos',
        ),
      ),
    );
  }

  function drawStart() {
    stepsEl.replaceChildren(
      h('p', { class: 'muted' }, 'Divide la tarea en 3 a 7 pasos fáciles y márcalos al terminarlos.'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => ((editing = true), draw()) }, 'Crear pasos pequeños'),
    );
  }

  function draw() {
    if (editing) drawEditor();
    else if (steps.length > 0) drawList();
    else drawStart();
  }

  const el = h(
    'section',
    { class: 'card stack focus-aids', 'aria-label': 'Para concentrarme mejor' },
    h(
      'div',
      { class: 'row focus-aids-head' },
      h('h2', {}, 'Para concentrarme mejor'),
      h(
        'button',
        { type: 'button', class: 'guide-link', onclick: () => openGuidePanel({ code: 'focus_help', name: 'Para concentrarme mejor' }) },
        '¿Cómo funciona?',
      ),
    ),
    h('h3', { class: 'card-sub' }, 'Pasos pequeños'),
    stepsEl,
    status,
    h('label', { class: 'check-row', for: 'aid-solo' }, soloInput, h('span', {}, 'Solo esto: ocultar los datos de la tarea y ver solo la herramienta')),
    h('label', { class: 'check-row', for: 'aid-reward' }, rewardInput, h('span', {}, 'Recompensa por bloque: confeti y un mensaje al terminar cada bloque de enfoque')),
  );

  return {
    el,
    start() {
      soloInput.checked = readFlag(SOLO_KEY);
      rewardInput.checked = rewardEnabled();
      onSolo(soloInput.checked);
      draw();
      api
        .get(`/tasks/${id}/steps`)
        .then((loaded) => {
          if (!alive || editing) return;
          steps = loaded.map(({ text, done }) => ({ text, done }));
          draw();
        })
        .catch((error) => toast(error.message, 'error'));
    },
    destroy() {
      alive = false;
    },
  };
}
