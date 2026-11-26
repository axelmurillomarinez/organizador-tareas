import { api } from '../api.js';
import { getTechniques } from '../techniques.js';
import { h, toast, STATUS_LABELS } from '../ui.js';
import { pomodoroTool } from '../tools/pomodoro.js';
import { notesTool } from '../tools/notes.js';
import { cardsTool } from '../tools/cards.js';

// Cada técnica de estudio tiene su herramienta
const TOOLS = {
  pomodoro: pomodoroTool,
  cornell: notesTool,
  feynman: notesTool,
  active_recall: cardsTool,
};

// Detalle de una tarea: editar datos y usar la herramienta de su técnica de estudio.
export async function buildTask(id) {
  const [techniques, initialTask] = await Promise.all([getTechniques(), api.get(`/tasks/${id}`)]);
  const techById = new Map(techniques.map((t) => [t.id, t]));

  let task = initialTask;
  let toolCleanup = null;

  // ---------- Datos de la tarea ----------
  const title = h('input', { type: 'text', required: true, maxlength: 200, value: task.title });
  const description = h(
    'textarea',
    { rows: 3, placeholder: 'Detalles de la tarea (opcional)' },
    task.description ?? '',
  );
  const due = h('input', { type: 'date', value: task.due_date ?? '' });
  const status = h(
    'select',
    {},
    ...Object.entries(STATUS_LABELS).map(([value, label]) => h('option', { value }, label)),
  );
  const technique = h(
    'select',
    {},
    h('option', { value: '' }, 'Sin técnica'),
    ...techniques.map((t) => h('option', { value: t.id }, t.name)),
  );
  status.value = task.status;
  technique.value = String(task.technique_id ?? '');

  const saveButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Guardar cambios');

  async function onSave(event) {
    event.preventDefault();
    saveButton.disabled = true;
    try {
      task = await api.patch(`/tasks/${id}`, {
        title: title.value.trim(),
        description: description.value.trim() || null,
        due_date: due.value || null,
        status: status.value,
        technique_id: technique.value ? Number(technique.value) : null,
      });
      toast('Cambios guardados', 'success');
      drawTool();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      saveButton.disabled = false;
    }
  }

  async function onDelete() {
    if (!confirm('¿Eliminar esta tarea? Esta acción no se puede deshacer.')) return;
    try {
      await api.delete(`/tasks/${id}`);
      location.hash = '#/';
    } catch (error) {
      toast(error.message, 'error');
    }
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
        h('p', { class: 'muted' }, 'Elige una técnica arriba y guarda los cambios para usar su herramienta.'),
      );
      return;
    }

    const body = h('div', { class: 'stack' });
    toolEl.append(h('h2', {}, current.name), h('p', { class: 'muted' }, current.description), body);
    toolCleanup = TOOLS[current.code]?.(body, task, current) ?? null;
  }

  // ---------- Armado de la pantalla ----------
  const el = h(
    'div',
    { class: 'view' },
    h('a', { class: 'back', href: '#/' }, '← Mis tareas'),
    h(
      'form',
      { class: 'card stack', onsubmit: onSave },
      h('label', { class: 'field' }, h('span', {}, 'Título'), title),
      h('label', { class: 'field' }, h('span', {}, 'Descripción'), description),
      h(
        'div',
        { class: 'grid-2' },
        h('label', { class: 'field' }, h('span', {}, 'Fecha límite'), due),
        h('label', { class: 'field' }, h('span', {}, 'Estado'), status),
      ),
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Técnica de estudio'),
        technique,
        h('small', { class: 'muted' }, 'Los cambios, incluida la técnica, se aplican al guardar.'),
      ),
      h(
        'div',
        { class: 'row' },
        saveButton,
        h('button', { type: 'button', class: 'btn btn-danger', onclick: onDelete }, 'Eliminar tarea'),
      ),
    ),
    toolEl,
  );

  drawTool();

  return { el, cleanup: () => toolCleanup?.() };
}
