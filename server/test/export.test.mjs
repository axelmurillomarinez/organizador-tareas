// Pruebas de «Descargar mis datos» en Node: servicio paginado, ruta y reglas de privacidad (base y Express simulados).
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-export');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(`${TMP}/node_modules/express`, { recursive: true });
mkdirSync(`${TMP}/node_modules/dotenv`, { recursive: true });
mkdirSync(`${TMP}/node_modules/cors`, { recursive: true });
mkdirSync(`${TMP}/node_modules/@supabase/supabase-js`, { recursive: true });
for (const [name, main] of [['express', 'index.js'], ['dotenv', 'config.js'], ['cors', 'index.js'], ['@supabase/supabase-js', 'index.js']]) {
  writeFileSync(`${TMP}/node_modules/${name}/package.json`, JSON.stringify({ name, type: 'module', main, exports: name === 'dotenv' ? { './config': './config.js' } : { '.': `./${main}` } }));
}
writeFileSync(`${TMP}/node_modules/express/index.js`, `
export function Router() {
  const routes = [];
  const router = { routes };
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) router[m] = (path, ...handlers) => routes.push({ method: m.toUpperCase(), path, handlers });
  router.use = (...args) => routes.push({ method: 'USE', args });
  return router;
}
export default function express() {}
express.raw = () => () => {}; express.json = () => () => {}; express.static = () => () => {};
`);
writeFileSync(`${TMP}/node_modules/dotenv/config.js`, '');
writeFileSync(`${TMP}/node_modules/cors/index.js`, 'export default () => () => {};');
writeFileSync(`${TMP}/node_modules/@supabase/supabase-js/index.js`, 'export function createClient() { return { auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } }; }');
cpSync(`${ROOT}/server/src`, `${TMP}/src`, { recursive: true });
process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';

const { exportMyData, PAGE_SIZE } = await import(url(`${TMP}/src/services/export.service.js`));
const accountRouter = (await import(url(`${TMP}/src/routes/account.js`))).default;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');

const U = 'user-1';
const user = { id: U, email: 'ana@ejemplo.com', created_at: '2026-01-05T10:00:00Z' };
const TECHS = [{ id: 1, code: 'pomodoro' }, { id: 2, code: 'cornell' }, { id: 3, code: 'feynman' }, { id: 4, code: 'active_recall' }];
const pad = (n) => String(n).padStart(6, '0');
const makeRows = (n, make) => Array.from({ length: n }, (_, i) => make(i));

// Base simulada: cada consulta se anota y responde con la porción pedida con .range(). Nunca devuelve más de PAGE_SIZE
// filas por consulta (como Supabase). Con ignoreRange devuelve siempre la primera página (servidor roto).
function mockDb({ tables = {}, online = { enabled: false }, errors = {}, ignoreRange = false } = {}) {
  const calls = [];
  const db = {
    calls,
    async rpc(name) {
      calls.push(['rpc', name]);
      return { data: online, error: null };
    },
    from(table) {
      const q = { table, eq: [], order: [], range: null, fields: null };
      calls.push(['from', table]);
      const result = () => {
        if (errors[table]) return { data: null, error: errors[table] };
        if (table === 'study_techniques') return { data: TECHS, error: null };
        let rows = tables[table] ?? [];
        if (table === 'public_profiles') return { data: null, error: null };
        if (q.range && !ignoreRange) rows = rows.slice(q.range[0], q.range[1] + 1);
        else if (q.range) rows = rows.slice(0, PAGE_SIZE);
        return { data: rows.slice(0, PAGE_SIZE), error: null };
      };
      const b = {
        select(fields) { q.fields = fields; return b; },
        eq(k, v) { q.eq.push([k, v]); return b; },
        order(col, opts) { q.order.push([col, opts?.ascending]); return b; },
        range(a, z) { q.range = [a, z]; calls.push(['range', table, a, z]); return b; },
        maybeSingle: async () => (table === 'public_profiles' ? { data: { nickname: 'Ana', avatar: 'zorro' }, error: null } : { data: { task_view: 'difficulty', difficulty_order: 'asc' }, error: null }),
        then(resolve, reject) { calls.push(['query', table, q]); return Promise.resolve(result()).then(resolve, reject); },
      };
      return b;
    },
  };
  return db;
}
const task = (i) => ({ id: `t${pad(i)}`, title: `Tarea ${i}`, description: i % 2 ? 'desc' : null, due_date: null, start_at: null, end_at: null, status: 'pending', technique_id: (i % 4) + 1, difficulty: null, completed_at: null, verified_at: null, created_at: `2026-02-01T00:00:${pad(i)}Z` });
const queriesOf = (db, table) => db.calls.filter((c) => c[0] === 'query' && c[1] === table).map((c) => c[2]);
const rangesOf = (db, table) => db.calls.filter((c) => c[0] === 'range' && c[1] === table).map((c) => [c[2], c[3]]);

// ---------------------------------------------------------------- paginación
{
  const db = mockDb({ tables: { tasks: makeRows(2500, task) } });
  const out = await exportMyData(db, user);
  ok('2500 tareas salen completas (la base solo da 1000 por consulta)', out.tasks.length === 2500, String(out.tasks.length));
  ok('lee tres páginas: 0-999, 1000-1999 y 2000-2999', JSON.stringify(rangesOf(db, 'tasks')) === JSON.stringify([[0, 999], [1000, 1999], [2000, 2999]]), JSON.stringify(rangesOf(db, 'tasks')));
  ok('no repite ni salta filas (ids únicos y en orden)', new Set(out.tasks.map((t) => t.id)).size === 2500 && out.tasks.every((t, i) => t.id === `t${pad(i)}`));
  ok('PAGE_SIZE es 1000 (el tope por defecto de Supabase)', PAGE_SIZE === 1000);
}
{
  const db = mockDb({ tables: { pomodoro_sessions: makeRows(1000, (i) => ({ id: `s${pad(i)}`, task_id: 't', kind: 'focus', duration_min: 25, started_at: 'x', finished_at: null })) } });
  const out = await exportMyData(db, user);
  ok('justo 1000 filas: pide una segunda página (vacía) para saber que no hay más', out.pomodoro_sessions.length === 1000 && rangesOf(db, 'pomodoro_sessions').length === 2, JSON.stringify(rangesOf(db, 'pomodoro_sessions')));
}
{
  const db = mockDb({ tables: { tasks: makeRows(1000, task) }, ignoreRange: true });
  const r = await outcome(() => exportMyData(db, user));
  ok('si el servidor ignora el rango no se cicla: se detiene con un 500', r.status === 500 && /demasiados/.test(r.message) && rangesOf(db, 'tasks').length === 100, JSON.stringify({ r, n: rangesOf(db, 'tasks').length }));
}
{
  const db = mockDb();
  const out = await exportMyData(db, user);
  ok('una cuenta vacía da listas vacías (no null)', ['tasks', 'study_notes', 'recall_cards', 'pomodoro_sessions'].every((k) => Array.isArray(out[k]) && out[k].length === 0));
}

// ---------------------------------------------------------------- solo datos propios
{
  const db = mockDb({ tables: { tasks: makeRows(3, task) } });
  await exportMyData(db, user);
  const tables = [...new Set(db.calls.filter((c) => c[0] === 'from').map((c) => c[1]))].sort();
  ok('solo consulta tablas propias (nada de amigos, grupos, bloqueos, invitaciones ni reportes)', JSON.stringify(tables) === JSON.stringify(['activity_days', 'pomodoro_sessions', 'public_profiles', 'profiles', 'recall_cards', 'study_notes', 'study_techniques', 'subjects', 'task_steps', 'tasks'].sort()), JSON.stringify(tables));
  const owned = ['tasks', 'study_notes', 'recall_cards', 'pomodoro_sessions'].every((t) => queriesOf(db, t).every((q) => q.eq.some(([k, v]) => k === 'user_id' && v === U)));
  ok('cada consulta filtra por user_id (además del RLS)', owned);
  ok('el orden es fijo: fecha y luego id (para que las páginas no se mezclen)', queriesOf(db, 'tasks').every((q) => q.order.length === 2 && q.order[0][0] === 'created_at' && q.order[1][0] === 'id' && q.order.every((o) => o[1] === true)));
  const col = { tasks: 'created_at', study_notes: 'updated_at', recall_cards: 'created_at', pomodoro_sessions: 'started_at' };
  ok('cada tabla se ordena por su propia fecha y luego por id', Object.entries(col).every(([t, c]) => queriesOf(db, t).every((q) => q.order.length === 2 && q.order[0][0] === c && q.order[1][0] === 'id' && q.order.every((o) => o[1] === true))));
  const src = read('server/src/services/export.service.js');
  ok('el servicio no menciona tablas de otras personas ni display_name', !/friendships|user_blocks|user_reports|friend_invite|study_groups|group_members|display_name/.test(src));
}

// ---------------------------------------------------------------- contenido
{
  const notes = [{ id: 'n1', task_id: 't000001', technique_id: 2, content: { cues: 'a' }, updated_at: 'x' }, { id: 'n2', task_id: 't000002', technique_id: 99, content: {}, updated_at: 'y' }];
  const cards = [{ id: 'c1', task_id: 't000001', question: 'q', answer: 'a', created_at: 'x' }];
  const db = mockDb({ tables: { tasks: makeRows(4, task), study_notes: notes, recall_cards: cards }, online: { enabled: true, friend_code: 'ABCD2345', age_declared: 13, notice_version: 3, show_in_rankings: false } });
  const out = await exportMyData(db, user);
  ok('la técnica sale con su código y no con el número interno', out.tasks[0].technique === 'pomodoro' && out.tasks[1].technique === 'cornell' && out.tasks.every((t) => !('technique_id' in t)) && out.study_notes.every((n) => !('technique_id' in n)), JSON.stringify(out.tasks.slice(0, 2)));
  ok('una técnica desconocida queda en null', out.study_notes[1].technique === null && out.study_notes[0].technique === 'cornell');
  ok('trae tareas, notas, tarjetas y sesiones con sus campos', out.recall_cards[0].question === 'q' && out.study_notes[0].content.cues === 'a' && out.tasks[1].title === 'Tarea 1');
  ok('trae el correo y la fecha de registro de quien descarga', out.account.email === 'ana@ejemplo.com' && out.account.created_at === '2026-01-05T10:00:00Z');
  ok('trae apodo, avatar y preferencias', out.profile.nickname === 'Ana' && out.profile.avatar === 'zorro' && out.preferences.task_view === 'difficulty');
  ok('modo online activo: código de amigo, edad y aviso', out.online.enabled === true && out.online.friend_code === 'ABCD2345' && out.online.age_declared === 13 && out.online.notice_version === 3 && out.online.show_in_rankings === false, JSON.stringify(out.online));
  ok('dice qué no incluye y no trae listas de amigos ni de grupos', /no se incluyen/.test(out.not_included) && !('friends' in out) && !('groups' in out));
  ok('el archivo se reconoce como esta app y no como una copia del modo sin cuenta', out.app === 'organizador-tareas-datos' && /^\d{4}-\d{2}-\d{2}T/.test(out.exported_at));
  ok('no hay display_name en ninguna parte del resultado', !/display_name/.test(JSON.stringify(out)));
}
{
  const db = mockDb({ online: { enabled: false, friend_code: 'ZZZZ2222' } });
  const out = await exportMyData(db, { id: U });
  ok('modo online apagado: no sale el código de amigo', out.online.enabled === false && out.online.friend_code === null, JSON.stringify(out.online));
  ok('sin correo ni fecha de registro: null, no undefined ni error', out.account.email === null && out.account.created_at === null);
}

// ---------------------------------------------------------------- errores
for (const [code, status] of [['42501', 403], ['XX000', 500]]) {
  const db = mockDb({ errors: { recall_cards: { code, message: 'boom' } } });
  const r = await outcome(() => exportMyData(db, user));
  ok(`si una tabla falla (${code}) no se entrega un archivo a medias: error ${status}`, r.status === status, JSON.stringify(r));
}

// ---------------------------------------------------------------- ruta
{
  const route = accountRouter.routes.find((r) => r.method === 'GET' && r.path === '/export');
  ok('existe GET /export en /api/account', Boolean(route));
  const headers = {}; let body;
  const res = { set(k, v) { headers[k] = v; return this; }, json(b) { body = b; return this; } };
  await route.handlers[0]({ db: mockDb({ tables: { tasks: makeRows(2, task) } }), user }, res);
  ok('responde el archivo con Cache-Control: no-store (lleva el correo)', headers['Cache-Control'] === 'no-store' && body.app === 'organizador-tareas-datos' && body.tasks.length === 2, JSON.stringify(headers));
  const index = read('server/src/routes/index.js');
  ok('/account queda detrás de requireAuth y del tope por persona', index.indexOf('router.use(requireAuth)') < index.indexOf("router.use('/account'") && index.indexOf('router.use(limitPerUser)') < index.indexOf("router.use('/account'"));
  ok('no se agregó ninguna ruta de exportación pública', !/router\.get\('\/export'/.test(index));
}

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
