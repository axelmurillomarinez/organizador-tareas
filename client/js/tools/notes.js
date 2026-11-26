import { api } from '../api.js';
import { h, toast } from '../ui.js';

// Plantillas de notas: [campo, título, ayuda]. Los campos coinciden con los del servidor.
const TEMPLATES = {
  cornell: [
    ['cues', 'Palabras clave y preguntas', 'Preguntas o términos que te ayudarán a repasar…'],
    ['notes', 'Notas', 'Anota las ideas principales de la clase o lectura…'],
    ['summary', 'Resumen', 'Resume en pocas líneas lo más importante…'],
  ],
  feynman: [
    ['explanation', 'Explícalo con tus palabras', 'Explica el tema como si se lo enseñaras a alguien que no sabe nada…'],
    ['gaps', 'Lagunas', 'Anota lo que no pudiste explicar o no entiendes bien…'],
    ['simplified', 'Versión simple', 'Reescribe la explicación de forma clara y con analogías…'],
  ],
};

// Notas del Método Cornell y de la Técnica Feynman.
export function notesTool(root, task, technique) {
  const template = TEMPLATES[technique.code];
  const areas = {};

  const saveButton = h('button', { type: 'submit', class: 'btn btn-primary', disabled: true }, 'Guardar notas');

  async function onSave(event) {
    event.preventDefault();
    saveButton.disabled = true;
    try {
      const content = Object.fromEntries(template.map(([key]) => [key, areas[key].value]));
      await api.put(`/tasks/${task.id}/notes`, { content });
      toast('Notas guardadas', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      saveButton.disabled = false;
    }
  }

  root.append(
    h(
      'form',
      { class: 'stack', onsubmit: onSave },
      ...template.map(([key, title, placeholder]) => {
        areas[key] = h('textarea', { rows: 5, placeholder, disabled: true });
        return h('label', { class: 'field' }, h('span', {}, title), areas[key]);
      }),
      saveButton,
    ),
  );

  api
    .get(`/tasks/${task.id}/notes`)
    .then((note) => {
      for (const [key] of template) {
        areas[key].value = note.content[key] ?? '';
        areas[key].disabled = false;
      }
      saveButton.disabled = false;
    })
    .catch((error) => toast(error.message, 'error'));
}
