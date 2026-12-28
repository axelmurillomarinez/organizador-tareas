import { api } from '../api.js';
import { h, toast } from '../ui.js';

// Plantillas de notas: [campo, título, ayuda, renglones (5 si no se indica)]. Los campos coinciden con los del servidor.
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
  // Fase 12
  sq3r: [
    ['survey', '1. Hojear (Survey)', 'Mira títulos, subtítulos, imágenes y resúmenes. ¿De qué trata en general?', 3],
    ['question', '2. Preguntar (Question)', 'Convierte los títulos en preguntas que quieres responder al leer…', 3],
    ['read', '3. Leer (Read)', 'Lee buscando la respuesta a cada pregunta y anota lo esencial…'],
    ['recite', '4. Recitar (Recite)', 'Sin mirar el texto, responde cada pregunta con tus palabras…'],
    ['review', '5. Repasar (Review)', 'Repasa tus notas y escribe lo más importante que aprendiste…', 3],
  ],
  mind_map: [
    ['center', 'Tema central', 'Escribe el tema en pocas palabras…', 2],
    [
      'branches',
      'Ramas e ideas',
      'Una idea por renglón. Para hacer una sub-rama, empieza el renglón con dos espacios.\nEjemplo:\nCausas\n  Económicas\n  Políticas\nConsecuencias',
      9,
    ],
  ],
  blurting: [
    ['recall', 'Escribe todo lo que recuerdas', 'Sin mirar tus apuntes, escribe todo lo que recuerdes del tema, aunque esté desordenado…', 8],
    ['missing', 'Lo que me faltó', 'Ahora compara con tus apuntes y anota lo que olvidaste o dijiste mal…'],
  ],
};

// Notas del Método Cornell, la Técnica Feynman, SQ3R, el Mapa mental y el Blurting.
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
      ...template.map(([key, title, placeholder, rows = 5]) => {
        areas[key] = h('textarea', { rows, placeholder, disabled: true });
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
