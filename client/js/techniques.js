import { api } from './api.js';

let cache;

// El catálogo de técnicas casi no cambia: se pide una vez y se reutiliza.
export async function getTechniques() {
  cache ??= await api.get('/techniques');
  return cache;
}
