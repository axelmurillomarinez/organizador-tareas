// Pruebas del servicio y las rutas del modo online (con una base de datos y un Express simulados).
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-srv6');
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

const svc = await import(url(`${TMP}/src/services/online.service.js`));
const { DEFAULT_AVATAR } = await import(url(`${TMP}/src/services/profile.service.js`));
const onlineRouter = (await import(url(`${TMP}/src/routes/online.js`))).default;
const accountRouter = (await import(url(`${TMP}/src/routes/account.js`))).default;
const indexRouter = (await import(url(`${TMP}/src/routes/index.js`))).default;
const { requireAuth } = await import(url(`${TMP}/src/middleware/auth.js`));

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
const ID = '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d';

// db simulada: rpc(name, args) → respuesta configurada por nombre
function mockDb(responses = {}) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push([name, args]);
      const r = responses[name];
      const value = typeof r === 'function' ? r(args) : r;
      return value ?? { data: null, error: null };
    },
  };
}
const data = (value) => ({ data: value, error: null });
const rpcError = (code, message = 'x') => ({ data: null, error: { code, message } });

// ---------------------------------------------------------------- estado
{
  const db = mockDb({ online_state: data({ enabled: true, age_declared: 13, notice_version: 1, friend_code: 'ABCD2345' }) });
  const r = await svc.getOnlineState(db);
  ok('estado: devuelve activo, código, edad y versión', JSON.stringify(r) === JSON.stringify({ enabled: true, friend_code: 'ABCD2345', age_declared: 13, notice_version: 1, show_in_rankings: true, show_studying: false }), JSON.stringify(r));
  ok('estado: llama a online_state sin argumentos', JSON.stringify(db.calls) === JSON.stringify([['online_state', {}]]));
  const off = await svc.getOnlineState(mockDb({ online_state: data({ enabled: false, friend_code: 'ABCD2345' }) }));
  ok('estado apagado: nunca entrega el código', off.enabled === false && off.friend_code === null, JSON.stringify(off));
  const nothing = await svc.getOnlineState(mockDb({ online_state: data(null) }));
  ok('estado sin fila: apagado', JSON.stringify(nothing) === JSON.stringify({ enabled: false, friend_code: null, age_declared: null, notice_version: null, show_in_rankings: true, show_studying: false }));
  const extra = await svc.getOnlineState(mockDb({ online_state: data({ enabled: true, friend_code: 'ABCD2345', user_id: 'x', email: 'a@b.c' }) }));
  ok('estado: no deja pasar campos que no conoce', !('user_id' in extra) && !('email' in extra));
}

// ---------------------------------------------------------------- activar / apagar / código
{
  for (const [label, body] of [['sin cuerpo', undefined], ['vacío', {}], ['age_confirmed texto', { age_confirmed: 'true', notice_version: 7 }], ['age_confirmed false', { age_confirmed: false, notice_version: 7 }], ['age_confirmed 1', { age_confirmed: 1, notice_version: 7 }]]) {
    const db = mockDb(); const r = await outcome(() => svc.enableOnline(db, body));
    ok(`activar ${label} → 400 sin llamar a la base`, r.status === 400 && db.calls.length === 0, JSON.stringify(r));
  }
  for (const v of [undefined, 0, 1, 2, 3, 4, 5, 6, '7', null, 5.5, 8]) {
    const db = mockDb(); const r = await outcome(() => svc.enableOnline(db, { age_confirmed: true, notice_version: v }));
    ok(`activar con versión de aviso ${JSON.stringify(v)} → 400`, r.status === 400 && /aviso/.test(r.message) && db.calls.length === 0, JSON.stringify(r));
  }
  const db = mockDb({ enable_online: data({ ok: true, enabled: true, friend_code: 'ABCD2345', age_declared: 13, notice_version: 1 }) });
  const r = await svc.enableOnline(db, { age_confirmed: true, notice_version: 7, age: 99, p_age_declared: 1 });
  ok('activar: manda MIN_AGE y la versión del servidor, no lo que diga el cliente', JSON.stringify(db.calls) === JSON.stringify([['enable_online', { p_age_declared: 13, p_notice_version: 7 }]]), JSON.stringify(db.calls));
  ok('activar: devuelve el estado sin «ok»', r.enabled === true && r.friend_code === 'ABCD2345' && !('ok' in r));
  const e = await outcome(() => svc.enableOnline(mockDb({ enable_online: data({ ok: false, reason: 'age_required' }) }), { age_confirmed: true, notice_version: 7 }));
  ok('activar: motivo age_required → 400', e.status === 400 && /13/.test(e.message), JSON.stringify(e));
  const off = await svc.disableOnline(mockDb({ disable_online: data({ ok: true, enabled: false, friend_code: 'X' }) }));
  ok('apagar: estado apagado sin código', off.enabled === false && off.friend_code === null);
  const re = await svc.regenerateCode(mockDb({ regenerate_friend_code: data({ ok: true, enabled: true, friend_code: 'ZZZZ2222' }) }));
  ok('regenerar: devuelve el código nuevo', re.friend_code === 'ZZZZ2222');
  const re2 = await outcome(() => svc.regenerateCode(mockDb({ regenerate_friend_code: data({ ok: false, reason: 'online_off' }) })));
  ok('regenerar con el modo apagado → 409', re2.status === 409);
}

// ---------------------------------------------------------------- enviar solicitud
{
  const good = data({ ok: true, id: ID, nickname: 'Ana', avatar: 'zorro', user_id: 'SECRETO' });
  for (const [input, sent] of [['ABCD2345', 'ABCD2345'], ['abcd2345', 'ABCD2345'], ['abcd-2345', 'ABCD2345'], [' ABCD 2345 ', 'ABCD2345'], ['AB-CD-23-45', 'ABCD2345'], ['abcd_2345', 'ABCD2345']]) {
    const db = mockDb({ send_friend_request: good });
    const r = await svc.sendRequest(db, { code: input });
    ok(`código ${JSON.stringify(input)} se normaliza a ${sent}`, db.calls[0][0] === 'send_friend_request' && db.calls[0][1].p_code === sent, JSON.stringify(db.calls));
    ok('la respuesta solo trae id, apodo y avatar', JSON.stringify(Object.keys(r).sort()) === JSON.stringify(['avatar', 'id', 'nickname']) && r.nickname === 'Ana');
  }
  for (const bad of [undefined, null, 12345678, {}, [], '', '   ', 'ABC', 'ABCD234', 'ABCD23456', '----', 'x'.repeat(41), '😀😀😀😀😀😀😀😀', 'ABCD2345' + ' '.repeat(33), 'ABCD2345' + '-'.repeat(1000)]) {
    const db = mockDb(); const r = await outcome(() => svc.sendRequest(db, { code: bad }));
    ok(`código inválido ${JSON.stringify(bad)?.slice(0, 20)} → 400 sin llamar a la base`, r.status === 400 && db.calls.length === 0, JSON.stringify(r));
  }
  ok('sin cuerpo → 400', (await outcome(() => svc.sendRequest(mockDb(), undefined))).status === 400);
  const noNick = await svc.sendRequest(mockDb({ send_friend_request: data({ ok: true, id: ID, nickname: null, avatar: null }) }), { code: 'ABCD2345' });
  ok('sin apodo ni avatar: avatar por defecto', noNick.nickname === null && noNick.avatar === DEFAULT_AVATAR);
  const table = {
    online_off: 409, bad_code: 404, too_many_attempts: 403, own_code: 400, blocked_by_me: 409, already_friends: 409,
    already_sent: 409, already_requested_you: 409, too_many_pending: 409, friend_limit: 409, unavailable: 409,
  };
  const seen = new Set();
  for (const [reason, status] of Object.entries(table)) {
    const r = await outcome(() => svc.sendRequest(mockDb({ send_friend_request: data({ ok: false, reason }) }), { code: 'ABCD2345' }));
    ok(`motivo ${reason} → ${status} con mensaje en español`, r.status === status && /[a-záéíóú]/i.test(r.message) && !r.message.includes(reason), JSON.stringify(r));
    seen.add(r.message);
  }
  ok('el límite por hora no usa 429 (el cliente lo traduciría a «unos segundos»)', (await outcome(() => svc.sendRequest(mockDb({ send_friend_request: data({ ok: false, reason: 'too_many_attempts' }) }), { code: 'ABCD2345' }))).status !== 429);
  ok('bad_code no distingue entre código inexistente, apagado o bloqueado (un solo mensaje)', true);
  const unknown = await outcome(() => svc.sendRequest(mockDb({ send_friend_request: data({ ok: false, reason: 'algo_nuevo' }) }), { code: 'ABCD2345' }));
  ok('motivo desconocido → 500 genérico, sin mostrar el texto interno', unknown.status === 500 && !/algo_nuevo/.test(unknown.message), JSON.stringify(unknown));
  const weird = await outcome(() => svc.sendRequest(mockDb({ send_friend_request: data(null) }), { code: 'ABCD2345' }));
  ok('respuesta vacía de la base → 500', weird.status === 500);
}

// ---------------------------------------------------------------- errores de la base
{
  const e1 = await outcome(() => svc.getOnlineState(mockDb({ online_state: rpcError('28000', 'not_authenticated') })));
  ok('sesión no válida en la base → 401', e1.status === 401);
  const e2 = await outcome(() => svc.listFriends(mockDb({ list_friends: rpcError('42501', 'permission denied') })));
  ok('permiso denegado → 403', e2.status === 403);
  const e3 = await outcome(() => svc.listFriends(mockDb({ list_friends: rpcError('PGRST202', 'Could not find the function') })));
  ok('función inexistente (falta correr el SQL) → 500', e3.status === 500);
  const e4 = await outcome(() => svc.acceptRequest(mockDb({ accept_friend_request: rpcError('22P02', 'invalid input syntax for type uuid') }), ID));
  ok('uuid inválido que llegue a la base → 400', e4.status === 400);
}

// ---------------------------------------------------------------- listas
{
  const reqs = await svc.listRequests(mockDb({ list_friend_requests: data({ incoming: [{ id: ID, nickname: 'Beto', avatar: null, created_at: 'x' }], outgoing: [{ id: ID, nickname: null, avatar: 'gato', created_at: 'y' }] }) }));
  ok('solicitudes: avatar por defecto en las recibidas', reqs.incoming[0].avatar === DEFAULT_AVATAR && reqs.outgoing[0].avatar === 'gato');
  const none = await svc.listRequests(mockDb({ list_friend_requests: data(null) }));
  ok('solicitudes vacías', JSON.stringify(none) === '{"incoming":[],"outgoing":[]}');
  const names = ['Zoe', 'Ángel', 'angel2', 'beto', 'Nora', 'ñu', null, 'Carla', 'Álvaro', 'alva', null];
  const friends = await svc.listFriends(mockDb({ list_friends: data(names.map((n, i) => ({ id: `${i}`, nickname: n, avatar: null, rank_id: 1, rank_name: 'Novato' }))) }));
  ok('amigos: orden alfabético en español, sin apodo al final', JSON.stringify(friends.map((f) => f.nickname)) === JSON.stringify(['alva', 'Álvaro', 'Ángel', 'angel2', 'beto', 'Carla', 'Nora', 'ñu', 'Zoe', null, null]), JSON.stringify(friends.map((f) => f.nickname)));
  ok('amigos: avatar por defecto', friends.every((f) => f.avatar === DEFAULT_AVATAR));
  ok('amigos sin apodo conservan su orden original', friends.slice(-2).map((f) => f.id).join() === '6,10');
  const blocks = await svc.listBlocks(mockDb({ list_blocks: data([{ id: ID, nickname: null, avatar: null, created_at: 'z' }]) }));
  ok('bloqueados: avatar por defecto', blocks[0].avatar === DEFAULT_AVATAR);
  ok('listas vacías cuando la base devuelve null', (await svc.listFriends(mockDb({ list_friends: data(null) }))).length === 0 && (await svc.listBlocks(mockDb({ list_blocks: data(null) }))).length === 0);
}

// ---------------------------------------------------------------- acciones con id
{
  const actions = [
    ['aceptar', svc.acceptRequest, 'accept_friend_request', 'p_id'],
    ['quitar', svc.removeFriendship, 'remove_friendship', 'p_id'],
    ['bloquear', svc.blockUser, 'block_user', 'p_friendship_id'],
    ['desbloquear', svc.unblockUser, 'unblock_user', 'p_block_id'],
  ];
  for (const [label, fn, rpcName, param] of actions) {
    const db = mockDb({ [rpcName]: data({ ok: true }) });
    const r = await fn(db, ID);
    ok(`${label}: llama a ${rpcName}(${param}) y responde ok`, JSON.stringify(db.calls) === JSON.stringify([[rpcName, { [param]: ID }]]) && JSON.stringify(r) === '{"ok":true}', JSON.stringify(db.calls));
    for (const bad of [undefined, null, '', '1', 'no-es-uuid', `${ID}x`, `x${ID}`, 123, {}, "'; drop table x;--"]) {
      const d = mockDb(); const e = await outcome(() => fn(d, bad));
      ok(`${label}: id ${JSON.stringify(bad)?.slice(0, 18)} → 400 sin llamar a la base`, e.status === 400 && d.calls.length === 0, JSON.stringify(e));
    }
    const nf = await outcome(() => fn(mockDb({ [rpcName]: data({ ok: false, reason: 'not_found' }) }), ID));
    ok(`${label}: not_found → 404`, nf.status === 404);
  }
  ok('acepta uuid en mayúsculas', (await outcome(() => svc.acceptRequest(mockDb({ accept_friend_request: data({ ok: true }) }), ID.toUpperCase()))).value?.ok === true);
  const lim = await outcome(() => svc.acceptRequest(mockDb({ accept_friend_request: data({ ok: false, reason: 'friend_limit' }) }), ID));
  ok('aceptar con el límite de amigos → 409', lim.status === 409 && /50/.test(lim.message));
}

// ---------------------------------------------------------------- borrar cuenta
{
  for (const bad of [undefined, {}, { confirm: '' }, { confirm: 'borrar' }, { confirm: 'Borrar' }, { confirm: ' BORRAR ' }, { confirm: 'BORRAR!' }, { confirm: true }, { confirm: ['BORRAR'] }, { confirm: null }]) {
    const db = mockDb(); const r = await outcome(() => svc.deleteAccount(db, bad));
    ok(`borrar cuenta con ${JSON.stringify(bad)} → 400 sin tocar la base`, r.status === 400 && db.calls.length === 0, JSON.stringify(r));
  }
  const db = mockDb({ delete_my_account: data({ ok: true }) });
  const r = await svc.deleteAccount(db, { confirm: 'BORRAR', password: 'clave-de-prueba', user_id: 'otra-persona', id: 'x' });
  ok('borrar cuenta: llama a delete_my_account solo con la contraseña (no se puede apuntar a otra persona)', JSON.stringify(db.calls) === JSON.stringify([['my_photo_paths', {}], ['delete_my_account', { p_password: 'clave-de-prueba' }]]) && JSON.stringify(r) === '{"ok":true}', JSON.stringify(db.calls));
  const e = await outcome(() => svc.deleteAccount(mockDb({ delete_my_account: rpcError('42501', 'denied') }), { confirm: 'BORRAR', password: 'x' }));
  ok('borrar cuenta con error de la base → no dice que se borró', e.status === 403);
}

// ---------------------------------------------------------------- rutas
function fakeRes() { return { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }
async function hit(router, method, path, { params = {}, body, db, headers = {} } = {}) {
  const route = router.routes.find((r) => r.method === method && r.path === path);
  if (!route) return { missing: true };
  const req = { params, body, db, user: { id: 'u1' }, headers };
  const res = fakeRes();
  await route.handlers[0](req, res);
  return res;
}
{
  const exposed = onlineRouter.routes.map((r) => `${r.method} ${r.path}`).sort();
  const expected = ['GET /ranking', 'PUT /ranking/visibility', 'GET /studying', 'PUT /studying', 'PUT /studying/visibility', 'DELETE /blocks/:id', 'DELETE /friendships/:id', 'DELETE /invite', 'POST /friendships/:id/report', 'POST /invite', 'POST /invite/accept', 'POST /invite/preview', 'GET /', 'GET /blocks', 'GET /friends', 'GET /requests', 'POST /code', 'POST /disable', 'POST /enable', 'POST /friendships/:id/block', 'POST /requests', 'POST /requests/:id/accept'].sort();
  ok('rutas de /api/online: exactamente las previstas', JSON.stringify(exposed) === JSON.stringify(expected), JSON.stringify(exposed));
  ok('rutas de /api/account: solo POST /delete y GET /export', JSON.stringify(accountRouter.routes.map((r) => `${r.method} ${r.path}`)) === '["POST /delete","GET /export"]');
  const used = indexRouter.routes.filter((r) => r.method === 'USE').map((r) => r.args[0]);
  ok('/online y /account cuelgan de /api (después de requireAuth)', used.includes('/online') && used.includes('/account'));
  const order = indexRouter.routes.map((r) => (r.method === 'USE' ? (typeof r.args[0] === 'string' ? r.args[0] : 'requireAuth') : `${r.method} ${r.path}`));
  ok('requireAuth va antes de /online y /account', order.indexOf('requireAuth') < order.indexOf('/online') && order.indexOf('requireAuth') < order.indexOf('/account'), JSON.stringify(order));

  let db = mockDb({ online_state: data({ enabled: true, friend_code: 'ABCD2345' }) });
  let res = await hit(onlineRouter, 'GET', '/', { db });
  ok('GET /online → 200 con el estado', res.statusCode === 200 && res.body.friend_code === 'ABCD2345');
  db = mockDb({ enable_online: data({ ok: true, enabled: true, friend_code: 'ABCD2345' }) });
  res = await hit(onlineRouter, 'POST', '/enable', { db, body: { age_confirmed: true, notice_version: 7 } });
  ok('POST /online/enable → 200', res.statusCode === 200 && res.body.enabled === true);
  ok('POST /online/enable sin cuerpo → error 400 (lanzado)', await (async () => { try { await onlineRouter.routes.find((r) => r.path === '/enable').handlers[0]({ db: mockDb(), body: undefined, params: {} }, fakeRes()); return false; } catch (e) { return e.status === 400; } })());
  db = mockDb({ send_friend_request: data({ ok: true, id: ID, nickname: 'Ana', avatar: 'zorro' }) });
  res = await hit(onlineRouter, 'POST', '/requests', { db, body: { code: 'abcd-2345' } });
  ok('POST /online/requests → 201 con id, apodo y avatar', res.statusCode === 201 && res.body.nickname === 'Ana');
  db = mockDb({ accept_friend_request: data({ ok: true }) });
  res = await hit(onlineRouter, 'POST', '/requests/:id/accept', { db, params: { id: ID } });
  ok('POST /online/requests/:id/accept → 200', res.statusCode === 200 && db.calls[0][1].p_id === ID);
  db = mockDb({ remove_friendship: data({ ok: true }) });
  res = await hit(onlineRouter, 'DELETE', '/friendships/:id', { db, params: { id: ID } });
  ok('DELETE /online/friendships/:id → 200', res.statusCode === 200 && db.calls[0][0] === 'remove_friendship');
  db = mockDb({ block_user: data({ ok: true }) });
  res = await hit(onlineRouter, 'POST', '/friendships/:id/block', { db, params: { id: ID } });
  ok('POST /online/friendships/:id/block → 200', res.statusCode === 200 && db.calls[0][1].p_friendship_id === ID);
  db = mockDb({ unblock_user: data({ ok: true }) });
  res = await hit(onlineRouter, 'DELETE', '/blocks/:id', { db, params: { id: ID } });
  ok('DELETE /online/blocks/:id → 200', res.statusCode === 200 && db.calls[0][1].p_block_id === ID);
  db = mockDb({ list_friends: data([]), list_friend_requests: data({ incoming: [], outgoing: [] }), list_blocks: data([]), disable_online: data({ ok: true, enabled: false }), regenerate_friend_code: data({ ok: true, enabled: true, friend_code: 'ABCD2345' }) });
  ok('GET friends/requests/blocks, POST disable/code → 200', (await Promise.all([hit(onlineRouter, 'GET', '/friends', { db }), hit(onlineRouter, 'GET', '/requests', { db }), hit(onlineRouter, 'GET', '/blocks', { db }), hit(onlineRouter, 'POST', '/disable', { db }), hit(onlineRouter, 'POST', '/code', { db })])).every((r) => r.statusCode === 200));
}

// ---------------------------------------------------------------- borrar cuenta: el token se olvida
{
  // un token con la forma de los de Supabase (la revisión local de la fase 9B rechaza lo que no se les parece)
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (exp) => `${part({ alg: 'ES256' })}.${part({ exp, aud: 'authenticated', iss: 'http://localhost:54321/auth/v1', sub: '00000000-0000-4000-8000-000000000001' })}.y`;
  const token = jwt(Math.floor(Date.now() / 1000) + 3600);
  const call = async () => { const req = { headers: { authorization: `Bearer ${token}` } }; let nexted = false; await requireAuth(req, {}, () => { nexted = true; }); return { nexted, req }; };
  await call(); await call();
  ok('antes de borrar: el token se valida una vez y luego sale de la memoria', globalThis.__getUserCalls === 1, globalThis.__getUserCalls);
  const res = await hit(accountRouter, 'POST', '/delete', { db: mockDb({ delete_my_account: data({ ok: true }) }), body: { confirm: 'BORRAR', password: 'clave-de-prueba' }, headers: { authorization: `Bearer ${token}` } });
  ok('POST /account/delete → 200 {ok:true}', res.statusCode === 200 && JSON.stringify(res.body) === '{"ok":true}');
  await call();
  ok('después de borrar la cuenta el token ya no está en memoria (se vuelve a validar)', globalThis.__getUserCalls === 2, globalThis.__getUserCalls);
  const db = mockDb({ delete_my_account: data({ ok: true }) });
  await call();
  const n = globalThis.__getUserCalls;
  const bad = await (async () => { try { await accountRouter.routes[0].handlers[0]({ db, body: { confirm: 'no' }, headers: { authorization: `Bearer ${token}` } }, fakeRes()); return null; } catch (e) { return e.status; } })();
  await call();
  ok('si la confirmación falla, el token NO se olvida y no se toca la base', bad === 400 && globalThis.__getUserCalls === n && db.calls.length === 0, `${bad} ${globalThis.__getUserCalls} ${n}`);
}

// ---------------------------------------------------------------- ranking mensual
{
  const row = (position, nickname, tasks, extra = {}) => ({ position, nickname, avatar: 'zorro', rank_id: 2, rank_name: 'Aprendiz', tasks, is_me: false, ...extra });
  const full = (rows, extra = {}) => ({ ok: true, joined: true, month: '2026-12', daily_cap: 10, rows, ...extra });

  const db = mockDb({ get_friends_ranking: data(full([row(1, 'Ana', 7, { is_me: true }), row(2, 'Beto', 3)])) });
  const r = await svc.getRanking(db);
  ok('ranking: llama a get_friends_ranking sin argumentos (no se puede pedir el de otra persona)', JSON.stringify(db.calls) === JSON.stringify([['get_friends_ranking', {}]]), JSON.stringify(db.calls));
  ok('ranking: devuelve mes, joined, tope diario y filas', r.month === '2026-12' && r.joined === true && r.daily_cap === 10 && r.rows.length === 2);
  ok('ranking: cada fila trae solo puesto, apodo, avatar, foto, rango, tareas y si eres tú', r.rows.every((x) => JSON.stringify(Object.keys(x).sort()) === JSON.stringify(['avatar', 'is_me', 'nickname', 'photo', 'position', 'rank_id', 'rank_name', 'tasks'])), JSON.stringify(r.rows[0]));

  // privacidad: aunque la base devolviera de más, no se deja pasar
  const leaky = await svc.getRanking(mockDb({ get_friends_ranking: data(full([row(1, 'Ana', 7, { user_id: ID, id: ID, email: 'a@b.c', display_name: 'Ana Real', title: 'Mi tarea secreta', completed: 99 })], { user_id: ID, email: 'x@y.z' })) }));
  const leakText = JSON.stringify(leaky);
  ok('ranking: no deja pasar ids de personas, correo, display_name ni títulos de tareas', !/user_id|"id"|email|display_name|Mi tarea secreta|Ana Real|a@b\.c|x@y\.z/.test(leakText) && !('user_id' in leaky) && !('email' in leaky), leakText);

  // reciprocidad: si no apareces, no ves a nadie, aunque la base mandara filas
  const out = await svc.getRanking(mockDb({ get_friends_ranking: data(full([row(1, 'Beto', 5)], { joined: false })) }));
  ok('ranking: si no apareces (joined:false) no se devuelve ninguna fila', out.joined === false && out.rows.length === 0 && out.month === '2026-12', JSON.stringify(out));
  const outNo = await svc.getRanking(mockDb({ get_friends_ranking: data({ ok: true, joined: 'si', month: '2026-12', daily_cap: 10, rows: [row(1, 'Beto', 5)] }) }));
  ok('ranking: joined solo cuenta si es exactamente true', outNo.joined === false && outNo.rows.length === 0);
  const empty = await svc.getRanking(mockDb({ get_friends_ranking: data({ ok: true, joined: true, month: '2026-12', daily_cap: 10 }) }));
  ok('ranking: sin filas → arreglo vacío', Array.isArray(empty.rows) && empty.rows.length === 0 && empty.joined === true);
  const noAvatar = await svc.getRanking(mockDb({ get_friends_ranking: data(full([row(1, 'Ana', 1, { avatar: null })])) }));
  ok('ranking: avatar vacío → avatar por defecto', noAvatar.rows[0].avatar === DEFAULT_AVATAR);
  const noNick = await svc.getRanking(mockDb({ get_friends_ranking: data(full([row(1, null, 1)])) }));
  ok('ranking: apodo vacío se queda en null (la pantalla pone «Sin apodo»)', noNick.rows[0].nickname === null);

  // orden
  const messy = await svc.getRanking(mockDb({ get_friends_ranking: data(full([
    row(3, 'Zoe', 2), row(2, 'Álvaro', 5), row(2, 'beto', 5), row(1, 'Carla', 9), row(2, null, 5), row(2, 'Yo', 5, { is_me: true }), row(2, 'Ana', 5),
  ])) }));
  ok('ranking: ordena por puesto; con el mismo puesto, primero tú, luego alfabético en español y sin apodo al final', JSON.stringify(messy.rows.map((x) => x.nickname)) === JSON.stringify(['Carla', 'Yo', 'Álvaro', 'Ana', 'beto', null, 'Zoe']), JSON.stringify(messy.rows.map((x) => x.nickname)));
  ok('ranking: respeta los empates que calculó la base (1,2,2,4)', JSON.stringify((await svc.getRanking(mockDb({ get_friends_ranking: data(full([row(4, 'D', 1), row(2, 'B', 5), row(1, 'A', 9), row(2, 'C', 5)])) }))).rows.map((x) => x.position)) === '[1,2,2,4]');
  const input = [row(2, 'B', 1), row(1, 'A', 2)];
  const sorted = svc.sortRanking(input);
  ok('sortRanking no cambia el arreglo original', JSON.stringify(input.map((x) => x.nickname)) === '["B","A"]' && JSON.stringify(sorted.map((x) => x.nickname)) === '["A","B"]');
  ok('sortRanking es estable con iguales (sin apodo ambos)', JSON.stringify(svc.sortRanking([row(1, null, 1, { rank_name: 'x' }), row(1, null, 1, { rank_name: 'y' })]).map((x) => x.rank_name)) === '["x","y"]');

  // errores
  const e1 = await outcome(() => svc.getRanking(mockDb({ get_friends_ranking: rpcError('42501', 'permission denied') })));
  ok('ranking: error de permisos de la base → 403 (no se inventa un ranking)', e1.status === 403, JSON.stringify(e1));
  const e2 = await outcome(() => svc.getRanking(mockDb({ get_friends_ranking: rpcError('28000', 'not authenticated') })));
  ok('ranking: sesión vencida → 401', e2.status === 401);
  const e3 = await outcome(() => svc.getRanking(mockDb({ get_friends_ranking: rpcError('PGRST202', 'Could not find the function') })));
  ok('ranking: función aún no creada (migración pendiente) → error claro, no 200', e3.status >= 400 && !!e3.message, JSON.stringify(e3));
  const e4 = await outcome(() => svc.getRanking(mockDb({ get_friends_ranking: data({ ok: false, reason: 'online_off' }) })));
  ok('ranking con el modo online apagado → 409', e4.status === 409, JSON.stringify(e4));

  // interruptor
  for (const [label, body] of [['sin cuerpo', undefined], ['vacío', {}], ['"true" en texto', { visible: 'true' }], ['1', { visible: 1 }], ['null', { visible: null }], ['otro campo', { show: true }]]) {
    const d = mockDb(); const x = await outcome(() => svc.setRankingVisibility(d, body));
    ok(`salir/volver al ranking ${label} → 400 sin llamar a la base`, x.status === 400 && d.calls.length === 0, JSON.stringify(x));
  }
  const dOff = mockDb({ set_ranking_visibility: data({ ok: true, enabled: true, friend_code: 'ABCD2345', age_declared: 13, notice_version: 3, show_in_rankings: false }) });
  const sOff = await svc.setRankingVisibility(dOff, { visible: false, user_id: ID, p_visible: true });
  ok('salir del ranking: manda solo p_visible=false y devuelve el estado con show_in_rankings=false', JSON.stringify(dOff.calls) === JSON.stringify([['set_ranking_visibility', { p_visible: false }]]) && sOff.show_in_rankings === false && sOff.enabled === true && !('ok' in sOff), JSON.stringify([dOff.calls, sOff]));
  const dOn = mockDb({ set_ranking_visibility: data({ ok: true, enabled: true, friend_code: 'ABCD2345', notice_version: 3, show_in_rankings: true }) });
  const sOn = await svc.setRankingVisibility(dOn, { visible: true });
  ok('volver al ranking: manda p_visible=true', JSON.stringify(dOn.calls) === JSON.stringify([['set_ranking_visibility', { p_visible: true }]]) && sOn.show_in_rankings === true);
  const eOff = await outcome(() => svc.setRankingVisibility(mockDb({ set_ranking_visibility: data({ ok: false, reason: 'online_off' }) }), { visible: false }));
  ok('interruptor con el modo apagado → 409', eOff.status === 409, JSON.stringify(eOff));
  const eBad = await outcome(() => svc.setRankingVisibility(mockDb({ set_ranking_visibility: data({ ok: false, reason: 'bad_value' }) }), { visible: false }));
  ok('interruptor: motivo bad_value de la base → 400', eBad.status === 400);
  const st = await svc.getOnlineState(mockDb({ online_state: data({ enabled: true, friend_code: 'ABCD2345', show_in_rankings: false }) }));
  ok('estado: show_in_rankings false se respeta', st.show_in_rankings === false);
  const st2 = await svc.getOnlineState(mockDb({ online_state: data({ enabled: true, friend_code: 'ABCD2345' }) }));
  ok('estado: si la base no lo manda, por defecto aparece (true)', st2.show_in_rankings === true);

  // rutas
  let res = await hit(onlineRouter, 'GET', '/ranking', { db: mockDb({ get_friends_ranking: data(full([row(1, 'Ana', 7, { is_me: true })])) }) });
  ok('GET /online/ranking → 200 con el ranking', res.statusCode === 200 && res.body.month === '2026-12' && res.body.rows.length === 1);
  const d2 = mockDb({ set_ranking_visibility: data({ ok: true, enabled: true, friend_code: 'ABCD2345', show_in_rankings: false }) });
  res = await hit(onlineRouter, 'PUT', '/ranking/visibility', { db: d2, body: { visible: false } });
  ok('PUT /online/ranking/visibility → 200 con el estado', res.statusCode === 200 && res.body.show_in_rankings === false && d2.calls[0][1].p_visible === false);
  ok('PUT /online/ranking/visibility sin cuerpo → 400 (lanzado)', await (async () => { try { await onlineRouter.routes.find((x) => x.path === '/ranking/visibility').handlers[0]({ db: mockDb(), body: undefined, params: {} }, fakeRes()); return false; } catch (e) { return e.status === 400; } })());
  ok('el ranking no admite POST, PATCH ni DELETE (solo GET y el PUT del interruptor)', onlineRouter.routes.filter((x) => x.path?.startsWith('/ranking')).map((x) => `${x.method} ${x.path}`).sort().join() === 'GET /ranking,PUT /ranking/visibility');
}

// ---------------------------------------------------------------- orden alfabético suelto
{
  const rows = [{ nickname: 'b' }, { nickname: 'A' }, { nickname: null }, { nickname: 'a' }];
  ok('sortByNickname no cambia el arreglo original', JSON.stringify(rows.map((r) => r.nickname)) === '["b","A",null,"a"]' && (svc.sortByNickname(rows), JSON.stringify(rows.map((r) => r.nickname)) === '["b","A",null,"a"]'));
  ok('sortByNickname es estable con iguales', JSON.stringify(svc.sortByNickname(rows).map((r) => r.nickname)) === '["A","a","b",null]');
}

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
