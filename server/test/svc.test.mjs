import { createTask, updateTask } from '../src/services/tasks.service.js';

let last;
const db = { from: () => ({
  insert: (row) => { last = row; return chain(); },
  update: (row) => { last = row; return chain(); },
}) };
function chain() { const c = { eq: () => c, select: () => c, single: async () => ({ data: { ok: true }, error: null }) }; return c; }

let pass = 0, fail = 0;
async function expectOk(label, fn, check) {
  try { await fn(); if (check && !check(last)) throw new Error('payload inesperado ' + JSON.stringify(last)); pass++; console.log('ok   ', label); }
  catch (e) { fail++; console.log('FALLA', label, '->', e.message); }
}
async function expect400(label, fn, part) {
  try { await fn(); fail++; console.log('FALLA', label, '-> no lanzó'); }
  catch (e) { if (e.status === 400 && (!part || e.message.includes(part))) { pass++; console.log('ok   ', label, '|', e.message); } else { fail++; console.log('FALLA', label, '->', e.status, e.message); } }
}
const U = 'u1';
const T = 'Tarea';
// crear
await expectOk('solo fecha (como antes)', () => createTask(db, U, { title: T, due_date: '2026-12-01' }), (r) => !('end_at' in r));
await expectOk('hora límite (solo Hasta)', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01T18:00:00-06:00' }), (r) => r.end_at === '2026-12-02T00:00:00.000Z' && !('start_at' in r));
await expectOk('horario mismo día', () => createTask(db, U, { title: T, due_date: '2026-12-01', start_at: '2026-12-01T16:00:00-06:00', end_at: '2026-12-01T18:00:00-06:00' }));
await expectOk('horario varios días', () => createTask(db, U, { title: T, due_date: '2026-12-03', start_at: '2026-12-01T09:00:00Z', end_at: '2026-12-03T18:00:00Z' }));
await expectOk('acepta +hh:mm y milisegundos', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01T18:00:00.500+05:30' }));
await expectOk('nulls explícitos', () => createTask(db, U, { title: T, due_date: null, start_at: null, end_at: null }));
await expect400('Desde sin Hasta', () => createTask(db, U, { title: T, due_date: '2026-12-01', start_at: '2026-12-01T09:00:00Z' }), 'start_at requiere end_at');
await expect400('Hasta sin fecha límite', () => createTask(db, U, { title: T, end_at: '2026-12-01T09:00:00Z' }), 'end_at requiere due_date');
await expect400('Hasta con due_date null', () => createTask(db, U, { title: T, due_date: null, end_at: '2026-12-01T09:00:00Z' }), 'end_at requiere due_date');
await expect400('Desde igual a Hasta', () => createTask(db, U, { title: T, due_date: '2026-12-01', start_at: '2026-12-01T09:00:00Z', end_at: '2026-12-01T09:00:00Z' }), 'anterior');
await expect400('Desde después de Hasta', () => createTask(db, U, { title: T, due_date: '2026-12-01', start_at: '2026-12-01T10:00:00Z', end_at: '2026-12-01T09:00:00Z' }), 'anterior');
await expect400('sin zona horaria', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01T18:00:00' }), 'zona horaria');
await expect400('solo fecha en end_at', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01' }));
await expect400('texto basura', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: 'mañana' }));
await expect400('número', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: 1796148000000 }));
await expect400('31 de febrero', () => createTask(db, U, { title: T, due_date: '2026-02-28', end_at: '2026-02-31T10:00:00Z' }), 'zona horaria');
await expect400('hora 25', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01T25:00:00Z' }));
await expect400('minuto 61', () => createTask(db, U, { title: T, due_date: '2026-12-01', end_at: '2026-12-01T10:61:00Z' }));
// parche
await expectOk('PATCH solo título (no toca horario)', () => updateTask(db, 'id', { title: 'x' }), (r) => !('end_at' in r));
await expectOk('PATCH grupo completo', () => updateTask(db, 'id', { due_date: '2026-12-01', start_at: '2026-12-01T09:00:00Z', end_at: '2026-12-01T18:00:00Z' }));
await expectOk('PATCH quitar horario', () => updateTask(db, 'id', { due_date: null, start_at: null, end_at: null }), (r) => r.end_at === null && r.start_at === null);
await expectOk('PATCH quitar solo Desde', () => updateTask(db, 'id', { start_at: null }));
await expectOk('PATCH solo end_at (el resto lo vigila la BD)', () => updateTask(db, 'id', { end_at: '2026-12-01T18:00:00Z' }));
await expectOk('PATCH solo start_at (el resto lo vigila la BD)', () => updateTask(db, 'id', { start_at: '2026-12-01T09:00:00Z' }));
await expect400('PATCH quitar Hasta dejando Desde', () => updateTask(db, 'id', { start_at: '2026-12-01T09:00:00Z', end_at: null }), 'start_at requiere');
await expect400('PATCH quitar fecha dejando Hasta', () => updateTask(db, 'id', { due_date: null, end_at: '2026-12-01T09:00:00Z' }), 'end_at requiere');
await expect400('PATCH Desde >= Hasta', () => updateTask(db, 'id', { start_at: '2026-12-02T09:00:00Z', end_at: '2026-12-01T09:00:00Z' }), 'anterior');
console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
