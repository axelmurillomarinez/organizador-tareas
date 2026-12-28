import { api } from '../api.js';
import { getTechniques, techniqueOptions } from '../techniques.js';
import {
  h,
  toast,
  celebrateCompletion,
  STATUS_LABELS,
  DIFFICULTY_LEVELS,
  difficultyLabel,
  scheduleFields,
  scheduleFormValues,
  buildSchedule,
  downloadFile,
} from '../ui.js';
import { pomodoroTool } from '../tools/pomodoro.js';
import { notesTool } from '../tools/notes.js';
import { cardsTool } from '../tools/cards.js';
import { leitnerTool } from '../tools/leitner.js';
import { buildFocusAids } from '../focusAids.js';
import { loadSubjects, subjectOptions } from '../subjectSelect.js';
import { openGuidePanel, closeGuidePanel } from '../guidePanel.js';
import { askVerification } from '../verifyDialog.js';
import { createNavMenu, backLink, homeHref } from '../nav.js';
import { speakButton } from '../speech.js';
import { buildIcs, icsFileName } from '../ics.js';
import { examPlan } from '../examPlan.js';
import { openExamPlan } from '../examPlanDialog.js';
import { isoOf } from '../weekStats.js';
import { isFocused, onFocusChange, startFocus, stopFocus, stopFocusIf } from '../focus.js';

// Cada técnica de estudio tiene su herramienta
const TOOLS = {
  pomodoro: pomodoroTool,
  cornell: notesTool,
  feynman: notesTool,
  active_recall: cardsTool,
  leitner: leitnerTool,
  sq3r: notesTool,
  mind_map: notesTool,
  blurting: notesTool,
  mini_blocks: pomodoroTool,
};

const AUTOSAVE_MS = 800; // espera después de dejar de escribir
const RETRY_DELAYS_MS = [2000, 5000]; // reintentos automáticos si falla el guardado
const MAX_SAVE_ROUNDS = 20; // freno de seguridad del ciclo de guardado
const CHANGE_TECHNIQUE_MESSAGE =
  '¿Cambiar la técnica de estudio? Lo guardado con la actual quedará oculto hasta que la vuelvas a elegir.';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Vale la pena reintentar sin conexión, con el servidor caído o con límite de peticiones.
// Un 400, 403, 404 o 409 fallaría igual, y un 401 ya cierra la sesión.
const isRetryable = (error) => error.status == null || error.status >= 500 || error.status === 429;

// Detalle de una tarea: editar datos (se guardan solos) y usar la herramienta de su técnica.
export async function buildTask(id) {
  const [techniques, initialTask, subjects] = await Promise.all([getTechniques(), api.get(`/tasks/${id}`), loadSubjects()]);
  const techById = new Map(techniques.map((t) => [t.id, t]));

  let task = initialTask; // lo último que confirmó el servidor
  let toolCleanup = null;
  let timer = null; // espera antes de guardar
  let savingRun = null; // guardado en curso (promesa), o null
  let finishing = null; // "Finalizar" en curso (promesa), o null
  let completing = null; // la petición POST /complete en curso, o null
  let left = false; // ya se salió de esta pantalla
  let gone = false; // la tarea se está eliminando: no se guarda nada más

  // ---------- Datos de la tarea ----------
  const title = h('input', {
    type: 'text',
    required: true,
    maxlength: 200,
    value: task.title,
    oninput: () => scheduleSave(),
  });
  const description = h(
    'textarea',
    { rows: 3, maxlength: 2000, placeholder: 'Detalles de la tarea (opcional)', oninput: () => scheduleSave() },
    task.description ?? '',
  );
  // Fecha límite y horario (Desde / Hasta) se muestran en la zona horaria del dispositivo
  const shown = scheduleFormValues(task);
  // El guardado de la fecha lo dispara scheduleFields (después de acomodar «Hasta»), no el propio campo
  const due = h('input', { type: 'date', value: shown.date });
  const schedule = scheduleFields(due, () => flush());
  schedule.from.value = shown.from;
  schedule.to.value = shown.to;
  schedule.sync();
  const status = h(
    'select',
    { onchange: onStatusChange },
    ...Object.entries(STATUS_LABELS).map(([value, label]) => h('option', { value }, label)),
  );
  const technique = h(
    'select',
    { onchange: onTechniqueChange },
    ...techniqueOptions(techniques),
  );
  // Botón que abre el panel con la guía de la técnica elegida (desactivado con «Sin técnica»)
  const guideButton = h(
    'button',
    {
      type: 'button',
      class: 'guide-link',
      onclick: () => openGuidePanel(techById.get(Number(technique.value))),
    },
    '¿Cómo funciona?',
  );
  const syncGuideButton = () => (guideButton.disabled = !technique.value);
  // Se registra después de onTechniqueChange, así ve el valor final si se cancela el cambio
  technique.addEventListener('change', syncGuideButton);
  const difficulty = h(
    'select',
    { onchange: () => flush() },
    h('option', { value: '' }, 'Sin dificultad'),
    ...DIFFICULTY_LEVELS.map((level) => h('option', { value: level }, difficultyLabel(level))),
  );
  // Materia (fase 12): solo con cuenta y si ya creaste alguna
  const subject = subjects.length > 0 ? h('select', { onchange: () => flush() }, ...subjectOptions(subjects)) : null;
  if (subject) subject.value = task.subject_id ?? '';
  status.value = task.status;
  technique.value = String(task.technique_id ?? '');
  syncGuideButton();
  difficulty.value = String(task.difficulty ?? '');

  // ---------- Indicador de guardado ----------
  const saveStatus = h('span', { class: 'autosave', role: 'status', 'aria-live': 'polite' });
  const retryButton = h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => flush() }, 'Reintentar');
  const saveRow = h('div', { class: 'autosave-row' }, saveStatus);

  // state: 'saving' | 'saved' | 'error' | 'invalid' (en 'invalid' y 'error' message explica el motivo)
  function setSaveStatus(state, message = '') {
    const labels = { saving: 'Guardando…', saved: 'Guardado', error: 'Error al guardar', invalid: message };
    saveStatus.textContent = labels[state] ?? '';
    saveStatus.className = `autosave is-${state}`;
    saveStatus.title = state === 'error' ? message : '';
    if (state === 'error') saveRow.append(retryButton);
    else retryButton.remove();
  }

  // ---------- Guardado automático ----------
  // Compara el formulario con lo que tiene el servidor y devuelve solo lo que cambió.
  function pendingChanges() {
    const changes = {};
    let invalid = null; // motivo por el que algo del formulario no se puede guardar

    const newTitle = title.value.trim();
    if (newTitle !== task.title) {
      if (!newTitle) invalid = 'Título obligatorio';
      else if (newTitle.length > 200) invalid = 'Máximo 200 caracteres';
      else changes.title = newTitle;
    }

    const newDescription = description.value.trim() || null;
    if (newDescription !== (task.description ?? null)) changes.description = newDescription;

    // Fecha límite y horario se guardan juntos: la base de datos los valida entre sí.
    const onServer = scheduleFormValues(task);
    if (due.value !== onServer.date || schedule.from.value !== onServer.from || schedule.to.value !== onServer.to) {
      const when = buildSchedule(due.value, schedule.from.value, schedule.to.value);
      if (when.error) invalid ??= when.error;
      else Object.assign(changes, when.value);
    }

    // «Completada» no se guarda por aquí: se completa con /complete (aviso, confeti y rango).
    if (status.value !== task.status && status.value !== 'completed') changes.status = status.value;

    const newTechnique = technique.value ? Number(technique.value) : null;
    if (newTechnique !== (task.technique_id ?? null)) changes.technique_id = newTechnique;

    const newDifficulty = difficulty.value ? Number(difficulty.value) : null;
    if (newDifficulty !== (task.difficulty ?? null)) changes.difficulty = newDifficulty;

    if (subject) {
      const newSubject = subject.value || null;
      if (newSubject !== (task.subject_id ?? null)) changes.subject_id = newSubject;
    }

    return { changes, invalid };
  }

  // Al escribir: guarda cuando pasa AUTOSAVE_MS sin que se vuelva a escribir.
  function scheduleSave() {
    clearTimeout(timer);
    timer = setTimeout(flush, AUTOSAVE_MS);
  }

  // Guarda ya lo pendiente. Si ya hay un guardado en curso, devuelve ese mismo: al terminar
  // vuelve a revisar el formulario, así que nada de lo escrito mientras tanto se pierde.
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (gone) return Promise.resolve(false);
    savingRun ??= runSaves().finally(() => {
      savingRun = null;
    });
    return savingRun;
  }

  async function patchWithRetries(changes) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await api.patch(`/tasks/${id}`, changes);
      } catch (error) {
        if (!isRetryable(error) || attempt >= RETRY_DELAYS_MS.length) throw error;
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  // Un solo guardado a la vez; repite mientras queden cambios. Devuelve true si todo quedó guardado.
  async function runSaves() {
    let didSave = false;

    for (let round = 0; round < MAX_SAVE_ROUNDS && !gone; round++) {
      // Nunca se mezcla con un /complete en curso (podría devolver un estado viejo)
      if (completing) await completing.catch(() => {});

      const { changes, invalid } = pendingChanges();
      if (Object.keys(changes).length === 0) {
        if (invalid) setSaveStatus('invalid', invalid);
        else if (didSave) setSaveStatus('saved');
        else if (saveStatus.classList.contains('is-invalid')) setSaveStatus('idle'); // ya se corrigió
        return !invalid;
      }

      setSaveStatus('saving');
      let saved;
      try {
        saved = await patchWithRetries(changes);
      } catch (error) {
        // Un tope de la cuenta (422) no se arregla reintentando: el motivo se muestra a la vista, no en el tooltip
        setSaveStatus(error.status === 422 ? 'invalid' : 'error', error.message);
        if (left) toast('No se pudieron guardar los últimos cambios de la tarea', 'error');
        return false;
      }
      didSave = true;
      applyServerTask(saved);
    }
    return false;
  }

  // Toma lo que confirmó el servidor. La herramienta de la técnica solo se vuelve a dibujar
  // si cambió la técnica: dibujarla en cada guardado reiniciaría un Pomodoro en curso.
  function applyServerTask(saved) {
    const techniqueChanged = saved.technique_id !== task.technique_id;
    task = saved;
    renderActions();
    if (techniqueChanged && !left) drawTool();
  }

  function onStatusChange() {
    if (status.value === 'completed' && task.status !== 'completed') finish();
    else flush();
  }

  function onTechniqueChange() {
    // Solo hay algo que ocultar si la tarea ya tenía una técnica
    if (task.technique_id != null && !confirm(CHANGE_TECHNIQUE_MESSAGE)) {
      technique.value = String(task.technique_id);
      return;
    }
    flush();
  }

  // ---------- Finalizar y reabrir ----------
  function finish() {
    if (finishing) return finishing;
    finishing = (async () => {
      actionButton.disabled = true;
      try {
        // El rango de antes sirve para saber si esta tarea te hace subir
        const before = await api.get('/progress');
        await flush(); // lo escrito se guarda antes de completar
        // Con técnica, antes se revisa la evidencia (verifyDialog.js); siempre se puede finalizar
        const choice = await askVerification(task);
        if (choice.action !== 'complete') {
          status.value = task.status; // se canceló: el selector vuelve a lo que tiene el servidor
          return;
        }
        completing = api.post(`/tasks/${id}/complete`, choice.body);
        const result = await completing;
        applyServerTask(result.task);
        stopFocusIf(id);
        status.value = task.status;
        celebrateCompletion(before.rank_min_tasks, result.progress);
      } catch (error) {
        status.value = task.status;
        toast(error.message, 'error');
      } finally {
        completing = null;
        finishing = null;
        actionButton.disabled = false;
      }
    })();
    return finishing;
  }

  function reopen() {
    status.value = 'pending';
    flush();
  }

  async function onDelete() {
    if (!confirm('¿Eliminar esta tarea? Esta acción no se puede deshacer.')) return;
    gone = true; // ya no se guardan cambios de una tarea que se está eliminando
    clearTimeout(timer);
    try {
      await api.delete(`/tasks/${id}`);
      stopFocusIf(id);
      toast('Tarea eliminada', 'success');
      location.hash = homeHref();
    } catch (error) {
      gone = false;
      toast(error.message, 'error');
      flush();
    }
  }

  const deleteButton = h('button', { type: 'button', class: 'btn btn-danger', onclick: onDelete }, 'Eliminar tarea');
  const actionsEl = h('div', { class: 'row' });
  // Calendario (.ics) y plan de repaso: solo en tareas pendientes con fecha límite
  const extrasEl = h('div', { class: 'row' });
  function onIcs() {
    downloadFile(buildIcs([task]).text, icsFileName(task.title), 'text/calendar');
    toast('Listo: abre el archivo para agregar la tarea a tu calendario', 'success');
  }
  async function onPlan() {
    if ((await openExamPlan(task)) > 0) toast('Las tareas de repaso están en «Todas mis tareas»');
  }
  function paintExtras() {
    const open = task.status !== 'completed' && task.due_date;
    extrasEl.hidden = !open;
    extrasEl.replaceChildren(
      ...(open
        ? [
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: onIcs }, 'Pasar al calendario (.ics)'),
            examPlan(task, isoOf(new Date())).length > 0 && h('button', { type: 'button', class: 'btn btn-ghost', onclick: onPlan }, 'Armar plan de repaso'),
          ].filter(Boolean)
        : []),
    );
  }
  // «Verificada» o «Sin verificar»: solo en tareas completadas que tienen técnica
  const verifyEl = h('p', { class: 'verify-state', hidden: true });
  function paintVerification() {
    const shown = task.status === 'completed' && task.technique_id != null;
    verifyEl.hidden = !shown;
    verifyEl.replaceChildren(
      h('span', { class: `chip${task.verified_at ? ' chip-accent' : ''}` }, task.verified_at ? '✓ Verificada' : 'Sin verificar'),
    );
  }
  let actionButton = null;

  // Modo enfoque: recuerda esta tarea cada 5 minutos mientras la app está abierta (js/focus.js)
  const focusButton = h('button', { type: 'button', class: 'btn btn-ghost', onclick: toggleFocus });
  function paintFocus() {
    focusButton.textContent = isFocused(id) ? 'Dejar de enfocar' : 'Enfocar esta tarea';
  }
  function toggleFocus() {
    if (isFocused(id)) {
      stopFocus();
      toast('Modo enfoque terminado');
    } else {
      startFocus({ id, title: title.value.trim() || task.title });
    }
  }
  const offFocusChange = onFocusChange(paintFocus);

  // Finalizar tarea mientras no esté completada; Reabrir tarea cuando ya lo está
  function renderActions() {
    actionButton =
      task.status === 'completed'
        ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: reopen }, 'Reabrir tarea')
        : h('button', { type: 'button', class: 'btn btn-primary', onclick: finish }, 'Finalizar tarea');
    paintFocus();
    paintVerification();
    paintExtras();
    // Una tarea completada ya no se enfoca
    actionsEl.replaceChildren(actionButton, ...(task.status === 'completed' ? [] : [focusButton]), deleteButton);
  }

  // ---------- Herramienta de la técnica elegida ----------
  const toolEl = h('section', { class: 'card stack', 'aria-label': 'Técnica de estudio' });

  function drawTool() {
    toolCleanup?.();
    toolCleanup = null;
    toolEl.replaceChildren();

    const current = techById.get(task.technique_id);
    if (!current) {
      toolEl.append(
        h('h2', {}, 'Técnica de estudio'),
        h('p', { class: 'muted' }, 'Elige una técnica arriba para usar su herramienta.'),
      );
      return;
    }

    const body = h('div', { class: 'stack' });
    toolEl.append(h('h2', {}, current.name), h('p', { class: 'muted' }, current.description), body);
    toolCleanup = TOOLS[current.code]?.(body, task, current) ?? null;
  }

  // Al ocultar la pestaña o cerrarla se guarda lo pendiente
  const flushOnHide = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  const flushOnPageHide = () => flush();
  document.addEventListener('visibilitychange', flushOnHide);
  window.addEventListener('pagehide', flushOnPageHide);

  // ---------- Armado de la pantalla ----------
  // Antes de cerrar la sesión se guarda lo pendiente: sin sesión ya no se podría guardar.
  const nav = createNavMenu({
    beforeSignOut: async () => {
      const saved = await flush();
      if (!saved) toast('Hay cambios sin guardar. Revisa la tarea antes de salir.', 'error');
      return saved;
    },
  });
  // «Para concentrarme mejor»: pasos pequeños, modo «solo esto» y recompensa por bloque (js/focusAids.js)
  const aids = buildFocusAids(id, { onSolo: (on) => el.classList.toggle('solo-mode', on) });
  const el = h(
    'div',
    { class: 'view' },
    h('div', { class: 'topbar' }, backLink(), nav.el),
    h(
      'form',
      {
        class: 'card stack task-form',
        onsubmit: (event) => {
          event.preventDefault();
          flush();
        },
      },
      saveRow,
      h('label', { class: 'field' }, h('span', {}, 'Título'), title),
      h('label', { class: 'field' }, h('span', {}, 'Descripción'), description),
      speakButton(() => description.value, 'Escuchar el texto de arriba'),
      h(
        'div',
        { class: 'grid-2' },
        h('label', { class: 'field' }, h('span', {}, 'Fecha límite'), due),
        h('label', { class: 'field' }, h('span', {}, 'Estado'), status),
      ),
      schedule.el,
      h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Técnica de estudio'), technique), guideButton),
      h('label', { class: 'field' }, h('span', {}, 'Dificultad'), difficulty),
      subject && h('label', { class: 'field' }, h('span', {}, 'Materia'), subject),
      verifyEl,
      actionsEl,
      extrasEl,
    ),
    toolEl,
    aids.el,
  );
  aids.start();

  renderActions();
  drawTool();

  return {
    el,
    cleanup: () => {
      left = true;
      nav.destroy();
      offFocusChange();
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('pagehide', flushOnPageHide);
      flush(); // lo que haya quedado pendiente no se pierde al salir
      toolCleanup?.();
      aids.destroy();
      closeGuidePanel();
    },
  };
}
