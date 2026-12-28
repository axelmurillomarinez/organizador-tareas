// Fase 13 (estudiar mejor): «Mi semana», «estudiando ahora», meta de la semana, descarga de datos, aviso v7 y los
// módulos puros del cliente (agregar rápido, .ics, plan de examen, importar, semana y racha), con una base de datos y
// un Express simulados.
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-fase13');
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


const onlineSvc = await import(url(`${TMP}/src/services/online.service.js`));
const groupsSvc = await import(url(`${TMP}/src/services/groups.service.js`));
const statsSvc = await import(url(`${TMP}/src/services/stats.service.js`));
const exportSvc = await import(url(`${TMP}/src/services/export.service.js`));
const indexRouter = (await import(url(`${TMP}/src/routes/index.js`))).default;
const onlineRouter = (await import(url(`${TMP}/src/routes/online.js`))).default;
const groupsRouter = (await import(url(`${TMP}/src/routes/groups.js`))).default;
const statsRouter = (await import(url(`${TMP}/src/routes/stats.js`))).default;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
const ID = '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d';

function mockDb({ rpcs = {}, tables = {} } = {}) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push([name, args]);
      const r = rpcs[name];
      return typeof r === 'function' ? r(args) : (r ?? { data: null, error: null });
    },
    from(table) {
      const q = {
        then: (res, rej) => Promise.resolve().then(() => {
          calls.push([table, 'select']);
          const h = tables[table];
          return typeof h === 'function' ? h() : (h ?? { data: [], error: null });
        }).then(res, rej),
      };
      for (const m of ['select', 'eq', 'order', 'range']) q[m] = () => q;
      q.single = () => q; q.maybeSingle = () => q;
      return q;
    },
  };
}
const data = (d) => ({ data: d, error: null });
const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const hit = async (router, method, path, req) => { const r = router.routes.find((x) => x.method === method && x.path === path); const out = res(); await r.handlers.at(-1)(req, out); return out; };

// ---------------------------------------------------------------- «estudiando ahora»
{
  ok('aviso: el servidor pide la versión 7', onlineSvc.NOTICE_VERSION === 7);
  const vis = (body, rpcResult) => outcome(() => onlineSvc.setShowStudying(mockDb({ rpcs: { set_show_studying: data(rpcResult ?? { ok: true, enabled: true, show_studying: true, show_in_rankings: true }) } }), body));
  for (const bad of [undefined, {}, { visible: 'true' }, { visible: 1 }, { visible: null }]) {
    const db = mockDb(); const r = await outcome(() => onlineSvc.setShowStudying(db, bad));
    ok(`set_show_studying ${JSON.stringify(bad)} → 400 sin llamar a la base`, r.status === 400 && /estudias/.test(r.message) && db.calls.length === 0, JSON.stringify(r));
  }
  const on = await vis({ visible: true });
  ok('set_show_studying: responde el estado del modo online con show_studying', on.value?.show_studying === true && on.value?.enabled === true, JSON.stringify(on));
  for (const [reason, status] of [['online_off', 409], ['notice_required', 400]]) {
    const r = await vis({ visible: true }, { ok: false, reason });
    ok(`set_show_studying: ${reason} → ${status}`, r.status === status, JSON.stringify(r));
  }
  const db = mockDb({ rpcs: { set_show_studying: data({ ok: true }) } });
  await onlineSvc.setShowStudying(db, { visible: false, p_visible: true, user_id: 'x' });
  ok('set_show_studying: manda solo p_visible', JSON.stringify(db.calls) === JSON.stringify([['set_show_studying', { p_visible: false }]]), JSON.stringify(db.calls));

  for (const bad of [undefined, {}, { minutes: -1 }, { minutes: 61 }, { minutes: 1.5 }, { minutes: '5' }, { minutes: null }, { minutes: NaN }, { minutes: Infinity }]) {
    const d = mockDb(); const r = await outcome(() => onlineSvc.setStudying(d, bad));
    ok(`set_studying ${JSON.stringify(bad)} → 400 sin llamar a la base`, r.status === 400 && /minutos/.test(r.message) && d.calls.length === 0, JSON.stringify(r));
  }
  for (const minutes of [0, 1, 25, 60]) {
    const d = mockDb({ rpcs: { set_studying: data({ ok: true, active: minutes > 0 }) } });
    const r = await onlineSvc.setStudying(d, { minutes });
    ok(`set_studying ${minutes}: manda p_minutes y responde active`, JSON.stringify(d.calls) === JSON.stringify([['set_studying', { p_minutes: minutes }]]) && r.active === (minutes > 0), JSON.stringify([d.calls, r]));
  }
  const inactive = await onlineSvc.setStudying(mockDb({ rpcs: { set_studying: data({ ok: true, active: false }) } }), { minutes: 25 });
  ok('set_studying sin activar: responde active=false sin error', inactive.active === false);

  const studying = await onlineSvc.getFriendsStudying(mockDb({ rpcs: { friends_studying: data({ ok: true, joined: true, rows: [
    { nickname: 'Zoe', avatar: 'zorro', photo: null, user_id: 'SECRETO', studying_until: '2030-01-01' },
    { nickname: null, avatar: null, photo: null },
    { nickname: 'ana', avatar: 'gato', photo: 'p1' },
  ] }) } }));
  ok('estudiando ahora: orden alfabético (sin apodo al final) y avatar por omisión', JSON.stringify(studying.rows.map((r) => r.nickname)) === JSON.stringify(['ana', 'Zoe', null]) && studying.rows[2].avatar != null && studying.joined === true, JSON.stringify(studying));
  ok('estudiando ahora: solo apodo, avatar y foto (nada de ids ni fechas)', studying.rows.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(['avatar', 'nickname', 'photo'])) && !/SECRETO|studying_until|2030/.test(JSON.stringify(studying)), JSON.stringify(studying));
  const none = await onlineSvc.getFriendsStudying(mockDb({ rpcs: { friends_studying: data({ ok: true, joined: false, rows: [{ nickname: 'X', avatar: 'a' }] }) } }));
  ok('sin activar la función: joined=false y ninguna fila aunque la base mandara filas', none.joined === false && none.rows.length === 0, JSON.stringify(none));
  const off = await outcome(() => onlineSvc.getFriendsStudying(mockDb({ rpcs: { friends_studying: data({ ok: false, reason: 'online_off' }) } })));
  ok('estudiando ahora sin modo online → 409', off.status === 409, JSON.stringify(off));
  const st = await onlineSvc.getOnlineState(mockDb({ rpcs: { online_state: data({ enabled: true, show_in_rankings: true, show_studying: true, notice_version: 7, age_declared: 13, friend_code: 'ABCD2345' }) } }));
  ok('estado: incluye show_studying', st.show_studying === true);
  const st2 = await onlineSvc.getOnlineState(mockDb({ rpcs: { online_state: data({ enabled: true }) } }));
  ok('estado: show_studying es false si la base no lo manda', st2.show_studying === false);

  const r1 = await hit(onlineRouter, 'GET', '/studying', { db: mockDb({ rpcs: { friends_studying: data({ ok: true, joined: true, rows: [] }) } }) });
  const r2 = await hit(onlineRouter, 'PUT', '/studying/visibility', { db: mockDb({ rpcs: { set_show_studying: data({ ok: true, show_studying: true }) } }), body: { visible: true } });
  const r3 = await hit(onlineRouter, 'PUT', '/studying', { db: mockDb({ rpcs: { set_studying: data({ ok: true, active: true }) } }), body: { minutes: 25 } });
  ok('rutas de estudiando ahora responden 200', r1.statusCode === 200 && r2.statusCode === 200 && r3.statusCode === 200 && r3.body.active === true, JSON.stringify([r1.body, r2.body, r3.body]));
}

// ---------------------------------------------------------------- meta de la semana
{
  const goalDb = (result) => mockDb({ rpcs: { class_weekly_goal: data(result) } });
  const g = await groupsSvc.getWeeklyGoal(goalDb({ ok: true, available: true, people: 4, per_person: 3, goal: 12, done: 5, week_start: '2026-12-28', user_ids: ['x'], names: ['x'] }), ID);
  ok('meta: solo totales (nada más aunque la base mande más)', JSON.stringify(g) === JSON.stringify({ available: true, people: 4, per_person: 3, goal: 12, done: 5, week_start: '2026-12-28' }), JSON.stringify(g));
  const n = await groupsSvc.getWeeklyGoal(goalDb({ ok: true, available: false, people: 2, done: 1 }), ID);
  ok('meta: no disponible → ni siquiera cuántos son', JSON.stringify(n) === JSON.stringify({ available: false }), JSON.stringify(n));
  const bad = await outcome(() => groupsSvc.getWeeklyGoal(mockDb(), 'no-es-id'));
  ok('meta: id inválido → 400', bad.status === 400, JSON.stringify(bad));
  for (const [reason, status] of [['not_found', 404], ['online_off', 409]]) {
    const r = await outcome(() => groupsSvc.getWeeklyGoal(goalDb({ ok: false, reason }), ID));
    ok(`meta: ${reason} → ${status}`, r.status === status, JSON.stringify(r));
  }
  const db = goalDb({ ok: true, available: false });
  await groupsSvc.getWeeklyGoal(db, ID);
  ok('meta: manda solo p_group_id', JSON.stringify(db.calls) === JSON.stringify([['class_weekly_goal', { p_group_id: ID }]]), JSON.stringify(db.calls));
  const r = await hit(groupsRouter, 'GET', '/:id/goal', { db: goalDb({ ok: true, available: false }), params: { id: ID } });
  ok('GET /groups/:id/goal responde', r.statusCode === 200 && r.body.available === false);
}

// ---------------------------------------------------------------- Mi semana
{
  const week = { week_start: '2026-12-28', days: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${28 + i > 31 ? '0' + (i - 3) : 28 + i}`, focus_min: i * 5, tasks_done: i % 2, extra: 'x' })), top_subject: { name: 'Mate', focus_min: 50, tasks_done: 1, id: 'secreto' }, active_days: ['2026-12-28'], user_id: 'secreto' };
  const w = await statsSvc.getWeekSummary(mockDb({ rpcs: { week_summary: data(week) } }));
  ok('semana: 7 días con minutos y tareas (sin campos extra)', w.days.length === 7 && w.days.every((d) => JSON.stringify(Object.keys(d)) === JSON.stringify(['day', 'focus_min', 'tasks_done'])) && w.days[2].focus_min === 10, JSON.stringify(w));
  ok('semana: materia con más estudio sin ids y días activos', JSON.stringify(w.top_subject) === JSON.stringify({ name: 'Mate', focus_min: 50, tasks_done: 1 }) && JSON.stringify(w.active_days) === '["2026-12-28"]' && !/secreto/.test(JSON.stringify(w)), JSON.stringify(w));
  const w2 = await statsSvc.getWeekSummary(mockDb({ rpcs: { week_summary: data({ week_start: '2026-12-28', days: [], top_subject: null }) } }));
  ok('semana: sin materia ni días activos', w2.top_subject === null && Array.isArray(w2.active_days) && w2.active_days.length === 0);
  const sr = await hit(statsRouter, 'GET', '/week', { db: mockDb({ rpcs: { week_summary: data(week) } }), user: { id: 'u1' } });
  ok('GET /stats/week responde 200', sr.statusCode === 200 && sr.body.days.length === 7);
  ok('/api/stats está montada con sesión', indexRouter.routes.some((r) => r.method === 'USE' && r.args[0] === '/stats'));
  const down = await outcome(() => statsSvc.getWeekSummary(mockDb({ rpcs: { week_summary: { data: null, error: { code: '28000', message: 'x' } } } })));
  ok('semana: sesión inválida → 401', down.status === 401, JSON.stringify(down));
}

// ---------------------------------------------------------------- descargar mis datos
{
  const pageRows = (n, mk) => Array.from({ length: n }, (_, i) => mk(i));
  const tables = {
    tasks: () => data([]), study_notes: () => data([]), recall_cards: () => data([]), pomodoro_sessions: () => data([]),
    subjects: () => data([]), task_steps: () => data([]), profiles: () => data({ display_name: 'x' }), public_profiles: () => data({ nickname: 'n', avatar: 'zorro' }),
    study_techniques: () => data([]),
    activity_days: () => data([{ day: '2026-12-01' }, { day: '2026-12-03' }]),
  };
  const out = await exportSvc.exportMyData(mockDb({ tables, rpcs: {
    online_state: data({ enabled: true, friend_code: 'ABCD2345', age_declared: 13, notice_version: 7, show_in_rankings: true, show_studying: true }),
    list_quizzes: data({ quizzes: [] }),
  } }), { id: 'u1', email: 'a@b.c', created_at: 'x' });
  ok('descargar datos: incluye los días de estudio como lista de fechas', JSON.stringify(out.study_days) === '["2026-12-01","2026-12-03"]', JSON.stringify(out.study_days));
  ok('descargar datos: incluye show_studying en online', out.online.show_studying === true);
  // más de 1000 días (casi 3 años) se leen por páginas
  let page = 0;
  const big = await exportSvc.exportMyData(mockDb({ tables: { ...tables, activity_days: () => { page += 1; return data(page === 1 ? pageRows(exportSvc.PAGE_SIZE, (i) => ({ day: `d${i}` })) : [{ day: 'ultimo' }]); } }, rpcs: { online_state: data({ enabled: false }), list_quizzes: data({ quizzes: [] }) } }), { id: 'u1' });
  ok('descargar datos: los días se leen por páginas (1000 + 1)', big.study_days.length === exportSvc.PAGE_SIZE + 1 && big.study_days.at(-1) === 'ultimo', String(big.study_days.length));
}

// ---------------------------------------------------------------- SQL, aviso y constantes iguales en cliente, servidor y base
{
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
  const schema = read('db/schema.sql');
  const migration = read('server/test/fixtures/migracion-fase-13-estudiar-mejor.sql');
  const notice = read('client/js/privacyNotice.js');
  const num = (re, text) => Number(text.match(re)?.[1]);
  const block = schema.slice(schema.indexOf('-- 13.1 Días de estudio'));
  const mblock = migration.slice(migration.indexOf('-- 13.1 Días de estudio'), migration.indexOf('-- Verificación: todas las filas deben decir true'));
  ok('el bloque de la fase 13 en schema.sql es idéntico al de la migración', block.trim() === mblock.replace(/\n-- -{20,}\s*$/, '').trim(), String(block.length) + ' vs ' + String(mblock.length));
  ok('aviso v7: igual en cliente y servidor, y las 4 funciones de la base piden la 7', num(/export const NOTICE_VERSION = (\d+)/, notice) === 7 && onlineSvc.NOTICE_VERSION === 7 && (block.match(/v_min_notice constant integer := 7;/g) ?? []).length === 4);
  ok('activity_days: solo select para authenticated y regla RLS propia (en schema y migración)', [schema, migration].every((sql) => /grant select on table public\.activity_days to authenticated;/.test(sql) && /revoke all on table public\.activity_days from anon, authenticated;/.test(sql) && /create policy "activity_days_select_own"[\s\S]*?using \(user_id = \(select auth\.uid\(\)\)\)/.test(sql) && !/grant [^;]*(insert|update|delete)[^;]* on table public\.activity_days/.test(sql)));
  ok('las 5 funciones nuevas con REVOKE y GRANT explícitos, y el disparador sin acceso', ['set_show_studying(boolean)', 'set_studying(integer)', 'friends_studying()', 'class_weekly_goal(uuid)', 'week_summary()'].every((f) => schema.includes(`revoke all on function public.${f} from public, anon, authenticated;`) && schema.includes(`grant execute on function public.${f} to authenticated;`)) && schema.includes('revoke all on function public.mark_activity_day() from public, anon, authenticated;'));
  ok('la meta y las rachas usan la hora de Ciudad de México, igual que el ranking', /v_tz constant text := 'America\/Mexico_City'/.test(block) && !/at time zone 'UTC'/.test(block));
  ok('la migración devuelve su tabla de verificación (9 filas)', (migration.match(/union all/g) ?? []).length === 8 && /order by n;\s*$/.test(migration));
  ok('la migración no borra datos de personas', !/\b(delete from|truncate|drop table|drop column)\b/i.test(migration.replace(/--.*$/gm, '')));
  ok('el servidor y el cliente piden 0 a 60 minutos como la base', /p_minutes < 0 or p_minutes > 60/.test(block) && /body\.minutes > 60/.test(read('server/src/services/online.service.js')));
  const sw = read('client/sw.js');
  ok('el service worker no cambió (sigue sin lista de archivos)', /organizador-v1/.test(sw));
}

// ---------------------------------------------------------------- agregar rápido (fechas escritas)
const C = (f) => import(url(`${ROOT}/client/js/${f}`));
{
  const { parseQuick } = await C('quickAdd.js');
  const now = new Date(2026, 11, 28, 15, 0); // lunes 28 de diciembre de 2026
  const q = (t) => parseQuick(t, now);
  const cases = [
    ['Estudiar mate mañana', 'Estudiar mate', '2026-12-29'],
    ['mañana estudiar mate', 'estudiar mate', '2026-12-29'],
    ['Estudiar mate MAÑANA', 'Estudiar mate', '2026-12-29'],
    ['Estudiar mate manana', 'Estudiar mate', '2026-12-29'],
    ['Fiesta pasado mañana', 'Fiesta', '2026-12-30'],
    ['Hoy hacer tarea', 'hacer tarea', '2026-12-28'],
    ['Hacer tarea hoy', 'Hacer tarea', '2026-12-28'],
    ['Examen de física el viernes', 'Examen de física', '2027-01-01'],
    ['Examen de física para el viernes', 'Examen de física', '2027-01-01'],
    ['Examen de física este viernes', 'Examen de física', '2027-01-01'],
    ['Capítulo 4 lunes', 'Capítulo 4', '2027-01-04'], // hoy es lunes: el próximo, nunca hoy
    ['Leer sábado', 'Leer', '2027-01-02'],
    ['Leer sabado', 'Leer', '2027-01-02'],
    ['Reunión miércoles', 'Reunión', '2026-12-30'],
    ['Reunión miercoles', 'Reunión', '2026-12-30'],
    ['Entregar ensayo para el 15 de enero', 'Entregar ensayo', '2027-01-15'],
    ['Entregar ensayo 15 enero', 'Entregar ensayo', '2027-01-15'],
    ['Entregar ensayo el 15 de ene', 'Entregar ensayo', '2027-01-15'],
    ['Estudiar 15 de enero de 2028', 'Estudiar', '2028-01-15'],
    ['Estudiar 30 de diciembre', 'Estudiar', '2026-12-30'],
    ['Estudiar 28 de diciembre', 'Estudiar', '2026-12-28'], // hoy mismo
    ['Estudiar 27 de diciembre', 'Estudiar', '2027-12-27'], // ya pasó este año: el que viene
    ['tarea 3/01', 'tarea', '2027-01-03'],
    ['tarea 03/01/2027', 'tarea', '2027-01-03'],
    ['examen 5/2/27', 'examen', '2027-02-05'],
    ['Leer en 3 días', 'Leer', '2026-12-31'],
    ['Leer en 1 día', 'Leer', '2026-12-29'],
    ['Leer en 2 semanas', 'Leer', '2027-01-11'],
    ['Leer, mañana', 'Leer', '2026-12-29'],
  ];
  for (const [text, title, date] of cases) {
    const r = q(text);
    ok(`agregar rápido: «${text}»`, r.title === title && r.due_date === date, JSON.stringify(r));
  }
  for (const text of ['Repasar por la mañana', 'Estudiar en la mañana', 'Estudiar de la mañana', '31 de febrero estudio', 'tarea 31/02', 'tarea 32/01', 'tarea 0/5', 'Leer en 400 días', 'Leer en 0 días', 'Estudiar mate', 'Mañanero', 'Lunesco', 'a1/2b', '']) {
    const r = q(text);
    ok(`agregar rápido sin fecha: «${text}»`, r.due_date === null && r.matched === null && r.title === text.trim(), JSON.stringify(r));
  }
  ok('agregar rápido: solo la fecha deja el título vacío', q('mañana').title === '' && q('el viernes').title === '' && q('para el 15 de enero').title === '');
  ok('agregar rápido: una fecha en medio del título', q('Estudiar mañana mate').title === 'Estudiar mate');
  ok('agregar rápido: gana la última fecha escrita', q('Tema 15/01 estudiar para mañana').due_date === '2026-12-29');
  ok('agregar rápido: no confunde «mañana» dentro de «pasado mañana»', q('Fiesta pasado mañana').due_date === '2026-12-30');
  ok('agregar rápido: devuelve lo que entendió como fecha', q('Leer en 3 días').matched === 'en 3 días' && q('Leer el viernes').matched === 'viernes');
  ok('agregar rápido: sin texto o con texto raro no falla', q(undefined).title === '' && q(null).due_date === null && q('   ').title === '' && q('💥💥 mañana').title === '💥💥');
  // fin de año y bisiesto
  const dec31 = new Date(2026, 11, 31);
  ok('agregar rápido: mañana el 31 de diciembre es 1 de enero', parseQuick('x mañana', dec31).due_date === '2027-01-01');
  ok('agregar rápido: 29 de febrero solo existe en año bisiesto', parseQuick('x 29/02/2028', now).due_date === '2028-02-29' && parseQuick('x 29/02/2027', now).due_date === null && parseQuick('x 29 de febrero', now).due_date === '2028-02-29');
  const jsSource = (await import('node:fs')).readFileSync(`${ROOT}/client/js/quickAdd.js`, 'utf8');
  ok('agregar rápido: sin lookbehind (los iPhone con Safari viejo no podrían cargar la app)', !/\(\?<[=!]/.test(jsSource));
}

// ---------------------------------------------------------------- archivo .ics
{
  const { buildIcs, fold, icsFileName } = await C('ics.js');
  const now = new Date(Date.UTC(2026, 11, 28, 18, 30, 5));
  const tasks = [
    { id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Estudiar mate, tema 3; examen', description: 'Línea 1\nLínea 2 con \\ barra', due_date: '2027-01-15', start_at: null, end_at: null },
    { id: 'aaaaaaaa-0000-0000-0000-000000000002', title: 'Entrega', due_date: '2027-01-10', start_at: '2027-01-10T15:00:00.000Z', end_at: '2027-01-10T16:30:00.000Z' },
    { id: 'aaaaaaaa-0000-0000-0000-000000000003', title: 'Solo hora límite', due_date: '2027-01-11', start_at: null, end_at: '2027-01-11T20:00:00.000Z' },
    { id: 'aaaaaaaa-0000-0000-0000-000000000004', title: 'Sin fecha', due_date: null },
    { id: 'aaaaaaaa-0000-0000-0000-000000000005', title: 'Fin de año', due_date: '2026-12-31' },
  ];
  const { text, count } = buildIcs(tasks, now);
  const physical = text.split('\r\n');
  ok('ics: 4 eventos (la tarea sin fecha se salta)', count === 4 && (text.match(/BEGIN:VEVENT/g) ?? []).length === 4);
  ok('ics: líneas con CRLF, termina con salto y nunca LF suelto', text.endsWith('\r\n') && !/[^\r]\n/.test(text));
  ok('ics: cada línea mide máximo 75 bytes', physical.every((l) => Buffer.byteLength(l) <= 75), physical.filter((l) => Buffer.byteLength(l) > 75)[0]);
  const logical = text.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
  ok('ics: empieza y termina bien, BEGIN/END balanceados', logical[0] === 'BEGIN:VCALENDAR' && logical.at(-1) === 'END:VCALENDAR' && logical.includes('VERSION:2.0') && logical.some((l) => l.startsWith('PRODID:')));
  const depth = logical.reduce((acc, l) => { if (l.startsWith('BEGIN:')) acc.push(l.slice(6)); if (l.startsWith('END:')) { if (acc.pop() !== l.slice(4)) acc.bad = true; } return acc; }, []);
  ok('ics: BEGIN/END anidados correctamente', depth.length === 0 && !depth.bad);
  ok('ics: DTSTAMP en UTC', logical.filter((l) => l.startsWith('DTSTAMP:')).every((l) => l === 'DTSTAMP:20261228T183005Z'));
  ok('ics: cada evento tiene UID único', new Set(logical.filter((l) => l.startsWith('UID:'))).size === 4 && logical.includes('UID:aaaaaaaa-0000-0000-0000-000000000001@organizador-tareas'));
  ok('ics: de día completo, DTEND es el día siguiente', logical.includes('DTSTART;VALUE=DATE:20270115') && logical.includes('DTEND;VALUE=DATE:20270116'));
  ok('ics: el 31 de diciembre termina el 1 de enero', logical.includes('DTSTART;VALUE=DATE:20261231') && logical.includes('DTEND;VALUE=DATE:20270101'));
  ok('ics: con horario, DTSTART y DTEND en UTC', logical.includes('DTSTART:20270110T150000Z') && logical.includes('DTEND:20270110T163000Z'));
  ok('ics: solo con hora límite, un solo instante', logical.includes('DTSTART:20270111T200000Z') && logical.filter((l) => l.startsWith('DTEND:20270111')).length === 0);
  ok('ics: escapa coma, punto y coma, barra y saltos de línea', logical.includes('SUMMARY:Estudiar mate\\, tema 3\\; examen') && logical.includes('DESCRIPTION:Línea 1\\nLínea 2 con \\\\ barra'));
  ok('ics: un recordatorio por evento', (text.match(/BEGIN:VALARM/g) ?? []).length === 4 && logical.includes('TRIGGER:-PT6H') && logical.includes('TRIGGER:-PT1H'));
  // línea larga con letras de varios bytes: se parte sin cortar caracteres y al juntarla queda igual
  const long = { id: 'aaaaaaaa-0000-0000-0000-000000000009', title: 'ñandú '.repeat(40) + '🧠 fin', due_date: '2027-01-15' };
  const lt = buildIcs([long], now).text;
  ok('ics: título largo con ñ y emoji se parte sin romper caracteres', lt.split('\r\n').every((l) => Buffer.byteLength(l) <= 75) && lt.replace(/\r\n /g, '').includes(`SUMMARY:${long.title}`) && !lt.includes('�'));
  ok('ics: fold deja igual una línea corta y parte una larga', fold('a'.repeat(75)) === 'a'.repeat(75) && fold('a'.repeat(76)).split('\r\n').length === 2 && fold('a'.repeat(76)).replace('\r\n ', '') === 'a'.repeat(76));
  const evil = buildIcs([{ id: 'x', title: 'Hola\r\nEND:VCALENDAR\r\nBEGIN:VEVENT', description: 'a\u0000b', due_date: '2027-01-15' }], now).text;
  ok('ics: un título con saltos de línea no puede inyectar líneas del calendario', evil.split('\r\n').filter((l) => l === 'END:VCALENDAR').length === 1 && evil.split('\r\n').filter((l) => l === 'BEGIN:VEVENT').length === 1 && !evil.includes('\u0000'));
  ok('ics: sin tareas con fecha, calendario vacío válido', buildIcs([{ id: 'x', title: 'a', due_date: null }], now).count === 0);
  ok('ics: nombre de archivo seguro', icsFileName('Estudiar: mate/física ¡ya!') === 'estudiar-mate-fisica-ya.ics' && icsFileName('???') === 'tarea.ics' && icsFileName('a'.repeat(100)).length <= 44);
}

// ---------------------------------------------------------------- plan de repaso para un examen
{
  const { examPlan, daysBetween, OFFSETS } = await C('examPlan.js');
  const plan = (days, title = 'Examen de mate') => examPlan({ title, due_date: new Date(Date.UTC(2027, 0, 20 + days)).toISOString().slice(0, 10) }, '2027-01-20');
  ok('plan: hoy, mañana o ya pasó → sin plan', plan(0).length === 0 && plan(1).length === 0 && plan(-3).length === 0 && examPlan({ title: 'x', due_date: null }, '2027-01-20').length === 0);
  ok('plan: a 2 días → 2 repasos (hoy y mañana)', JSON.stringify(plan(2).map((t) => t.due_date)) === '["2027-01-20","2027-01-21"]', JSON.stringify(plan(2)));
  ok('plan: a 3 días → 2 repasos', plan(3).length === 2);
  ok('plan: a 4 días → 3 repasos, el más lejano primero', JSON.stringify(plan(4).map((t) => t.due_date)) === '["2027-01-20","2027-01-22","2027-01-23"]', JSON.stringify(plan(4)));
  ok('plan: a 7 días → 4 repasos; a 10 o más → 5', plan(7).length === 4 && plan(10).length === 5 && plan(60).length === 5);
  ok('plan: los títulos se numeran de 1/n a n/n', JSON.stringify(plan(10).map((t) => t.title.slice(0, 11))) === '["Repaso 1/5:","Repaso 2/5:","Repaso 3/5:","Repaso 4/5:","Repaso 5/5:"]' && plan(4)[2].title === 'Repaso 3/3: Examen de mate', JSON.stringify(plan(4)));
  ok('plan: más seguidos al acercarse el examen', (() => { const d = plan(30).map((t) => daysBetween(t.due_date, '2027-02-19')); return JSON.stringify(d) === JSON.stringify([...OFFSETS].reverse()); })());
  ok('plan: ningún repaso cae antes de hoy ni después del examen', [2, 3, 5, 9, 30].every((n) => plan(n).every((t) => t.due_date >= '2027-01-20' && t.due_date < new Date(Date.UTC(2027, 0, 20 + n)).toISOString().slice(0, 10))));
  ok('plan: el título nunca pasa de 200 caracteres', plan(10, 'x'.repeat(200)).every((t) => t.title.length === 200) && plan(10, 'é'.repeat(300)).every((t) => t.title.length <= 200));
  ok('plan: cruza el fin de año y años bisiestos', JSON.stringify(examPlan({ title: 'x', due_date: '2028-03-01' }, '2028-02-27').map((t) => t.due_date)) === '["2028-02-28","2028-02-29"]' && examPlan({ title: 'x', due_date: '2027-01-02' }, '2026-12-30').length === 2);
  ok('plan: daysBetween', daysBetween('2027-01-01', '2027-01-01') === 0 && daysBetween('2026-12-31', '2027-01-01') === 1 && daysBetween('2027-03-01', '2027-02-27') === -2);
}

// ---------------------------------------------------------------- semana y racha
{
  const w = await C('weekStats.js');
  ok('semana: lunes de cada día', w.mondayOf('2026-12-28') === '2026-12-28' && w.mondayOf('2027-01-03') === '2026-12-28' && w.mondayOf('2027-01-04') === '2027-01-04' && w.mondayOf('2026-12-31') === '2026-12-28');
  ok('semana: 7 días de lunes a domingo, cruzando el año', JSON.stringify(w.weekDays('2026-12-28')) === JSON.stringify(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']));
  ok('semana: addDays no se mueve con el horario de verano', w.addDays('2026-04-05', 1) === '2026-04-06' && w.addDays('2026-10-31', 1) === '2026-11-01' && w.addDays('2028-02-28', 1) === '2028-02-29');
  const mon = '2026-12-28';
  const days = (...list) => list;
  ok('semana: días activos de la semana', w.activeInWeek(days('2026-12-28', '2026-12-30', '2027-01-04'), mon) === 2);
  // racha: meta 4 días por semana
  const full = (monday, n = 4) => w.weekDays(monday).slice(0, n);
  const prev = (k) => w.addDays(mon, -7 * k);
  ok('racha: sin actividad → 0', w.streakWeeks([], mon) === 0);
  ok('racha: semana en curso con la meta → 1', w.streakWeeks(full(mon), mon) === 1);
  ok('racha: semana en curso sin la meta no rompe la racha anterior', w.streakWeeks([...full(prev(1)), ...full(prev(2)), ...full(mon, 2)], mon) === 2);
  ok('racha: la semana en curso sumada a las anteriores', w.streakWeeks([...full(mon), ...full(prev(1)), ...full(prev(2))], mon) === 3);
  ok('racha: una semana sin la meta la rompe', w.streakWeeks([...full(mon), ...full(prev(1), 3), ...full(prev(2)), ...full(prev(3))], mon) === 1);
  ok('racha: con 3 días no cuenta y con 4 sí', w.streakWeeks(full(mon, 3), mon) === 0 && w.streakWeeks(full(mon, 4), mon) === 1);
  ok('racha: la semana pasada con meta y la actual vacía → 1', w.streakWeeks(full(prev(1)), mon) === 1);
  ok('racha: hace dos semanas con meta pero la pasada no → 0', w.streakWeeks(full(prev(2)), mon) === 0);
  ok('racha: acepta Set y repite días sin contar doble', w.streakWeeks(new Set(full(mon)), mon) === 1 && w.streakWeeks([...full(mon, 3), ...full(mon, 3)], mon) === 0);
  ok('racha: tope de 52 semanas hacia atrás (no se cuelga)', (() => { const all = []; for (let i = 0; i < 80; i += 1) all.push(...full(prev(i))); return w.streakWeeks(all, mon) === 53; })());
  // modo sin cuenta: arma lo mismo a partir de los datos del dispositivo
  const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0).toISOString();
  const data = {
    tasks: [
      { id: '1', status: 'completed', completed_at: at(2026, 12, 28) },
      { id: '2', status: 'completed', completed_at: at(2026, 12, 28, 18) },
      { id: '3', status: 'pending', completed_at: null },
      { id: '4', status: 'completed', completed_at: at(2026, 12, 20) }, // semana pasada
    ],
    pomodoro_sessions: [
      { kind: 'focus', duration_min: 25, started_at: at(2026, 12, 29), finished_at: at(2026, 12, 29) },
      { kind: 'break', duration_min: 5, started_at: at(2026, 12, 30), finished_at: at(2026, 12, 30) },
      { kind: 'focus', duration_min: 10, started_at: at(2026, 12, 29, 20), finished_at: null },
    ],
    recall_cards: [{ last_reviewed_at: at(2026, 12, 31) }, { last_reviewed_at: null }],
  };
  const lw = w.localWeek(data, new Date(2026, 11, 30, 10, 0));
  ok('sin cuenta: la semana empieza el lunes y tiene 7 días', lw.week_start === '2026-12-28' && lw.days.length === 7 && lw.days[0].day === '2026-12-28' && lw.days[6].day === '2027-01-03');
  ok('sin cuenta: tareas por día y minutos de enfoque (sin descansos)', lw.days[0].tasks_done === 2 && lw.days[1].focus_min === 35 && lw.days[2].focus_min === 0 && lw.days.reduce((n, d) => n + d.tasks_done, 0) === 2, JSON.stringify(lw.days));
  ok('sin cuenta: días con estudio = tareas, enfoque, tarjetas (y de semanas anteriores)', JSON.stringify(lw.active_days) === JSON.stringify(['2026-12-20', '2026-12-28', '2026-12-29', '2026-12-31']), JSON.stringify(lw.active_days));
  ok('sin cuenta: no hay materia con más estudio (las materias necesitan cuenta)', lw.top_subject === null);
  const pr = w.weekProgress(lw);
  ok('progreso: 3 días de 4, meta sin cumplir, sin racha', pr.active === 3 && pr.goal === 4 && pr.met === false && pr.streak === 0, JSON.stringify(pr));
  ok('progreso: meta cumplida con 4 días', w.weekProgress({ week_start: mon, active_days: full(mon) }).met === true && w.weekProgress({ week_start: mon, active_days: full(mon) }).streak === 1);
  const empty = w.localWeek({ tasks: [], pomodoro_sessions: [], recall_cards: [] }, new Date(2026, 11, 28));
  ok('sin cuenta: sin datos todo en cero', empty.days.every((d) => d.focus_min === 0 && d.tasks_done === 0) && empty.active_days.length === 0);
}

// ---------------------------------------------------------------- importar preguntas y tarjetas
{
  const imp = await C('importText.js');
  const r = imp.parseQuestions('Capital de Francia; París | Paris\nEl sol es una estrella; verdadero\nLa luna brilla sola; Falso\n¿Cuánto es 2+2?; 3 | 4 | 5; 2\nFórmula del agua; H2O');
  ok('importar: respuesta corta con varias respuestas válidas', JSON.stringify(r.questions[0]) === JSON.stringify({ kind: 'short', prompt: 'Capital de Francia', answer: ['París', 'Paris'] }), JSON.stringify(r.questions[0]));
  ok('importar: verdadero y falso (con mayúsculas y sin acentos)', r.questions[1].kind === 'true_false' && r.questions[1].answer === true && r.questions[2].answer === false);
  ok('importar: opción múltiple (el número es 1-based y se guarda 0-based)', JSON.stringify(r.questions[3]) === JSON.stringify({ kind: 'choice', prompt: '¿Cuánto es 2+2?', options: ['3', '4', '5'], answer: 1 }), JSON.stringify(r.questions[3]));
  ok('importar: 5 preguntas y ningún error', r.questions.length === 5 && r.errors.length === 0, JSON.stringify(r.errors));
  const tab = imp.parseQuestions('Capital de México\tCDMX\n¿2+2?\t3 | 4\t2\nEs azul\tv\n   \n\n');
  ok('importar: separadas con tabulador (pegado desde Excel), líneas vacías ignoradas', tab.questions.length === 3 && tab.errors.length === 0 && tab.questions[1].answer === 1 && tab.questions[2].kind === 'true_false', JSON.stringify(tab));
  ok('importar: CRLF de Windows', imp.parseQuestions('a; b\r\nc; d\r\n').questions.length === 2);
  const bad = imp.parseQuestions(['solo pregunta', '; sin pregunta', 'p; ', 'p; a | b; 3', 'p; a | b; 0', 'p; a | b; x', 'p; a; b; c', 'p; a | ; 1', 'p; a | b | c | d | e | f; 1', 'x'.repeat(501) + '; r', 'p; ' + 'x'.repeat(201) + ' | b; 1', 'p; a|b|c|d|e|f', 'p; a | b; 1.5', 'p; a | b; 123'].join('\n'));
  ok('importar: cada línea mala da su error con el número de línea', bad.questions.length === 0 && bad.errors.length === 14 && bad.errors.every((e, i) => e.line === i + 1 && e.message.length > 5), JSON.stringify(bad.errors));
  const mix = imp.parseQuestions('buena; r\nmala\n\notra buena; s');
  ok('importar: las líneas buenas pasan aunque otra falle, y el error dice la línea real', mix.questions.length === 2 && mix.errors.length === 1 && mix.errors[0].line === 2, JSON.stringify(mix));
  const many = imp.parseQuestions(Array.from({ length: 60 }, (_, i) => `p${i}; r`).join('\n'));
  ok('importar: más de 50 preguntas → se quedan 50 y se avisa', many.questions.length === 50 && many.errors.some((e) => e.line === 0 && /50/.test(e.message)) && many.questions[49].prompt === 'p49');
  ok('importar: una respuesta larga o con más de 5 válidas da error, no rompe', imp.parseQuestions('p; a|b|c|d|e|f').errors.length === 1 && imp.parseQuestions('p; ' + 'x'.repeat(501)).errors.length === 1);
  ok('importar: texto vacío o raro no falla', imp.parseQuestions('').questions.length === 0 && imp.parseQuestions(undefined).errors.length === 0 && imp.parseQuestions(' \n \t ').questions.length === 0);
  ok('importar: lo que se escribe queda como texto (sin interpretar nada)', imp.parseQuestions('<img src=x onerror=alert(1)>; <b>hola</b>').questions[0].prompt === '<img src=x onerror=alert(1)>');
  const c = imp.parseCards('¿Qué es ATP? :: Energía de la célula\nMitosis\tDivisión celular\nsin separador\n :: solo respuesta\na :: b :: c');
  ok('tarjetas: «pregunta :: respuesta» y tabulador; errores con su línea', c.cards.length === 2 && JSON.stringify(c.cards[0]) === JSON.stringify({ question: '¿Qué es ATP?', answer: 'Energía de la célula' }) && c.errors.map((e) => e.line).join() === '3,4,5', JSON.stringify(c));
  ok('tarjetas: 2000 caracteres como máximo', imp.parseCards('a :: ' + 'x'.repeat(2001)).errors.length === 1 && imp.parseCards('a :: ' + 'x'.repeat(2000)).cards.length === 1);
  const { readFileSync } = await import('node:fs');
  const quizUi = readFileSync(`${ROOT}/client/js/quizUi.js`, 'utf8');
  const nn = (re) => Number(quizUi.match(re)?.[1]);
  ok('importar: los límites son los de quizUi.js y la base de datos', imp.PROMPT_MAX === nn(/export const PROMPT_MAX = (\d+)/) && imp.OPTION_MAX === nn(/export const OPTION_MAX = (\d+)/) && imp.MAX_QUESTIONS === nn(/export const MAX_QUESTIONS = (\d+)/) && /char_length\(new\.question\) > 2000/.test(readFileSync(`${ROOT}/db/schema.sql`, 'utf8')) && imp.CARD_MAX === 2000);
}

// ---- bordes de los módulos puros (los que dejó vivos la prueba de mutaciones)
{
  const q = (await C('quickAdd.js')).parseQuick;
  const w = await C('weekStats.js');
  const ex = await C('examPlan.js');
  const imp = await C('importText.js');
  const now = new Date(2030, 0, 10, 9, 0);
  const MONTHS = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12, ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sept: 9, sep: 9, oct: 10, nov: 11, dic: 12 };
  const monthsOk = Object.entries(MONTHS).every(([name, n]) => q(`tarea 5 de ${name} 2031`, now).due_date === `2031-${String(n).padStart(2, '0')}-05`);
  ok('agregar rápido: cada nombre y abreviatura de mes da su número', monthsOk, JSON.stringify(Object.entries(MONTHS).filter(([name, n]) => q(`tarea 5 de ${name} 2031`, now).due_date !== `2031-${String(n).padStart(2, '0')}-05`)));
  const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  ok('agregar rápido: cada día de la semana cae en su día y es siempre a futuro', DAYS.every((d, i) => { const r = q(`repasar el ${d}`, now).due_date; const dt = new Date(`${r}T00:00:00`); return dt.getDay() === i && dt > new Date(2030, 0, 10) && dt <= new Date(2030, 0, 17); }));
  ok('agregar rápido: fechas que no existen no se toman como fecha (31 de febrero, 31/04, 0 de enero)', q('tarea 31 de febrero 2031', now).due_date === null && q('tarea 31/04/2031', now).due_date === null && q('tarea 0 de enero 2031', now).due_date === null && q('tarea 32 de enero 2031', now).due_date === null);
  ok('agregar rápido: 29 de febrero sin año busca el próximo bisiesto aunque falten 4 años', q('examen 29 de febrero', new Date(2024, 2, 1)).due_date === '2028-02-29' && q('examen 29 de febrero', new Date(2027, 0, 1)).due_date === '2028-02-29');
  ok('agregar rápido: «en N días» llega a 365 y no a 366; «en 0 días» no cuenta', q('x en 365 días', now).due_date === '2031-01-10' && q('x en 366 días', now).due_date === null && q('x en 0 días', now).due_date === null && q('x en 1 día', now).due_date === '2030-01-11');
  ok('agregar rápido: «la mañana» al principio es momento del día, no fecha', q('la mañana repaso', now).due_date === null && q('repaso por la mañana', now).due_date === null && q('mañana repaso', now).due_date === '2030-01-11');
  ok('agregar rápido: el año en la fecha gana sobre la misma fecha sin año', q('Examen 15 de enero de 2032', now).due_date === '2032-01-15' && q('Examen 15 de enero de 2032', now).title === 'Examen' && q('Examen 15 de enero', now).due_date === '2030-01-15');
  ok('agregar rápido: «pasado mañana» no se confunde con «mañana»', q('x pasado mañana', now).due_date === '2030-01-12' && q('x pasado mañana', now).title === 'x');
  ok('semana: una tarea pendiente (reabierta) con completed_at, o completada sin fecha, no cuenta ni rompe', (() => {
    const out = w.localWeek({ tasks: [{ status: 'pending', completed_at: '2030-01-09T12:00:00' }, { status: 'completed', completed_at: null }, { status: 'completed', completed_at: '2030-01-09T12:00:00' }], pomodoro_sessions: [], recall_cards: [] }, now);
    return out.active_days.join() === '2030-01-09' && out.days.reduce((n, d) => n + d.tasks_done, 0) === 1;
  })());
  ok('plan: los repasos caen exactamente a 10, 7, 4, 2 y 1 días del examen', JSON.stringify(ex.OFFSETS) === '[1,2,4,7,10]' && JSON.stringify(ex.examPlan({ title: 'x', due_date: '2030-02-20' }, '2030-02-01').map((t) => t.due_date)) === '["2030-02-10","2030-02-13","2030-02-16","2030-02-18","2030-02-19"]' && JSON.stringify(ex.examPlan({ title: 'x', due_date: '2030-02-08' }, '2030-02-01').map((t) => t.due_date)) === '["2030-02-01","2030-02-04","2030-02-06","2030-02-07"]');
  const exact = (n, ch = 'x') => ch.repeat(n);
  ok('importar: los topes se aceptan justo en el límite (500, 200, 5 opciones, 5 respuestas, 50 preguntas, 2000)', (() => {
    const good = [
      `${exact(500)}; r`,
      `p; ${exact(200)} | b; 1`,
      'p; a | b | c | d | e; 5',
      'p; a | b; 2',
      'p; a|b|c|d|e',
      `p; ${exact(500)}`,
    ].join('\n');
    const r = imp.parseQuestions(good);
    const fifty = imp.parseQuestions(Array.from({ length: 50 }, (_, i) => `p${i}; r`).join('\n'));
    return r.errors.length === 0 && r.questions.length === 6 && fifty.errors.length === 0 && fifty.questions.length === 50 && imp.parseCards(`${exact(2000)} :: ${exact(2000)}`).cards.length === 1;
  })());
  ok('importar: justo un paso del límite ya da error (501, 201, 6 opciones, 6 respuestas, 51 preguntas)', imp.parseQuestions(`${exact(501)}; r`).errors.length === 1 && imp.parseQuestions(`p; ${exact(201)} | b; 1`).errors.length === 1 && imp.parseQuestions('p; a|b|c|d|e|f; 1').errors.length === 1 && imp.parseQuestions('p; a|b|c|d|e|f').errors.length === 1 && imp.parseQuestions(Array.from({ length: 51 }, (_, i) => `p${i}; r`).join('\n')).errors.length === 1);
}

// ---- Hoy: qué tarea sugerir y qué vence (todayLogic.js)
{
  const { pickNext, bucketize } = await C('todayLogic.js');
  const now = new Date(2027, 0, 20, 10, 0);
  const t = (id, extra) => ({ id, title: id, status: 'pending', due_date: null, end_at: null, created_at: `2027-01-0${id.length}T00:00:00Z`, ...extra });
  const a = t('a', { due_date: '2027-01-18' });
  const b = t('bb', { due_date: '2027-01-20' });
  const c = t('ccc', { due_date: '2027-01-21' });
  const d = t('dddd', { due_date: '2027-01-25' });
  const e = t('eeeee', { created_at: '2026-12-01T00:00:00Z' });
  const f = t('f', { due_date: '2027-01-10', status: 'completed' });
  const order = [];
  let pool = [f, e, d, c, b, a];
  while (true) {
    const pick = pickNext(pool, now);
    if (!pick) break;
    order.push(`${pick.task.id}:${pick.why}`);
    pool = pool.filter((x) => x !== pick.task);
  }
  ok('Hoy: sugiere vencida → hoy → mañana → fecha más cercana → sin fecha, y nunca una completada', order.join() === 'a:overdue,bb:today,ccc:tomorrow,dddd:later,eeeee:nodate', order.join());
  ok('Hoy: sin tareas o solo completadas → null', pickNext([], now) === null && pickNext([f], now) === null);
  const noDate = pickNext([t('x1', { created_at: '2027-01-05T00:00:00Z' }), t('x2', { created_at: '2027-01-02T00:00:00Z' })], now);
  ok('Hoy: entre las que no tienen fecha, la más antigua', noDate.task.id === 'x2' && noDate.why === 'nodate');
  const later = pickNext([t('l1', { due_date: '2027-02-10' }), t('l2', { due_date: '2027-01-30' }), t('l3')], now);
  ok('Hoy: con fechas lejanas, la más cercana va antes que las sin fecha', later.task.id === 'l2' && later.why === 'later');
  const past = t('p', { due_date: '2027-01-20', end_at: new Date(2027, 0, 20, 9, 0).toISOString() });
  const soon = t('s', { due_date: '2027-01-20', end_at: new Date(2027, 0, 20, 18, 0).toISOString() });
  const buckets = bucketize([soon, past, b, c, a, f, d], now);
  ok('Hoy: una hora límite que ya pasó cuenta como vencida; la de más tarde, como de hoy (antes la que vence a las 18:00 que la de todo el día)', buckets.overdue.map((x) => x.id).join() === 'a,p' && buckets.today.map((x) => x.id).join() === 's,bb', JSON.stringify(Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.map((x) => x.id)]))));
  ok('Hoy: mañana lista solo las de mañana; las lejanas y completadas no salen', buckets.tomorrow.map((x) => x.id).join() === 'ccc' && !Object.values(buckets).flat().some((x) => x.id === 'dddd' || x.id === 'f'));
  ok('Hoy: sin tareas no falla', JSON.stringify(bucketize([], now)) === '{"overdue":[],"today":[],"tomorrow":[]}');
}

// ---- cableado del cliente (texto de los archivos)
{
  const { readFileSync } = await import('node:fs');
  const rd = (p) => readFileSync(`${ROOT}/client/js/${p}`, 'utf8').replace(/\r\n/g, '\n');
  const main = rd('main.js'), nav = rd('nav.js'), today = rd('views/todayView.js'), local = rd('local/api.js'), pomo = rd('tools/pomodoro.js');
  ok('rutas: #/ es Hoy, #/tasks es la lista completa y #/week es Mi semana', /location\.hash === '#\/tasks'\) view = await buildHome\(\)/.test(main) && /location\.hash === '#\/week'\) view = await buildWeek\(\)/.test(main) && /else view = await buildToday\(\);/.test(main));
  ok('menú: Hoy, Todas mis tareas y Mi semana, y la guía de inicio en Configuración', /label: 'Hoy', href: '#\/'/.test(nav) && /label: 'Todas mis tareas', href: '#\/tasks'/.test(nav) && /label: 'Mi semana', href: '#\/week'/.test(nav) && /label: 'Guía de inicio'/.test(nav));
  ok('«←» ya no está fijo a #/ en las pantallas (usa backLink/homeHref)', !/href: '#\/' \}, '← Mis tareas'/.test(['views/friendsView.js', 'views/joinView.js', 'views/profileView.js', 'views/subjectsView.js', 'views/taskView.js'].map(rd).join('\n')));
  ok('Hoy y la lista completa recuerdan de dónde se vino (rememberHome)', /rememberHome\('#\/'\)/.test(today) && /rememberHome\('#\/tasks'\)/.test(rd('views/homeView.js')));
  ok('sin cuenta: /stats/week se responde con los datos del dispositivo (localWeek) y no hay rutas de /online ni de metas', /\/\^\\\/stats\\\/week\$\/, \(\) => localWeek\(readData\(\)\)/.test(local) && !/online|goal|studying/.test(local));
  ok('Hoy sin cuenta no pide /online ni /groups (solo con cuenta)', /if \(!LOCAL_MODE\) \{[\s\S]*api\s*\.get\('\/online'\)/.test(today));
  ok('Hoy: el texto de otras personas y de las tareas va con h(), sin innerHTML', !/innerHTML|insertAdjacentHTML/.test([today, rd('views/todaySocial.js'), rd('views/weekView.js'), rd('onboarding.js'), rd('importDialog.js'), rd('examPlanDialog.js'), rd('speech.js')].join('\n')));
  ok('el latido del Pomodoro solo avisa en bloques de enfoque, y 0 al pausar, reiniciar, terminar o salir', (pomo.match(/announceStudying\(0\)/g) ?? []).length === 4 && /if \(mode === 'focus'\) announceFocus\(remainingMs\)/.test(pomo));
  ok('el latido no hace nada sin cuenta y nunca molesta si falla', /if \(LOCAL_MODE\) return;/.test(rd('studying.js')) && /\.catch\(\(\) => \{\}\)/.test(rd('studying.js')));
  ok('la voz se calla al cambiar de pantalla y los botones no salen si el navegador no la tiene', /stopSpeaking\(\);/.test(main) && /if \(!speechSupported\(\)\) return null;/.test(rd('speech.js')));
  ok('el confeti y el contador respetan «reducir movimiento» de Accesibilidad', /prefersReducedMotion\(\)/.test(rd('confetti.js')) && /prefersReducedMotion\(\)/.test(rd('views/homeView.js')) && /data-motion='reduce'/.test(readFileSync(`${ROOT}/client/css/styles.css`, 'utf8')));
  ok('sw.js no cambió: no lista archivos, así que los módulos nuevos no necesitan registrarse', !/todayView|weekView|onboarding|speech|ics\.js/.test(readFileSync(`${ROOT}/client/sw.js`, 'utf8')));
}

console.log(`# ${pass} bien, ${fail} mal`);
if (fail) process.exit(1);
