import { api } from './api.js';
import { h } from './ui.js';

let cache;

// El catálogo de técnicas casi no cambia: se pide una vez y se reutiliza.
export async function getTechniques() {
  cache ??= await api.get('/techniques');
  return cache;
}

// Técnicas pensadas para concentrarse mejor (TDA y cualquiera a quien le cueste enfocarse).
// Solo es una forma de agruparlas en el selector: la app no guarda ni pregunta nada sobre la persona.
export const FOCUS_TECHNIQUE_CODES = ['mini_blocks'];

// <option> sueltas + un grupo «Para concentrarme mejor» (misma lista para el inicio y el detalle de la tarea)
export function techniqueOptions(techniques) {
  const option = (t) => h('option', { value: t.id }, t.name);
  const focus = techniques.filter((t) => FOCUS_TECHNIQUE_CODES.includes(t.code));
  return [
    h('option', { value: '' }, 'Sin técnica'),
    h('optgroup', { label: 'Técnicas de estudio' }, ...techniques.filter((t) => !focus.includes(t)).map(option)),
    focus.length > 0 && h('optgroup', { label: 'Para concentrarme mejor' }, ...focus.map(option)),
  ];
}
