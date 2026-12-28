import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { rewardEnabled, rewardForBlock } from '../focusAids.js';
import { announceStudying } from '../studying.js';

// Minutos de enfoque, descanso corto y descanso largo de cada técnica (code de la técnica)
const TIMES = {
  pomodoro: { focus: 25, short: 5, long: 15 },
  mini_blocks: { focus: 10, short: 3, long: 10 },
};
const ROUNDS = 4; // después de 4 bloques de enfoque, descanso largo

// «Estudiando ahora» (opcional, fase 13): avisa solo mientras corre un bloque de enfoque y vence con el bloque
const announceFocus = (remainingMs) => announceStudying(Math.min(60, Math.max(1, Math.ceil(remainingMs / 60000))));

function format(ms) {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

// Temporizador Pomodoro. Cada bloque terminado se guarda en la tarea.
export function pomodoroTool(root, task, technique) {
  const { focus: FOCUS_MIN, short: BREAK_MIN, long: LONG_BREAK_MIN } = TIMES[technique?.code] ?? TIMES.pomodoro;
  let mode = 'focus'; // 'focus' | 'break'
  let durationMin = FOCUS_MIN;
  let focusDone = 0; // bloques de enfoque terminados en esta visita
  let remainingMs = durationMin * 60000;
  let endAt = null; // momento en que termina, mientras corre
  let startedAt = null;
  let timer = null;
  let stats = { count: 0, minutes: 0 };

  const label = h('p', { class: 'eyebrow center' });
  const display = h('div', { class: 'timer', role: 'timer' });
  const toggleButton = h('button', { type: 'button', class: 'btn btn-primary', onclick: toggle }, 'Iniciar');
  const resetButton = h('button', { type: 'button', class: 'btn btn-ghost', onclick: reset }, 'Reiniciar');
  const statsEl = h('p', { class: 'muted small center' });

  function paint() {
    if (mode === 'focus') label.textContent = `Enfoque · bloque ${(focusDone % ROUNDS) + 1} de ${ROUNDS}`;
    else label.textContent = durationMin === LONG_BREAK_MIN ? 'Descanso largo' : 'Descanso corto';

    display.textContent = format(endAt ? Math.max(0, endAt - Date.now()) : remainingMs);

    if (endAt) toggleButton.textContent = 'Pausar';
    else toggleButton.textContent = remainingMs < durationMin * 60000 ? 'Continuar' : 'Iniciar';

    statsEl.textContent = `En esta tarea: ${stats.count} ${stats.count === 1 ? 'bloque' : 'bloques'} de enfoque · ${stats.minutes} min`;
  }

  function toggle() {
    if (endAt) {
      // pausar
      remainingMs = Math.max(0, endAt - Date.now());
      endAt = null;
      clearInterval(timer);
      timer = null;
      if (mode === 'focus') announceStudying(0);
    } else {
      // iniciar o continuar
      startedAt ??= new Date();
      endAt = Date.now() + remainingMs;
      timer = setInterval(tick, 250);
      if (mode === 'focus') announceFocus(remainingMs);
    }
    paint();
  }

  function reset() {
    if (endAt && mode === 'focus') announceStudying(0);
    clearInterval(timer);
    timer = null;
    endAt = null;
    startedAt = null;
    remainingMs = durationMin * 60000;
    paint();
  }

  function tick() {
    if (endAt - Date.now() <= 0) finish();
    else display.textContent = format(endAt - Date.now());
  }

  // Pasa al siguiente bloque: enfoque → descanso → enfoque…
  function advance() {
    if (mode === 'focus') {
      focusDone += 1;
      mode = 'break';
      durationMin = focusDone % ROUNDS === 0 ? LONG_BREAK_MIN : BREAK_MIN;
    } else {
      mode = 'focus';
      durationMin = FOCUS_MIN;
    }
    remainingMs = durationMin * 60000;
  }

  async function finish() {
    const finishedAt = new Date(endAt);
    const startedWhen = startedAt ?? new Date(finishedAt.getTime() - durationMin * 60000);
    const finishedKind = mode;
    const finishedMinutes = durationMin;

    if (finishedKind === 'focus') announceStudying(0);
    clearInterval(timer);
    timer = null;
    endAt = null;
    startedAt = null;
    advance();
    paint();

    try {
      await api.post(`/tasks/${task.id}/pomodoro`, {
        kind: finishedKind,
        duration_min: finishedMinutes,
        started_at: startedWhen.toISOString(),
        finished_at: finishedAt.toISOString(),
      });
      if (finishedKind === 'focus') {
        stats = { count: stats.count + 1, minutes: stats.minutes + finishedMinutes };
        if (rewardEnabled()) rewardForBlock(stats.count);
        else toast('¡Bloque terminado! Toca descansar.', 'success');
      } else {
        toast('Descanso terminado. ¡A enfocarse!', 'success');
      }
    } catch (error) {
      toast(`No se pudo guardar la sesión: ${error.message}`, 'error');
    }
    paint();
  }

  root.append(
    label,
    display,
    h('div', { class: 'row row-center' }, toggleButton, resetButton),
    statsEl,
  );
  paint();

  // Total ya registrado en esta tarea
  api
    .get(`/tasks/${task.id}/pomodoro`)
    .then((sessions) => {
      const focus = sessions.filter((s) => s.kind === 'focus');
      stats = { count: focus.length, minutes: focus.reduce((sum, s) => sum + s.duration_min, 0) };
      paint();
    })
    .catch(() => {});

  // Al salir de la pantalla se detiene el temporizador
  return () => {
    if (endAt && mode === 'focus') announceStudying(0);
    clearInterval(timer);
  };
}
