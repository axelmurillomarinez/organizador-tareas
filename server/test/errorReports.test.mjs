// Pruebas de «Reportar un error» (servicio y ruta, con una base de datos y un Express simulados).
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-errrep');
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
writeFileSync(`${TMP}/node_modules/@supabase/supabase-js/index.js`, `
globalThis.__getUserCalls = 0;
export function createClient() { return { auth: { getUser: async () => { globalThis.__getUserCalls++; return { data: { user: { id: 'u1' } }, error: null }; } } }; }
`);
cpSync(`${ROOT}/server/src`, `${TMP}/src`, { recursive: true });
process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';

const svc = await import(url(`${TMP}/src/services/errorReports.service.js`));
const router = (await import(url(`${TMP}/src/routes/errorReports.js`))).default;
const indexRouter = (await import(url(`${TMP}/src/routes/index.js`))).default;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
function mockDb(responses = {}) {
  const calls = [];
  return { calls, async rpc(name, args) { calls.push([name, args]); return responses[name] ?? { data: null, error: null }; } };
}
const data = (value) => ({ data: value, error: null });

{
  const db = mockDb({ submit_error_report: data({ ok: true }) });
  const r = await svc.submitErrorReport(db, { message: 'No carga la pantalla', screen: '#/tasks/1' });
  ok('guarda: llama a submit_error_report con el texto y la pantalla', JSON.stringify(db.calls) === JSON.stringify([['submit_error_report', { p_message: 'No carga la pantalla', p_screen: '#/tasks/1' }]]), JSON.stringify(db.calls));
  ok('guarda: responde { ok: true }', JSON.stringify(r) === '{"ok":true}');
  const db2 = mockDb({ submit_error_report: data({ ok: true }) });
  await svc.submitErrorReport(db2, { message: 'x' });
  ok('la pantalla es opcional (null)', db2.calls[0][1].p_screen === null);
}
for (const [label, body] of [
  ['sin cuerpo', undefined], ['texto vacío', { message: '' }], ['solo espacios', { message: '   \n ' }],
  ['texto que no es string', { message: 5 }], ['texto enorme', { message: 'a'.repeat(2001) }],
  ['pantalla que no es string', { message: 'x', screen: 5 }], ['pantalla enorme', { message: 'x', screen: 'p'.repeat(301) }],
]) {
  const db = mockDb({ submit_error_report: data({ ok: true }) });
  const o = await outcome(() => svc.submitErrorReport(db, body));
  ok(`rechaza ${label} con 400 y sin llamar a la base`, o.status === 400 && db.calls.length === 0, JSON.stringify(o));
}
{
  // El servidor deja pasar hasta 2000 (la base cuenta sin espacios ni \r y decide); la base dice la última palabra
  const o = await outcome(() => svc.submitErrorReport(mockDb({ submit_error_report: data({ ok: false, reason: 'bad_message' }) }), { message: 'a'.repeat(1001) }));
  ok('bad_message de la base → 400 con mensaje en español', o.status === 400 && /1000/.test(o.message), JSON.stringify(o));
  const t = await outcome(() => svc.submitErrorReport(mockDb({ submit_error_report: data({ ok: false, reason: 'too_many_reports' }) }), { message: 'x' }));
  ok('too_many_reports → 409 con «5 reportes» (no 429: el cliente lo traduciría a «espera unos segundos»)', t.status === 409 && /5 reportes/.test(t.message), JSON.stringify(t));
  const s = await outcome(() => svc.submitErrorReport(mockDb({ submit_error_report: { data: null, error: { code: '28000', message: 'not_authenticated' } } }), { message: 'x' }));
  ok('sesión inválida → 401', s.status === 401, JSON.stringify(s));
}
{
  const route = router.routes.find((r) => r.method === 'POST' && r.path === '/');
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await route.handlers.at(-1)({ db: mockDb({ submit_error_report: data({ ok: true }) }), body: { message: 'hola' } }, res);
  ok('POST /error-reports responde 201 { ok: true }', res.statusCode === 201 && res.body?.ok === true, JSON.stringify(res));
  const uses = indexRouter.routes.filter((r) => r.method === 'USE').map((r) => r.args[0]);
  const iAuth = indexRouter.routes.findIndex((r) => r.method === 'USE' && typeof r.args[0] === 'function' && r.args.length === 1);
  const iRep = indexRouter.routes.findIndex((r) => r.method === 'USE' && r.args[0] === '/error-reports');
  ok('/api/error-reports está montado y detrás de la sesión (requireAuth)', uses.includes('/error-reports') && iAuth !== -1 && iRep > iAuth, JSON.stringify(uses));
}

console.log(`\n${pass}/${pass + fail} comprobaciones correctas`);
process.exit(fail ? 1 : 0);
