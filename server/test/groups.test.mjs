// Pruebas de invitaciones, reportes y grupos (servicio y rutas, con una base de datos y un Express simulados).
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-srv7');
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
const groupsSvc = await import(url(`${TMP}/src/services/groups.service.js`));
const groupsRouter = (await import(url(`${TMP}/src/routes/groups.js`))).default;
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


const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const MEMBER = '5d6f7a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
const GROUP = '7e8f9a0b-2c3d-4e5f-9a0b-1c2d3e4f5a6b';

// ---------------------------------------------------------------- invitaciones
{
  const db = mockDb({ ensure_friend_invite: data({ ok: true, token: TOKEN, expires_at: '2026-12-12T00:00:00Z', max_uses: 5, uses: 2, inviter_id: 'x' }) });
  const r = await svc.ensureInvite(db);
  ok('invitación: devuelve token, caducidad y usos', JSON.stringify(r) === JSON.stringify({ token: TOKEN, expires_at: '2026-12-12T00:00:00Z', max_uses: 5, uses: 2 }), JSON.stringify(r));
  ok('invitación: llama a ensure_friend_invite sin argumentos', JSON.stringify(db.calls) === JSON.stringify([['ensure_friend_invite', {}]]));
  const off = await outcome(() => svc.ensureInvite(mockDb({ ensure_friend_invite: data({ ok: false, reason: 'online_off' }) })));
  ok('invitación: modo online apagado → 409', off.status === 409 && /Activa el modo online/.test(off.message), JSON.stringify(off));
  const rv = mockDb({ revoke_friend_invite: data({ ok: true }) });
  ok('invitación: cancelar', JSON.stringify(await svc.revokeInvite(rv)) === '{"ok":true}' && rv.calls[0][0] === 'revoke_friend_invite');
}
{
  const db = mockDb({ preview_friend_invite: data({ ok: true, nickname: 'Ana', avatar: null, already_friends: false, inviter_id: 'x' }) });
  const r = await svc.previewInvite(db, { token: TOKEN.toUpperCase() });
  ok('preview: devuelve apodo, avatar por defecto y si ya son amigos', JSON.stringify(r) === JSON.stringify({ nickname: 'Ana', avatar: DEFAULT_AVATAR, already_friends: false }), JSON.stringify(r));
  ok('preview: el token se envía en minúsculas', db.calls[0][1].p_token === TOKEN, JSON.stringify(db.calls));
  const sp = await svc.previewInvite(mockDb({ preview_friend_invite: data({ ok: true, nickname: null, already_friends: true }) }), { token: `  ${TOKEN} ` });
  ok('preview: acepta espacios alrededor y apodo vacío', sp.nickname === null && sp.already_friends === true, JSON.stringify(sp));
  for (const bad of [undefined, null, 5, '', 'abc', TOKEN + 'a', TOKEN.slice(1), 'z'.repeat(32), `${TOKEN}\n${TOKEN}`, "' or 1=1 --", [TOKEN], { a: 1 }]) {
    const db2 = mockDb({});
    const o = await outcome(() => svc.previewInvite(db2, { token: bad }));
    ok(`preview: token inválido ${JSON.stringify(bad)?.slice(0, 20)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
    const o2 = await outcome(() => svc.acceptInvite(db2, { token: bad }));
    ok(`aceptar: token inválido ${JSON.stringify(bad)?.slice(0, 20)} → 400 sin llamar a la base`, o2.status === 400 && db2.calls.length === 0, JSON.stringify(o2));
  }
  const nobody = await outcome(() => svc.previewInvite(mockDb({}), undefined));
  ok('preview: sin cuerpo → 400', nobody.status === 400);
}
{
  const db = mockDb({ accept_friend_invite: data({ ok: true, id: ID, nickname: 'Ana', avatar: 'panda', requester_id: 'x' }) });
  const r = await svc.acceptInvite(db, { token: TOKEN });
  ok('aceptar: devuelve id de la amistad, apodo y avatar (nada más)', JSON.stringify(r) === JSON.stringify({ id: ID, nickname: 'Ana', avatar: 'panda' }), JSON.stringify(r));
  ok('aceptar: llama a accept_friend_invite con p_token', JSON.stringify(db.calls) === JSON.stringify([['accept_friend_invite', { p_token: TOKEN }]]));
  const expected = {
    bad_token: [404, /no es válido/], invite_closed: [410, /ya no sirve/], own_invite: [400, /propio enlace/], already_used: [409, /Ya usaste/],
    online_off: [409, /Activa el modo online/], too_many_attempts: [403, /demasiados/], blocked_by_me: [409, /bloqueada/], already_friends: [409, /Ya son amigos/],
    friend_limit: [409, /50 amigos/], unavailable: [409, /No se pudo completar/],
  };
  for (const [reason, [status, re]] of Object.entries(expected)) {
    const o = await outcome(() => svc.acceptInvite(mockDb({ accept_friend_invite: data({ ok: false, reason }) }), { token: TOKEN }));
    ok(`aceptar: ${reason} → ${status}`, o.status === status && re.test(o.message), JSON.stringify(o));
    ok(`aceptar: el mensaje de ${reason} no contiene el token`, !o.message.includes(TOKEN));
  }
  const unknown = await outcome(() => svc.acceptInvite(mockDb({ accept_friend_invite: data({ ok: false, reason: 'nuevo_motivo' }) }), { token: TOKEN }));
  ok('aceptar: motivo desconocido → 500 genérico', unknown.status === 500 && /No se pudo completar/.test(unknown.message), JSON.stringify(unknown));
  const noauth = await outcome(() => svc.acceptInvite(mockDb({ accept_friend_invite: rpcError('28000') }), { token: TOKEN }));
  ok('aceptar: sesión inválida → 401', noauth.status === 401, JSON.stringify(noauth));
  const dberr = await outcome(() => svc.acceptInvite(mockDb({ accept_friend_invite: rpcError('42883', 'function does not exist') }), { token: TOKEN }));
  ok('aceptar: la función no existe (migración sin correr) → 500 (el cliente muestra un mensaje genérico)', dberr.status === 500, JSON.stringify(dberr));
}

// ---------------------------------------------------------------- reportes
{
  ok('reportes: 6 motivos (fase 12 suma foto inapropiada)', JSON.stringify(svc.REPORT_REASONS) === JSON.stringify(['offensive_nickname', 'harassment', 'spam', 'impersonation', 'inappropriate_photo', 'other']));
  for (const reason of svc.REPORT_REASONS) {
    const db = mockDb({ report_friend: data({ ok: true }) });
    const r = await svc.reportFriend(db, ID, { reason });
    ok(`reportar amigo: ${reason}`, r.ok === true && JSON.stringify(db.calls) === JSON.stringify([['report_friend', { p_friendship_id: ID, p_reason: reason }]]));
  }
  for (const bad of [undefined, null, '', 'insulto', 'SPAM', 5, ['spam'], 'spam ']) {
    const db = mockDb({});
    const o = await outcome(() => svc.reportFriend(db, ID, { reason: bad }));
    ok(`reportar amigo: motivo inválido ${JSON.stringify(bad)} → 400 sin llamar a la base`, o.status === 400 && db.calls.length === 0, JSON.stringify(o));
  }
  const badId = await outcome(() => svc.reportFriend(mockDb({}), 'no-es-uuid', { reason: 'spam' }));
  ok('reportar amigo: id inválido → 400', badId.status === 400);
  const noBody = await outcome(() => svc.reportFriend(mockDb({}), ID));
  ok('reportar amigo: sin cuerpo → 400', noBody.status === 400);
  const lim = await outcome(() => svc.reportFriend(mockDb({ report_friend: data({ ok: false, reason: 'reports_limit' }) }), ID, { reason: 'spam' }));
  ok('reportar amigo: límite diario → 409 con mensaje', lim.status === 409 && /10 cada 24 horas/.test(lim.message), JSON.stringify(lim));
  const nf = await outcome(() => svc.reportFriend(mockDb({ report_friend: data({ ok: false, reason: 'not_found' }) }), ID, { reason: 'spam' }));
  ok('reportar amigo: no encontrado → 404', nf.status === 404);
}

// ---------------------------------------------------------------- grupos: listar y crear
{
  const rows = [
    { id: 'b', name: 'Zoología', is_creator: false, code: 'SECRETO1', member_count: 3, is_class: false, syllabus: 'no debería salir' },
    { id: 'a', name: 'álgebra', is_creator: true, code: 'ABCD2345', member_count: 5, creator_id: 'x' },
    { id: 'c', name: 'Biología', is_creator: false, code: null, member_count: 1, is_class: true, syllabus: 'Unidad 1' },
  ];
  const db = mockDb({ list_groups: data(rows) });
  const r = await groupsSvc.listGroups(db);
  ok('grupos: orden alfabético en español', r.map((g) => g.name).join('|') === 'álgebra|Biología|Zoología', JSON.stringify(r));
  ok('grupos: el código solo sale al creador (aunque la base lo enviara a otro)', r[0].code === 'ABCD2345' && r.slice(1).every((g) => g.code === null), JSON.stringify(r));
  ok('grupos: solo campos conocidos', r.every((g) => JSON.stringify(Object.keys(g)) === '["id","name","is_creator","is_class","syllabus","code","member_count"]'), JSON.stringify(r));
  ok('grupos: is_class y temario solo cuentan en una clase (un grupo normal nunca trae temario)', r[0].is_class === false && r[0].syllabus === null && r[1].is_class === true && r[1].syllabus === 'Unidad 1' && r[2].is_class === false && r[2].syllabus === null, JSON.stringify(r));
  const none = await groupsSvc.listGroups(mockDb({ list_groups: data(null) }));
  ok('grupos: sin datos → lista vacía', Array.isArray(none) && none.length === 0);
}
{
  const db = mockDb({ create_group: data({ ok: true, id: GROUP, name: 'Mi clase', code: 'ABCD2345', creator_id: 'x' }) });
  const r = await groupsSvc.createGroup(db, { name: '  Mi clase ' });
  ok('crear grupo: devuelve id, nombre y código', JSON.stringify(r) === JSON.stringify({ id: GROUP, name: 'Mi clase', code: 'ABCD2345' }), JSON.stringify(r));
  ok('crear grupo: manda el nombre a la base (ella lo limpia y valida)', db.calls[0][0] === 'create_group' && db.calls[0][1].p_name === '  Mi clase ');
  for (const bad of [undefined, null, 5, ['x'], 'x'.repeat(201)]) {
    const db2 = mockDb({});
    const o = await outcome(() => groupsSvc.createGroup(db2, { name: bad }));
    ok(`crear grupo: nombre inválido ${JSON.stringify(bad)?.slice(0, 12)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
  }
  const exp = { bad_name: 400, name_not_allowed: 400, too_many_created: 409, too_many_groups: 409, online_off: 409, code_unavailable: 503 };
  for (const [reason, status] of Object.entries(exp)) {
    const o = await outcome(() => groupsSvc.createGroup(mockDb({ create_group: data({ ok: false, reason }) }), { name: 'x' }));
    ok(`crear grupo: ${reason} → ${status}`, o.status === status && o.message.length > 10, JSON.stringify(o));
  }
}

// ---------------------------------------------------------------- grupos: entrar
{
  const db = mockDb({ join_group: data({ ok: true, id: GROUP, name: 'Mi clase', creator_id: 'x' }) });
  const r = await groupsSvc.joinGroup(db, { code: 'abcd-2345' });
  ok('entrar: normaliza el código (guion y minúsculas)', db.calls[0][1].p_code === 'ABCD2345' && JSON.stringify(r) === JSON.stringify({ id: GROUP, name: 'Mi clase' }), JSON.stringify([db.calls, r]));
  for (const bad of [undefined, null, 5, '', 'ABC', 'ABCD23456', 'x'.repeat(41), '--------', '    ', 'ABCD2345' + ' '.repeat(40), 'ABCD-2345' + '-'.repeat(100)]) {
    const db2 = mockDb({});
    const o = await outcome(() => groupsSvc.joinGroup(db2, { code: bad }));
    ok(`entrar: código inválido ${JSON.stringify(bad)?.slice(0, 12)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
  }
  const bc = await outcome(() => groupsSvc.joinGroup(mockDb({ join_group: data({ ok: false, reason: 'bad_code' }) }), { code: 'ABCD2345' }));
  ok('entrar: bad_code dice «grupo», no «amigo»', bc.status === 404 && /grupo con ese código/.test(bc.message) && !/nadie/.test(bc.message), JSON.stringify(bc));
  const fr = await outcome(() => svc.sendRequest(mockDb({ send_friend_request: data({ ok: false, reason: 'bad_code' }) }), { code: 'ABCD2345' }));
  ok('solicitud de amigo: bad_code sigue diciendo «nadie» (el mensaje de grupos no se filtró)', fr.status === 404 && /nadie/.test(fr.message), JSON.stringify(fr));
  const exp = { too_many_attempts: [403, /demasiados/], group_full: [409, /40 personas/], already_member: [409, /Ya estás/], too_many_groups: [409, /5 grupos/], online_off: [409, /modo online/] };
  for (const [reason, [status, re]] of Object.entries(exp)) {
    const o = await outcome(() => groupsSvc.joinGroup(mockDb({ join_group: data({ ok: false, reason }) }), { code: 'ABCD2345' }));
    ok(`entrar: ${reason} → ${status}`, o.status === status && re.test(o.message), JSON.stringify(o));
  }
}

// ---------------------------------------------------------------- grupos: miembros y acciones
{
  const members = [
    { id: 'm1', nickname: 'Zoe', avatar: 'panda', rank_id: 2, rank_name: 'Estudiante', is_creator: false, is_me: false, user_id: 'SECRETO', email: 'x@y.z' },
    { id: 'm2', nickname: null, avatar: null, rank_id: 1, rank_name: 'Novato', is_creator: false, is_me: true },
    { id: 'm3', nickname: 'Álvaro', avatar: 'zorro', rank_id: 1, rank_name: 'Novato', is_creator: true, is_me: false },
    { id: 'm4', nickname: 'ana', avatar: 'gato', rank_id: 3, rank_name: 'Experto', is_creator: false, is_me: false },
  ];
  const db = mockDb({ list_group_members: data({ ok: true, members }) });
  const r = await groupsSvc.listMembers(db, GROUP);
  ok('miembros: primero el creador y luego orden alfabético, sin apodo al final', r.map((m) => m.id).join(',') === 'm3,m4,m1,m2', r.map((m) => m.id).join(','));
  ok('miembros: avatar por defecto', r.find((m) => m.id === 'm2').avatar === DEFAULT_AVATAR);
  ok('miembros: no pasa user_id ni correo aunque la base los enviara', !JSON.stringify(r).includes('SECRETO') && !JSON.stringify(r).includes('x@y.z'));
  ok('miembros: llama a list_group_members con el id', JSON.stringify(db.calls) === JSON.stringify([['list_group_members', { p_group_id: GROUP }]]));
  const nf = await outcome(() => groupsSvc.listMembers(mockDb({ list_group_members: data({ ok: false, reason: 'not_found' }) }), GROUP));
  ok('miembros: grupo ajeno → 404', nf.status === 404);
  const bi = await outcome(() => groupsSvc.listMembers(mockDb({}), 'no-uuid'));
  ok('miembros: id inválido → 400', bi.status === 400);
}
{
  const calls = [
    ['salir', () => groupsSvc.leaveGroup(mockDb({ leave_group: data({ ok: true, group_deleted: true }) }), GROUP), (r) => r.group_deleted === true],
    ['salir (sin borrar)', () => groupsSvc.leaveGroup(mockDb({ leave_group: data({ ok: true }) }), GROUP), (r) => r.group_deleted === false],
    ['cambiar código', () => groupsSvc.regenerateGroupCode(mockDb({ regenerate_group_code: data({ ok: true, code: 'WXYZ2345' }) }), GROUP), (r) => r.code === 'WXYZ2345' && Object.keys(r).length === 1],
    ['expulsar', () => groupsSvc.expelMember(mockDb({ expel_member: data({ ok: true }) }), MEMBER), (r) => r.ok === true],
    ['bloquear miembro', () => groupsSvc.blockMember(mockDb({ block_group_member: data({ ok: true }) }), MEMBER), (r) => r.ok === true],
    ['reportar miembro', () => groupsSvc.reportMember(mockDb({ report_group_member: data({ ok: true }) }), MEMBER, { reason: 'harassment' }), (r) => r.ok === true],
  ];
  for (const [label, fn, test] of calls) ok(`grupos: ${label}`, test(await fn()));
  const rb = mockDb({ report_group_member: data({ ok: true }) });
  await groupsSvc.reportMember(rb, MEMBER, { reason: 'spam' });
  ok('reportar miembro: manda p_member_id y p_reason', JSON.stringify(rb.calls) === JSON.stringify([['report_group_member', { p_member_id: MEMBER, p_reason: 'spam' }]]));
  const badReason = await outcome(() => groupsSvc.reportMember(mockDb({}), MEMBER, { reason: 'x' }));
  ok('reportar miembro: motivo inválido → 400', badReason.status === 400);
  for (const [label, fn] of [['salir', () => groupsSvc.leaveGroup(mockDb({}), 'x')], ['código', () => groupsSvc.regenerateGroupCode(mockDb({}), 'x')], ['expulsar', () => groupsSvc.expelMember(mockDb({}), 'x')], ['bloquear', () => groupsSvc.blockMember(mockDb({}), 'x')], ['reportar', () => groupsSvc.reportMember(mockDb({}), 'x', { reason: 'spam' })]]) {
    const o = await outcome(fn);
    ok(`grupos: ${label} con id inválido → 400`, o.status === 400);
  }
  const nf = await outcome(() => groupsSvc.expelMember(mockDb({ expel_member: data({ ok: false, reason: 'not_found' }) }), MEMBER));
  ok('expulsar: no creador o miembro inexistente → 404', nf.status === 404);
}

// ---------------------------------------------------------------- clases y maestros (fase 11A)
{
  const TCODE = 'ABCD-EFGH-JKLM';
  ok('maestro: teacher_state sin datos → no es maestro', JSON.stringify(await groupsSvc.getTeacherState(mockDb({ teacher_state: data(null) }))) === '{"is_teacher":false}');
  const st = mockDb({ teacher_state: data({ is_teacher: true, user_id: 'x' }) });
  ok('maestro: teacher_state → solo is_teacher', JSON.stringify(await groupsSvc.getTeacherState(st)) === '{"is_teacher":true}' && JSON.stringify(st.calls) === '[["teacher_state",{}]]');
  const db = mockDb({ become_teacher: data({ ok: true }) });
  const r = await groupsSvc.becomeTeacher(db, { code: ' abcd efgh-jklm ' });
  ok('maestro: normaliza el código (sin guiones ni espacios, en mayúsculas) y responde is_teacher', db.calls[0][0] === 'become_teacher' && db.calls[0][1].p_code === 'ABCDEFGHJKLM' && JSON.stringify(r) === '{"is_teacher":true}', JSON.stringify([db.calls, r]));
  for (const bad of [undefined, null, 5, '', 'ABCD', 'ABCDEFGHJKL', 'ABCDEFGHJKLMN', '----', 'x'.repeat(41), 'ABCD-EFGH-JKLM' + ' '.repeat(40), ['ABCDEFGHJKLM']]) {
    const db2 = mockDb({});
    const o = await outcome(() => groupsSvc.becomeTeacher(db2, { code: bad }));
    ok(`maestro: código inválido ${JSON.stringify(bad)?.slice(0, 14)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
  }
  ok('maestro: sin cuerpo → 400', (await outcome(() => groupsSvc.becomeTeacher(mockDb({}), undefined))).status === 400);
  const exp = { bad_teacher_code: [404, /código de maestro/], already_teacher: [409, /ya es de maestro/], too_many_attempts: [403, /demasiados/] };
  for (const [reason, [status, re]] of Object.entries(exp)) {
    const o = await outcome(() => groupsSvc.becomeTeacher(mockDb({ become_teacher: data({ ok: false, reason }) }), { code: TCODE }));
    ok(`maestro: ${reason} → ${status}`, o.status === status && re.test(o.message), JSON.stringify(o));
    ok(`maestro: el mensaje de ${reason} no repite el código`, !o.message.includes('ABCD') && !o.message.includes('JKLM'));
  }
  ok('maestro: sesión inválida → 401', (await outcome(() => groupsSvc.becomeTeacher(mockDb({ become_teacher: rpcError('28000') }), { code: TCODE }))).status === 401);
  ok('maestro: new_teacher_code no se puede pedir desde el servidor', !/new_teacher_code/.test(JSON.stringify(Object.keys(groupsSvc))) && !/new_teacher_code/.test(await (await import('node:fs/promises')).readFile(`${TMP}/src/services/groups.service.js`, 'utf8').then((t) => t.replace(/\/\/.*$/gm, ''))));
}
{
  const db = mockDb({ create_class: data({ ok: true, id: GROUP, name: 'Matemáticas 3A', code: 'ABCD2345', creator_id: 'x' }) });
  const r = await groupsSvc.createClass(db, { name: ' Matemáticas 3A' });
  ok('crear clase: devuelve id, nombre y código', JSON.stringify(r) === JSON.stringify({ id: GROUP, name: 'Matemáticas 3A', code: 'ABCD2345' }), JSON.stringify(r));
  ok('crear clase: llama a create_class con el nombre tal cual (la base lo limpia)', JSON.stringify(db.calls) === JSON.stringify([['create_class', { p_name: ' Matemáticas 3A' }]]));
  for (const bad of [undefined, null, 5, ['x'], 'x'.repeat(201)]) {
    const db2 = mockDb({});
    const o = await outcome(() => groupsSvc.createClass(db2, { name: bad }));
    ok(`crear clase: nombre inválido ${JSON.stringify(bad)?.slice(0, 12)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
  }
  const exp = { not_teacher: 403, too_many_classes: 409, bad_name: 400, name_chars: 400, name_not_allowed: 400, online_off: 409, code_unavailable: 503 };
  for (const [reason, status] of Object.entries(exp)) {
    const o = await outcome(() => groupsSvc.createClass(mockDb({ create_class: data({ ok: false, reason }) }), { name: 'x' }));
    ok(`crear clase: ${reason} → ${status}`, o.status === status && o.message.length > 10, JSON.stringify(o));
  }
  ok('crear clase: too_many_classes dice 10', /10 clases/.test((await outcome(() => groupsSvc.createClass(mockDb({ create_class: data({ ok: false, reason: 'too_many_classes' }) }), { name: 'x' }))).message));
}
{
  const db = mockDb({ set_class_syllabus: data({ ok: true }) });
  const r = await groupsSvc.setSyllabus(db, GROUP, { syllabus: 'Unidad 1\nUnidad 2' });
  ok('temario: llama a set_class_syllabus con el grupo y el texto', JSON.stringify(r) === '{"ok":true}' && JSON.stringify(db.calls) === JSON.stringify([['set_class_syllabus', { p_group_id: GROUP, p_text: 'Unidad 1\nUnidad 2' }]]), JSON.stringify(db.calls));
  const dbn = mockDb({ set_class_syllabus: data({ ok: true }) });
  await groupsSvc.setSyllabus(dbn, GROUP, { syllabus: null });
  await groupsSvc.setSyllabus(dbn, GROUP, {});
  ok('temario: null o sin campo → manda null (quita el temario)', dbn.calls.every((c) => c[1].p_text === null) && dbn.calls.length === 2);
  for (const bad of [5, true, ['x'], { a: 1 }, 'a'.repeat(10001)]) {
    const db2 = mockDb({});
    const o = await outcome(() => groupsSvc.setSyllabus(db2, GROUP, { syllabus: bad }));
    ok(`temario: valor inválido ${JSON.stringify(bad)?.slice(0, 12)} → 400 sin llamar a la base`, o.status === 400 && db2.calls.length === 0, JSON.stringify(o));
  }
  ok('temario: id inválido → 400 sin llamar a la base', (await outcome(() => groupsSvc.setSyllabus(mockDb({}), 'no-es-uuid', { syllabus: 'x' }))).status === 400);
  const long = await outcome(() => groupsSvc.setSyllabus(mockDb({ set_class_syllabus: data({ ok: false, reason: 'bad_syllabus' }) }), GROUP, { syllabus: 'a'.repeat(5001) }));
  ok('temario: la base manda sobre el tope de 5000 → 400 con mensaje', long.status === 400 && /5000/.test(long.message), JSON.stringify(long));
  for (const [reason, status] of Object.entries({ not_teacher: 403, not_found: 404 })) {
    const o = await outcome(() => groupsSvc.setSyllabus(mockDb({ set_class_syllabus: data({ ok: false, reason }) }), GROUP, { syllabus: 'x' }));
    ok(`temario: ${reason} → ${status}`, o.status === status, JSON.stringify(o));
  }
}
{
  const fakeRes = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const find = (method, path) => groupsRouter.routes.find((r) => r.method === method && r.path === path).handlers.at(-1);
  let res = fakeRes();
  await find('POST', '/classes')({ db: mockDb({ create_class: data({ ok: true, id: GROUP, name: 'X', code: 'ABCD2345' }) }), body: { name: 'X' } }, res);
  ok('POST /groups/classes responde 201 con la clase', res.statusCode === 201 && res.body.code === 'ABCD2345', JSON.stringify(res));
  res = fakeRes();
  await find('GET', '/teacher')({ db: mockDb({ teacher_state: data({ is_teacher: true }) }) }, res);
  ok('GET /groups/teacher responde is_teacher', res.statusCode === 200 && res.body.is_teacher === true);
  res = fakeRes();
  await find('POST', '/teacher')({ db: mockDb({ become_teacher: data({ ok: true }) }), body: { code: 'ABCD-EFGH-JKLM' } }, res);
  ok('POST /groups/teacher responde 200 con is_teacher', res.statusCode === 200 && res.body.is_teacher === true);
  res = fakeRes();
  await find('PUT', '/:id/syllabus')({ db: mockDb({ set_class_syllabus: data({ ok: true }) }), params: { id: GROUP }, body: { syllabus: 'x' } }, res);
  ok('PUT /groups/:id/syllabus responde ok', res.statusCode === 200 && res.body.ok === true);
  ok('las rutas del maestro no llevan el código en la URL', !groupsRouter.routes.some((r) => /teacher/.test(r.path ?? '') && /:/.test(r.path)));
}

// ---------------------------------------------------------------- tareas de clase (fase 11B)
const TASK_ID = '9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
{
  const TASK = TASK_ID;
  const row = (o = {}) => ({ id: TASK, title: 'Ejercicios 1 a 10', description: 'Del libro', due_date: '2027-01-15', created_at: '2026-12-20T10:00:00Z', added: false, added_count: 3, ...o });
  const db = mockDb({ list_class_tasks: data({ ok: true, tasks: [row(), row({ id: 'x2', description: null, due_date: null, added_count: null, added: true, user_id: 'no debería salir' })] }) });
  const r = await groupsSvc.listClassTasks(db, GROUP);
  ok('tareas de clase: llama a list_class_tasks con el id de la clase', JSON.stringify(db.calls) === JSON.stringify([['list_class_tasks', { p_group_id: GROUP }]]), JSON.stringify(db.calls));
  ok('tareas de clase: solo campos conocidos (nunca ids ni nombres de alumnos)', r.every((t) => JSON.stringify(Object.keys(t)) === '["id","title","description","due_date","created_at","added","added_count","completed_count"]'), JSON.stringify(r));
  ok('tareas de clase: added_count es número para el maestro y null para un alumno; sin descripción ni fecha → null', r[0].added_count === 3 && r[1].added_count === null && r[1].description === null && r[1].due_date === null && r[1].added === true, JSON.stringify(r));
  ok('tareas de clase: sin tareas → lista vacía', (await groupsSvc.listClassTasks(mockDb({ list_class_tasks: data({ ok: true }) }), GROUP)).length === 0);
  ok('tareas de clase: id inválido → 400 sin llamar a la base', (await outcome(() => groupsSvc.listClassTasks(mockDb({}), 'no-es-uuid'))).status === 400);
  for (const [reason, status] of Object.entries({ not_found: 404, online_off: 409 })) {
    const o = await outcome(() => groupsSvc.listClassTasks(mockDb({ list_class_tasks: data({ ok: false, reason }) }), GROUP));
    ok(`tareas de clase: listar ${reason} → ${status}`, o.status === status, JSON.stringify(o));
  }
}
{
  const db = mockDb({ create_class_task: data({ ok: true, id: TASK_ID }) });
  const r = await groupsSvc.createClassTask(db, GROUP, { title: ' Ejercicios ', description: 'Del libro', due_date: '2027-01-15' });
  ok('publicar: devuelve el id', JSON.stringify(r) === JSON.stringify({ id: TASK_ID }), JSON.stringify(r));
  ok('publicar: manda grupo, título tal cual (la base lo limpia), descripción y fecha', JSON.stringify(db.calls) === JSON.stringify([['create_class_task', { p_group_id: GROUP, p_title: ' Ejercicios ', p_description: 'Del libro', p_due_date: '2027-01-15' }]]), JSON.stringify(db.calls));
  const db2 = mockDb({ create_class_task: data({ ok: true, id: GROUP }) });
  await groupsSvc.createClassTask(db2, GROUP, { title: 'x' });
  await groupsSvc.createClassTask(db2, GROUP, { title: 'x', description: null, due_date: null });
  await groupsSvc.createClassTask(db2, GROUP, { title: 'x', due_date: '' });
  ok('publicar: sin descripción ni fecha (o vacía) → manda null', db2.calls.every((c) => c[1].p_description === null && c[1].p_due_date === null) && db2.calls.length === 3, JSON.stringify(db2.calls));
  const bad = [
    ['sin título', { description: 'x' }], ['título nulo', { title: null }], ['título número', { title: 5 }], ['título vacío', { title: '' }], ['título en blanco', { title: '   ' }],
    ['título enorme', { title: 'a'.repeat(401) }], ['descripción número', { title: 'x', description: 5 }], ['descripción enorme', { title: 'x', description: 'd'.repeat(4001) }],
    ['fecha con otro formato', { title: 'x', due_date: '15/01/2027' }], ['fecha número', { title: 'x', due_date: 20270115 }], ['31 de febrero', { title: 'x', due_date: '2027-02-31' }],
    ['mes 13', { title: 'x', due_date: '2027-13-01' }], ['fecha con hora', { title: 'x', due_date: '2027-01-15T10:00:00Z' }],
  ];
  for (const [label, body] of bad) {
    const db3 = mockDb({});
    const o = await outcome(() => groupsSvc.createClassTask(db3, GROUP, body));
    ok(`publicar: ${label} → 400 sin llamar a la base`, o.status === 400 && db3.calls.length === 0, JSON.stringify(o));
  }
  ok('publicar: sin cuerpo → 400', (await outcome(() => groupsSvc.createClassTask(mockDb({}), GROUP, undefined))).status === 400);
  ok('publicar: id de clase inválido → 400', (await outcome(() => groupsSvc.createClassTask(mockDb({}), 'no-es-uuid', { title: 'x' }))).status === 400);
  ok('publicar: 2000 caracteres de descripción pasan al servidor (la base manda sobre el tope)', (await groupsSvc.createClassTask(mockDb({ create_class_task: data({ ok: true, id: GROUP }) }), GROUP, { title: 'x', description: 'd'.repeat(2000) })).id === GROUP);
  const exp = { not_teacher: [403, /maestros/], not_found: [404, /No se encontr/], bad_title: [400, /200/], bad_description: [400, /2000/], too_many_class_tasks: [409, /30 tareas/] };
  for (const [reason, [status, re]] of Object.entries(exp)) {
    const o = await outcome(() => groupsSvc.createClassTask(mockDb({ create_class_task: data({ ok: false, reason }) }), GROUP, { title: 'x' }));
    ok(`publicar: ${reason} → ${status}`, o.status === status && re.test(o.message), JSON.stringify(o));
  }
}
{
  const dbd = mockDb({ delete_class_task: data({ ok: true }) });
  ok('borrar tarea de clase: llama a delete_class_task y responde ok', JSON.stringify(await groupsSvc.deleteClassTask(dbd, TASK_ID)) === '{"ok":true}' && JSON.stringify(dbd.calls) === JSON.stringify([['delete_class_task', { p_id: TASK_ID }]]));
  ok('borrar tarea de clase: id inválido → 400', (await outcome(() => groupsSvc.deleteClassTask(mockDb({}), 'x'))).status === 400);
  for (const [reason, status] of Object.entries({ not_teacher: 403, not_found: 404 })) {
    const o = await outcome(() => groupsSvc.deleteClassTask(mockDb({ delete_class_task: data({ ok: false, reason }) }), TASK_ID));
    ok(`borrar tarea de clase: ${reason} → ${status}`, o.status === status, JSON.stringify(o));
  }
  const dba = mockDb({ add_class_task: data({ ok: true, task_id: GROUP, user_id: 'no debería salir' }) });
  const r = await groupsSvc.addClassTask(dba, TASK_ID);
  ok('agregar a mis tareas: llama a add_class_task y devuelve solo el id de la tarea nueva', JSON.stringify(r) === JSON.stringify({ task_id: GROUP }) && JSON.stringify(dba.calls) === JSON.stringify([['add_class_task', { p_id: TASK_ID }]]), JSON.stringify([r, dba.calls]));
  ok('agregar a mis tareas: id inválido → 400', (await outcome(() => groupsSvc.addClassTask(mockDb({}), 'x'))).status === 400);
  for (const [reason, status, re] of [['already_added', 409, /Ya agregaste/], ['not_found', 404, /No se encontr/], ['online_off', 409, /modo online/]]) {
    const o = await outcome(() => groupsSvc.addClassTask(mockDb({ add_class_task: data({ ok: false, reason }) }), TASK_ID));
    ok(`agregar a mis tareas: ${reason} → ${status}`, o.status === status && re.test(o.message), JSON.stringify(o));
  }
  const cap = await outcome(() => groupsSvc.addClassTask(mockDb({ add_class_task: rpcError('54000', 'Llegaste al límite de 300 tareas abiertas. Completa o borra alguna para seguir.') }), TASK_ID));
  ok('agregar a mis tareas: el tope de 300 tareas abiertas llega como 422 con su mensaje', cap.status === 422 && /300 tareas abiertas/.test(cap.message), JSON.stringify(cap));
  ok('agregar a mis tareas: sesión inválida → 401', (await outcome(() => groupsSvc.addClassTask(mockDb({ add_class_task: rpcError('28000') }), TASK_ID))).status === 401);
}
{
  const fakeRes = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const find = (method, path) => groupsRouter.routes.find((r) => r.method === method && r.path === path).handlers.at(-1);
  const T = TASK_ID;
  let res = fakeRes();
  await find('GET', '/:id/tasks')({ db: mockDb({ list_class_tasks: data({ ok: true, tasks: [] }) }), params: { id: GROUP } }, res);
  ok('GET /groups/:id/tasks responde la lista', res.statusCode === 200 && Array.isArray(res.body));
  res = fakeRes();
  await find('POST', '/:id/tasks')({ db: mockDb({ create_class_task: data({ ok: true, id: T }) }), params: { id: GROUP }, body: { title: 'x' } }, res);
  ok('POST /groups/:id/tasks responde 201 con el id', res.statusCode === 201 && res.body.id === T);
  res = fakeRes();
  await find('DELETE', '/tasks/:taskId')({ db: mockDb({ delete_class_task: data({ ok: true }) }), params: { taskId: T } }, res);
  ok('DELETE /groups/tasks/:taskId responde ok', res.statusCode === 200 && res.body.ok === true);
  res = fakeRes();
  await find('POST', '/tasks/:taskId/add')({ db: mockDb({ add_class_task: data({ ok: true, task_id: GROUP }) }), params: { taskId: T } }, res);
  ok('POST /groups/tasks/:taskId/add responde el id de la tarea nueva', res.statusCode === 200 && res.body.task_id === GROUP);
}

// ---------------------------------------------------------------- progreso de la clase (fase 11C)
{
  const S = (o = {}) => ({ id: 'm-1', nickname: 'Carlos', avatar: 'gato', shared: true, tasks: [{ id: TASK_ID, status: 'completed', verified: true, on_time: true }], ...o });
  const raw = {
    ok: true,
    class_tasks: [{ id: TASK_ID, title: 'Ejercicios 1 a 10', due_date: '2027-01-15', description: 'no debería salir' }, { id: 'ct-2', title: 'Repaso' }],
    students: [
      S({ id: 'm-3', nickname: 'Zoe', avatar: null, tasks: [{ id: TASK_ID, status: 'in_progress', verified: false, on_time: null }] }),
      S({ id: 'm-2', nickname: 'Ana', shared: false, tasks: [{ id: TASK_ID, status: 'completed', verified: true, on_time: true }], user_id: 'no debería salir', email: 'a@b.c' }),
      S({ id: 'm-4', nickname: null, tasks: [] }),
      S(),
    ],
  };
  const db = mockDb({ class_progress: data(raw) });
  const r = await groupsSvc.getClassProgress(db, GROUP);
  ok('progreso: llama a class_progress con el id de la clase', JSON.stringify(db.calls) === JSON.stringify([['class_progress', { p_group_id: GROUP }]]), JSON.stringify(db.calls));
  ok('progreso: las tareas de clase traen solo id, título y fecha (sin descripción; sin fecha → null)', JSON.stringify(r.class_tasks) === JSON.stringify([{ id: TASK_ID, title: 'Ejercicios 1 a 10', due_date: '2027-01-15' }, { id: 'ct-2', title: 'Repaso', due_date: null }]), JSON.stringify(r.class_tasks));
  ok('progreso: los alumnos salen en orden alfabético y quien no tiene apodo, al final', r.students.map((x) => x.id).join() === 'm-2,m-1,m-3,m-4', r.students.map((x) => x.id).join());
  ok('progreso: cada alumno trae solo id, apodo, avatar, shared y tasks (nunca user_id ni correo)', r.students.every((x) => JSON.stringify(Object.keys(x)) === '["id","nickname","avatar","shared","tasks"]') && !/no deber|a@b\.c/.test(JSON.stringify(r)), JSON.stringify(r));
  ok('progreso: un alumno sin aviso nuevo sale con shared false y tasks null, aunque la base mande tareas', r.students[0].shared === false && r.students[0].tasks === null, JSON.stringify(r.students[0]));
  ok('progreso: cada tarea trae solo id, status, verified y on_time', r.students.filter((x) => x.tasks).flatMap((x) => x.tasks).every((t) => JSON.stringify(Object.keys(t)) === '["id","status","verified","on_time"]'));
  ok('progreso: sin avatar sale el de por omisión', r.students.find((x) => x.id === 'm-3').avatar === DEFAULT_AVATAR, JSON.stringify(r.students.find((x) => x.id === 'm-3')));
  const t3 = r.students.find((x) => x.id === 'm-3').tasks[0];
  ok('progreso: en progreso, sin verificar, a tiempo desconocido → null', t3.status === 'in_progress' && t3.verified === false && t3.on_time === null, JSON.stringify(t3));
  const odd = await groupsSvc.getClassProgress(mockDb({ class_progress: data({ ok: true, class_tasks: [], students: [S({ tasks: [{ id: 'a', status: 'raro', verified: 'sí', on_time: 'sí' }, { id: 'b', status: 'completed', verified: 'sí', on_time: 'sí' }] })] }) }), GROUP);
  ok('progreso: un estado desconocido se descarta y verified/on_time que no son booleanos se vuelven false/null', odd.students[0].tasks.length === 1 && odd.students[0].tasks[0].verified === false && odd.students[0].tasks[0].on_time === null, JSON.stringify(odd));
  const empty = await groupsSvc.getClassProgress(mockDb({ class_progress: data({ ok: true }) }), GROUP);
  ok('progreso: sin datos → listas vacías', JSON.stringify(empty) === '{"class_tasks":[],"students":[]}', JSON.stringify(empty));
  ok('progreso: id inválido → 400 sin llamar a la base', (await outcome(() => groupsSvc.getClassProgress(mockDb({}), 'no-es-uuid'))).status === 400);
  for (const [reason, status] of Object.entries({ not_teacher: 403, not_found: 404, online_off: 409 })) {
    const o = await outcome(() => groupsSvc.getClassProgress(mockDb({ class_progress: data({ ok: false, reason }) }), GROUP));
    ok(`progreso: ${reason} → ${status}`, o.status === status, JSON.stringify(o));
  }
  const list = await groupsSvc.listClassTasks(mockDb({ list_class_tasks: data({ ok: true, tasks: [{ id: TASK_ID, title: 'x', added: true, added_count: 4, completed_count: 2 }, { id: 'x2', title: 'y', completed_count: 'dos' }] }) }), GROUP);
  ok('tareas de clase: completed_count es número para el maestro y null si no es un número entero', list[0].completed_count === 2 && list[1].completed_count === null, JSON.stringify(list));
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await groupsRouter.routes.find((x) => x.method === 'GET' && x.path === '/:id/progress').handlers.at(-1)({ db: mockDb({ class_progress: data(raw) }), params: { id: GROUP } }, res);
  ok('GET /groups/:id/progress responde el progreso', res.statusCode === 200 && Array.isArray(res.body.students) && res.body.students.length === 4 && Array.isArray(res.body.class_tasks), JSON.stringify(res));
}

// ---------------------------------------------------------------- rutas
{
  const find = (router, method, path) => router.routes.find((r) => r.method === method && r.path === path);
  const need = [['POST', '/invite'], ['DELETE', '/invite'], ['POST', '/invite/preview'], ['POST', '/invite/accept'], ['POST', '/friendships/:id/report']];
  for (const [m, p] of need) ok(`ruta online ${m} ${p}`, Boolean(find(onlineRouter, m, p)));
  ok('ninguna ruta de invitación lleva el token en la URL', !onlineRouter.routes.some((r) => /token/i.test(r.path ?? '')));
  const gneed = [['GET', '/'], ['POST', '/'], ['GET', '/teacher'], ['POST', '/teacher'], ['POST', '/classes'], ['PUT', '/:id/syllabus'], ['GET', '/:id/tasks'], ['POST', '/:id/tasks'], ['GET', '/:id/progress'], ['GET', '/:id/goal'], ['DELETE', '/tasks/:taskId'], ['POST', '/tasks/:taskId/add'], ['POST', '/join'], ['GET', '/:id/members'], ['POST', '/:id/leave'], ['POST', '/:id/code'], ['POST', '/members/:memberId/expel'], ['POST', '/members/:memberId/block'], ['POST', '/members/:memberId/report'], ['GET', '/:id/quiz-results'], ['PATCH', '/:id'], ['DELETE', '/:id']];
  for (const [m, p] of gneed) ok(`ruta grupos ${m} ${p}`, Boolean(find(groupsRouter, m, p)));
  ok('grupos: solo las rutas acordadas (fase 12 suma renombrar, borrar y calificaciones; fase 13 suma la meta de la semana; el único PUT es el temario)', groupsRouter.routes.length === gneed.length && groupsRouter.routes.filter((r) => r.method === 'PATCH').length === 1 && groupsRouter.routes.filter((r) => r.method === 'PUT').length === 1 && groupsRouter.routes.filter((r) => r.method === 'DELETE').length === 2, String(groupsRouter.routes.length));
  ok('ninguna ruta de grupos lleva el código en la URL', !groupsRouter.routes.some((r) => /code$/.test(r.path) && r.method === 'GET'));
  const use = indexRouter.routes.filter((r) => r.method === 'USE');
  const iAuth = use.findIndex((r) => r.args[0] === requireAuth);
  const iGroups = use.findIndex((r) => r.args[0] === '/groups');
  ok('/groups está montado y después de requireAuth', iGroups > iAuth && iAuth >= 0, `${iAuth} ${iGroups}`);
  // los manejadores llaman al servicio con el cuerpo y responden
  const h = find(groupsRouter, 'POST', '/').handlers.at(-1);
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await h({ db: mockDb({ create_group: data({ ok: true, id: GROUP, name: 'X', code: 'ABCD2345' }) }), body: { name: 'X' } }, res);
  ok('POST /groups responde 201 con el grupo', res.statusCode === 201 && res.body.code === 'ABCD2345', JSON.stringify(res));
  const res2 = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await find(groupsRouter, 'POST', '/join').handlers.at(-1)({ db: mockDb({ join_group: data({ ok: true, id: GROUP, name: 'X' }) }), body: { code: 'ABCD2345' } }, res2);
  ok('POST /groups/join responde 200', res2.statusCode === 200 && res2.body.id === GROUP);
  const res3 = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await find(onlineRouter, 'POST', '/invite/accept').handlers.at(-1)({ db: mockDb({ accept_friend_invite: data({ ok: true, id: ID, nickname: 'A', avatar: 'panda' }) }), body: { token: TOKEN } }, res3);
  ok('POST /online/invite/accept responde la amistad', res3.body?.id === ID);
}

console.log(`\n${pass}/${pass + fail} comprobaciones correctas`);
process.exit(fail ? 1 : 0);
