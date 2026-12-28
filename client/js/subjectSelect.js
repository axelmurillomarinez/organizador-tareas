// Selector de materia para las tareas (fase 12). Sin cuenta no hay materias: la lista sale vacía y el selector no se muestra.
import { api } from './api.js';
import { h } from './ui.js';
import { LOCAL_MODE } from './local/mode.js';

// Si no cargan, la tarea simplemente se edita sin materia.
export async function loadSubjects() {
  if (LOCAL_MODE) return [];
  try {
    return await api.get('/subjects');
  } catch {
    return [];
  }
}

export const subjectOptions = (subjects) => [h('option', { value: '' }, 'Sin materia'), ...subjects.map((s) => h('option', { value: s.id }, s.name))];
