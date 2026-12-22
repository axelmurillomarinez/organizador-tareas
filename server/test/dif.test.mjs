import { createTask, updateTask } from '../src/services/tasks.service.js';
import { getPreferences, updatePreferences } from '../src/services/preferences.service.js';

let last, nextRow = { task_view: null, difficulty_order: null };
const db = { from: () => ({
  insert: (row) => { last = row; return chain(); },
  update: (row) => { last = row; nextRow = { ...nextRow, ...row }; return chain(); },
  select: () => chain(),
}) };
function chain() { const c = { eq: () => c, select: () => c, single: async () => ({ data: { ok: true }, error: null }), maybeSingle: async () => ({ data: nextRow, error: null }) }; return c; }

let pass = 0, fail = 0;
const ok = (l, c) => { if (c) { pass++; console.log('ok   ', l); } else { fail++; console.log('FALLA', l); } };
async function expect400(label, fn, part) {
  try { await fn(); fail++; console.log('FALLA', label, '-> no lanzó'); }
  catch (e) { if (e.status === 400 && (!part || e.message.includes(part))) { pass++; console.log('ok   ', label, '|', e.message); } else { fail++; console.log('FALLA', label, '->', e.status, e.message); } }
}
for (const d of [1, 2, 3, 4, 5]) { await createTask(db, 'u', { title: 'T', difficulty: d }); ok(`crear con dificultad ${d}`, last.difficulty === d); }
await createTask(db, 'u', { title: 'T' }); ok('crear sin dificultad no envía el campo', !('difficulty' in last));
await createTask(db, 'u', { title: 'T', difficulty: null }); ok('crear con null', last.difficulty === null);
await updateTask(db, 'id', { difficulty: 3 }); ok('PATCH solo dificultad', last.difficulty === 3 && Object.keys(last).length === 1);
await updateTask(db, 'id', { difficulty: null }); ok('PATCH quitar dificultad', last.difficulty === null);
await updateTask(db, 'id', { title: 'x' }); ok('PATCH título no toca dificultad', !('difficulty' in last));
for (const bad of [0, 6, -1, 2.5, '3', 'alta', true, [], {}, NaN]) await expect400(`rechaza ${JSON.stringify(bad)}`, () => updateTask(db, 'id', { difficulty: bad }), 'difficulty');
await expect400('crear con 7', () => createTask(db, 'u', { title: 'T', difficulty: 7 }), 'difficulty');
// preferencias
let p = await getPreferences(db, 'u'); ok('defaults: list/desc', p.task_view === 'list' && p.difficulty_order === 'desc');
p = await updatePreferences(db, 'u', { task_view: 'difficulty' }); ok('PATCH vista', last.task_view === 'difficulty' && Object.keys(last).length === 1 && p.task_view === 'difficulty' && p.difficulty_order === 'desc');
p = await updatePreferences(db, 'u', { difficulty_order: 'asc' }); ok('PATCH sentido', p.difficulty_order === 'asc' && p.task_view === 'difficulty');
p = await updatePreferences(db, 'u', { task_view: 'list', difficulty_order: 'desc' }); ok('PATCH ambos', p.task_view === 'list' && p.difficulty_order === 'desc');
p = await updatePreferences(db, 'u', { task_view: 'kanban' }); ok('PATCH vista kanban', last.task_view === 'kanban' && Object.keys(last).length === 1 && p.task_view === 'kanban');
await expect400('vista inválida', () => updatePreferences(db, 'u', { task_view: 'tablero' }), 'list, difficulty, kanban');
await expect400('sentido inválido', () => updatePreferences(db, 'u', { difficulty_order: 'up' }), 'difficulty_order');
await expect400('null no permitido', () => updatePreferences(db, 'u', { task_view: null }), 'task_view');
await expect400('vacío', () => updatePreferences(db, 'u', {}), 'ningún campo');
await expect400('campo desconocido ignorado → vacío', () => updatePreferences(db, 'u', { is_admin: true }), 'ningún campo');
const none = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }), update: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) };
for (const [l, fn] of [['GET sin perfil → 404', () => getPreferences(none, 'u')], ['PATCH sin perfil → 404', () => updatePreferences(none, 'u', { task_view: 'list' })]]) {
  try { await fn(); fail++; console.log('FALLA', l); } catch (e) { ok(l, e.status === 404); }
}
console.log(`\n${pass} bien, ${fail} mal`); process.exit(fail ? 1 : 0);
