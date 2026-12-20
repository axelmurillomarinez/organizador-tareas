// Fase 9A: topes por cuenta en el servidor (descripción, notas) y traducción del error de la base de datos.
import { createTask, updateTask } from '../src/services/tasks.service.js';
import { saveNote } from '../src/services/notes.service.js';
import { createCard } from '../src/services/cards.service.js';
import { createSession } from '../src/services/pomodoro.service.js';
import { fromSupabase, unwrap, HttpError } from '../src/utils/errors.js';

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

let last = null;
let nextError = null; // error que devolverá la "base de datos" en la siguiente escritura
const TECH = { id: 2, code: 'cornell' };
function chain(table) {
  const c = {
    eq: () => c, select: () => c, order: () => c,
    single: async () => {
      if (table === 'tasks' && !last) return { data: { id: 'T', technique_id: TECH.id }, error: null };
      if (table === 'study_techniques') return { data: { code: currentCode }, error: null };
      return nextError ? { data: null, error: nextError } : { data: { ok: true }, error: null };
    },
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return c;
}
let currentCode = 'cornell';
const db = {
  from: (table) => ({
    select: () => ({ eq: () => ({ single: async () => table === 'tasks' ? { data: { id: 'T', technique_id: 2 }, error: null } : { data: { code: currentCode }, error: null } }) }),
    insert: (row) => { last = { table, row }; return chain(table); },
    update: (row) => { last = { table, row }; return chain(table); },
    upsert: (row) => { last = { table, row }; return chain(table); },
  }),
};
async function rejects(fn) { try { await fn(); return null; } catch (e) { return e; } }

// ---- descripción de tareas
const D = (n) => 'x'.repeat(n);
let e = await rejects(() => createTask(db, 'u', { title: 't', description: D(2000) }));
ok('crear: descripción de 2000 caracteres pasa', e === null, e?.message);
ok('…y se manda tal cual a la base', last.row.description.length === 2000);
e = await rejects(() => createTask(db, 'u', { title: 't', description: D(2001) }));
ok('crear: 2001 caracteres → 400 con mensaje en español', e?.status === 400 && /demasiado larga.*2000/.test(e.message), e?.message);
e = await rejects(() => createTask(db, 'u', { title: 't', description: null }));
ok('crear: descripción null pasa', e === null, e?.message);
e = await rejects(() => createTask(db, 'u', { title: 't' }));
ok('crear: sin descripción pasa', e === null, e?.message);
e = await rejects(() => createTask(db, 'u', { title: 't', description: 5 }));
ok('crear: descripción que no es texto → 400 «debe ser texto» (sin cambios)', e?.status === 400 && /debe ser texto/.test(e.message), e?.message);
e = await rejects(() => updateTask(db, 'id', { description: D(2001) }));
ok('PATCH: 2001 caracteres → 400', e?.status === 400 && /demasiado larga/.test(e.message), e?.message);
e = await rejects(() => updateTask(db, 'id', { description: D(2000) }));
ok('PATCH: 2000 caracteres pasa', e === null, e?.message);
e = await rejects(() => updateTask(db, 'id', { description: null }));
ok('PATCH: quitar la descripción (null) pasa', e === null, e?.message);
e = await rejects(() => updateTask(db, 'id', { title: 'solo título' }));
ok('PATCH: sin tocar la descripción no la revisa', e === null && !('description' in last.row));
e = await rejects(() => createTask(db, 'u', { title: 't', description: D(5 * 1024 * 1024) }));
ok('crear: 5 MB de texto → 400 sin llegar a la base', e?.status === 400);

// ---- notas
last = null;
const note = (content) => saveNote(db, 'u', 'T', { content });
e = await rejects(() => note({ cues: 'a', notes: D(4900), summary: 'b' }));
ok('nota de ~4.9 KB pasa', e === null, e?.message);
e = await rejects(() => note({ cues: D(2000), notes: D(2000), summary: D(1100) }));
ok('nota de 5100 caracteres → 400 con mensaje de 5 KB', e?.status === 400 && /5 KB/.test(e.message), e?.message);
e = await rejects(() => note({ notes: 'é'.repeat(2600) }));
ok('2600 letras con acento (5200 bytes) → 400: se cuentan bytes, no caracteres', e?.status === 400, e?.message);
e = await rejects(() => note({ notes: '\n'.repeat(2600) }));
ok('2600 saltos de línea (cada uno ocupa 2 bytes en el JSON) → 400', e?.status === 400, e?.message);
// El peor caso que acepta el servidor siempre cabe en la base (5120 bytes de jsonb::text).
{
  const content = { cues: '', notes: '', summary: '' };
  let lo = 0, hi = 5000;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; content.notes = D(mid); (Buffer.byteLength(JSON.stringify(content)) <= 5000) ? (lo = mid) : (hi = mid - 1); }
  const e2 = await rejects(() => note({ cues: '', notes: D(lo), summary: '' }));
  const bytes = Buffer.byteLength(JSON.stringify({ cues: '', notes: D(lo), summary: '' }));
  const jsonbText = JSON.stringify({ cues: '', notes: D(lo), summary: '' }).replace(/":/g, '": ').replace(/,"/g, ', "'); // como jsonb::text
  ok(`la nota más grande que acepta el servidor (${bytes} bytes) cabe en el tope de la base: ${Buffer.byteLength(jsonbText)} ≤ 5120`, e2 === null && Buffer.byteLength(jsonbText) <= 5120, e2?.message);
}
currentCode = 'feynman';
e = await rejects(() => note({ explanation: D(5001) }));
ok('Feynman también tiene tope', e?.status === 400, e?.message);
currentCode = 'cornell';

// ---- tarjetas y sesiones: no cambian
currentCode = 'active_recall';
e = await rejects(() => createCard(db, 'u', 'T', { question: D(2001), answer: 'a' }));
ok('tarjetas: el tope de 2000 del servidor sigue igual', e?.status === 400 && /2000/.test(e.message));
e = await rejects(() => createCard(db, 'u', 'T', { question: D(2000), answer: D(2000) }));
ok('tarjetas: 2000 + 2000 pasan', e === null, e?.message);

// ---- error de tope que viene de la base de datos
const dbErr = { code: '54000', message: 'Llegaste al límite de 3000 tareas. Borra alguna para crear más.' };
const mapped = fromSupabase(dbErr);
ok('54000 → 422 con el mensaje de la base tal cual', mapped instanceof HttpError && mapped.status === 422 && mapped.message === dbErr.message, JSON.stringify(mapped));
ok('unwrap lo lanza igual', await rejects(async () => unwrap({ data: null, error: dbErr })).then((x) => x?.status === 422));
for (const [code, status] of [['PGRST116', 404], ['22P02', 400], ['23503', 400], ['23505', 409], ['23514', 400], ['42501', 403], ['XX000', 500]]) {
  ok(`${code} sigue → ${status} (sin cambios)`, fromSupabase({ code, message: 'm' }).status === status);
}
ok('un error 500 desconocido no se confunde con el tope', fromSupabase({ code: '54001', message: 'otra cosa' }).status === 500);
nextError = dbErr;
e = await rejects(() => createTask(db, 'u', { title: 't' }));
ok('crear tarea con la base llena de tareas → 422 con el mensaje', e?.status === 422 && /3000 tareas/.test(e.message), e?.message);
nextError = null;

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
