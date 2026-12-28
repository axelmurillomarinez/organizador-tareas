import { api } from './api.js';
import { h, toast, formatDate } from './ui.js';
import { userMessage } from './errors.js';
import { openDialog } from './onlineDialogs.js';
import { examPlan } from './examPlan.js';
import { isoOf } from './weekStats.js';

// «Armar plan de repaso» (fase 13): muestra las tareas «Repaso i/n» que se crearían antes de la fecha límite y, si la
// persona confirma, las crea una por una con POST /tasks (son tareas normales: se editan y se borran como cualquiera).
// Devuelve cuántas se crearon (0 si cerró sin crear).
// shortcut: no es atómico; si falla a la mitad quedan las ya creadas y se avisa, y repetirlo duplica las tareas.
export function openExamPlan(task) {
  const plan = examPlan(task, isoOf(new Date()));
  return openDialog({
    title: 'Plan de repaso',
    build: (close) => {
      const copy = h('input', { type: 'checkbox', checked: true });
      const create = h('button', { type: 'button', class: 'btn btn-primary btn-block' }, `Crear ${plan.length} ${plan.length === 1 ? 'tarea' : 'tareas'}`);

      create.onclick = async () => {
        create.disabled = true;
        let made = 0;
        try {
          for (const step of plan) {
            await api.post('/tasks', {
              ...step,
              technique_id: copy.checked ? task.technique_id ?? null : null,
              ...(copy.checked && task.difficulty != null ? { difficulty: task.difficulty } : {}),
              ...(copy.checked && task.subject_id ? { subject_id: task.subject_id } : {}),
            });
            made += 1;
          }
          toast(`Se crearon ${made} ${made === 1 ? 'tarea' : 'tareas'} de repaso`, 'success');
        } catch (error) {
          toast(`${made > 0 ? `Se crearon ${made} de ${plan.length}. ` : ''}${userMessage(error)}`, 'error');
        }
        close(made);
      };

      return h(
        'div',
        { class: 'stack' },
        h('p', {}, `Antes de «${task.title}» (${formatDate(task.due_date)}), más seguido conforme se acerca:`),
        h('ul', { class: 'plan-list' }, plan.map((step) => h('li', {}, h('strong', {}, formatDate(step.due_date)), ` · ${step.title}`))),
        h('label', { class: 'check-row' }, copy, h('span', {}, 'Copiar la materia, dificultad y técnica de esta tarea')),
        h('p', { class: 'muted small' }, 'Son tareas normales: puedes cambiarlas o borrarlas. Si lo haces dos veces se duplican, y cuentan para tu tope de tareas abiertas.'),
        create,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close(0) }, 'Cancelar'),
      );
    },
  }).then((n) => n ?? 0);
}
