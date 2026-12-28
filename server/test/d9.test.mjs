// Pruebas de la fase 9D en Node: nombres de grupo y borrar la cuenta con contraseña (base y Express simulados).
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-srv9d');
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

const online = await import(url(`${TMP}/src/services/online.service.js`));
const groups = await import(url(`${TMP}/src/services/groups.service.js`));
const accountRouter = (await import(url(`${TMP}/src/routes/account.js`))).default;
const { requireAuth, forgetToken } = await import(url(`${TMP}/src/middleware/auth.js`));
const { errorHandler } = await import(url(`${TMP}/src/middleware/errorHandler.js`));

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
const data = (value) => ({ data: value, error: null });
function mockDb(responses = {}) {
  const calls = [];
  return { calls, async rpc(name, args) { calls.push([name, args]); const r = responses[name]; return (typeof r === 'function' ? r(args) : r) ?? { data: null, error: null }; } };
}
const fakeRes = () => ({ statusCode: 200, body: undefined, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } });

// ---------------------------------------------------------------- borrar cuenta: validación en el servidor
const PW = 'clave-de-prueba-123';
for (const bad of [undefined, {}, { confirm: 'BORRAR' }, { confirm: 'BORRAR', password: '' }, { confirm: 'BORRAR', password: null }, { confirm: 'BORRAR', password: 12345678 }, { confirm: 'BORRAR', password: ['x'] }, { confirm: 'BORRAR', password: { a: 1 } }, { confirm: 'BORRAR', password: true }]) {
  const db = mockDb(); const r = await outcome(() => online.deleteAccount(db, bad));
  ok(`borrar cuenta con ${JSON.stringify(bad)} → 400 sin tocar la base`, r.status === 400 && db.calls.length === 0, JSON.stringify(r));
}
{
  const db = mockDb(); const r = await outcome(() => online.deleteAccount(db, { confirm: 'borrar', password: PW }));
  ok('sin la palabra BORRAR (aunque haya contraseña) → 400 sin tocar la base', r.status === 400 && db.calls.length === 0 && /BORRAR/.test(r.message), JSON.stringify(r));
  const r2 = await outcome(() => online.deleteAccount(mockDb(), { confirm: 'BORRAR' }));
  ok('el mensaje de contraseña faltante no menciona otra cosa', r2.status === 400 && /contraseña/i.test(r2.message), r2.message);
}
{
  const db = mockDb({ delete_my_account: data({ ok: true }) });
  const r = await online.deleteAccount(db, { confirm: 'BORRAR', password: PW, user_id: 'otra', email: 'x@y.z', p_password: 'otra-clave', id: 'x' });
  ok('llama a delete_my_account con SOLO p_password (nada que apunte a otra persona)', JSON.stringify(db.calls) === JSON.stringify([['my_photo_paths', {}], ['delete_my_account', { p_password: PW }]]) && JSON.stringify(r) === '{"ok":true}', JSON.stringify(db.calls));
  ok('la respuesta no devuelve la contraseña', !JSON.stringify(r).includes(PW));
  const odd = ' con espacios y ñ 😀 ';
  const db2 = mockDb({ delete_my_account: data({ ok: true }) });
  await online.deleteAccount(db2, { confirm: 'BORRAR', password: odd });
  ok('la contraseña viaja tal cual (sin recortar ni cambiar)', db2.calls.at(-1)[1].p_password === odd, JSON.stringify(db2.calls));
}
{
  const wrong = await outcome(() => online.deleteAccount(mockDb({ delete_my_account: data({ ok: false, reason: 'wrong_password' }) }), { confirm: 'BORRAR', password: PW }));
  ok('contraseña incorrecta → 403 «La contraseña no es correcta» (403 y no 401: no cierra la sesión)', wrong.status === 403 && wrong.message === 'La contraseña no es correcta', JSON.stringify(wrong));
  const many = await outcome(() => online.deleteAccount(mockDb({ delete_my_account: data({ ok: false, reason: 'too_many_password_attempts' }) }), { confirm: 'BORRAR', password: PW }));
  ok('demasiados intentos → 403 con 15 minutos (no 429, que el cliente traduce a «espera unos segundos»)', many.status === 403 && /15 minutos/.test(many.message), JSON.stringify(many));
  ok('el mensaje de demasiados intentos de contraseña no es el de los códigos de amigo (1 hora)', !/hora/.test(many.message) && !/códigos/.test(many.message));
  const friend = await outcome(() => online.rpcAction(mockDb({ x: data({ ok: false, reason: 'too_many_attempts' }) }), 'x', {}));
  ok('el motivo too_many_attempts de los códigos de amigo sigue igual (1 hora)', friend.status === 403 && /hora/.test(friend.message), JSON.stringify(friend));
  for (const m of [wrong.message, many.message]) ok(`ningún mensaje de error contiene la contraseña («${m.slice(0, 25)}…»)`, !m.includes(PW));
  const err = await outcome(() => online.deleteAccount(mockDb({ delete_my_account: { data: null, error: { code: '28000', message: 'x' } } }), { confirm: 'BORRAR', password: PW }));
  ok('sesión inválida en la base → 401', err.status === 401, JSON.stringify(err));
  const boom = await outcome(() => online.deleteAccount(mockDb({ delete_my_account: { data: null, error: { code: 'XX000', message: `boom ${PW}` } } }), { confirm: 'BORRAR', password: PW }));
  ok('un error inesperado de la base no devuelve la contraseña al cliente', !JSON.stringify(boom).includes('boom ' + PW) || boom.status >= 500, JSON.stringify(boom));
}

// ---------------------------------------------------------------- la ruta
{
  const route = accountRouter.routes.find((r) => r.method === 'POST' && r.path === '/delete');
  const run = async (db, body, token = 't0ken') => {
    const req = { body, db, user: { id: 'u1' }, headers: { authorization: `Bearer ${token}` } };
    const res = fakeRes();
    try { await route.handlers[0](req, res); } catch (e) { errorHandler(e, req, res, () => {}); }
    return res;
  };
  const logs = []; const origErr = console.error; const origWarn = console.warn; const origLog = console.log;
  console.error = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' ')); console.log = (...a) => { if (a[0] !== undefined) logs.push(a.join(' ')); };
  const bad = await run(mockDb({ delete_my_account: data({ ok: false, reason: 'wrong_password' }) }), { confirm: 'BORRAR', password: PW });
  const none = await run(mockDb(), { confirm: 'BORRAR' });
  const boom = await run(mockDb({ delete_my_account: { data: null, error: { code: 'XX000', message: 'fallo interno de la base' } } }), { confirm: 'BORRAR', password: PW });
  console.error = origErr; console.warn = origWarn; console.log = origLog;
  ok('POST /account/delete con contraseña incorrecta → 403 con mensaje y el cuerpo no trae la contraseña', bad.statusCode === 403 && bad.body.error === 'La contraseña no es correcta' && !JSON.stringify(bad.body).includes(PW), JSON.stringify(bad));
  ok('POST /account/delete sin contraseña → 400', none.statusCode === 400, JSON.stringify(none));
  ok('un error 500 de la base responde genérico', boom.statusCode >= 500 && !JSON.stringify(boom.body).includes(PW), JSON.stringify(boom));
  ok('la contraseña no aparece en ningún registro del servidor', !logs.some((l) => l.includes(PW)), logs.join('|').slice(0, 300));
  // el token solo se olvida si la cuenta de verdad se borró
  globalThis.__getUserCalls = 0;
  const jwt = (() => { const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); return `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ exp: Math.floor(Date.now() / 1000) + 3600, aud: 'authenticated', iss: 'http://localhost:54321/auth/v1', sub: '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d' })}.sig`; })();
  const call = async () => { const req = { headers: { authorization: `Bearer ${jwt}` } }; await requireAuth(req, {}, () => {}); };
  await call(); await call();
  const base = globalThis.__getUserCalls;
  await run(mockDb({ delete_my_account: data({ ok: false, reason: 'wrong_password' }) }), { confirm: 'BORRAR', password: 'mala' }, jwt);
  await call();
  ok('contraseña incorrecta: el token NO se olvida (la cuenta sigue y la sesión sigue válida)', globalThis.__getUserCalls === base, `${globalThis.__getUserCalls} vs ${base}`);
  const okRes = await run(mockDb({ delete_my_account: data({ ok: true }) }), { confirm: 'BORRAR', password: PW }, jwt);
  await call();
  ok('cuenta borrada: 200 y el token se olvida (se vuelve a validar)', okRes.statusCode === 200 && globalThis.__getUserCalls === base + 1, `${okRes.statusCode} ${globalThis.__getUserCalls}`);
}

// ---------------------------------------------------------------- nombres de grupo
{
  const REASON = (reason) => mockDb({ create_group: data({ ok: false, reason }) });
  const chars = await outcome(() => groups.createGroup(REASON('name_chars'), { name: '📚 x' }));
  ok('name_chars → 400 y explica los caracteres permitidos', chars.status === 400 && /letras, números, espacios y \. _ -/.test(chars.message), JSON.stringify(chars));
  const len = await outcome(() => groups.createGroup(REASON('bad_name'), { name: '' }));
  ok('bad_name sigue diciendo 1 a 40 caracteres', len.status === 400 && /entre 1 y 40/.test(len.message), JSON.stringify(len));
  const off = await outcome(() => groups.createGroup(REASON('name_not_allowed'), { name: 'x' }));
  ok('name_not_allowed sigue igual', off.status === 400 && /no está permitido/.test(off.message), JSON.stringify(off));
  ok('los tres mensajes de nombre son distintos entre sí', new Set([chars.message, len.message, off.message]).size === 3);
  const db = mockDb({ create_group: data({ ok: true, id: 'g1', name: 'Cálculo 3B', code: 'ABCD2345' }) });
  const r = await groups.createGroup(db, { name: 'Cálculo 3B' });
  ok('un nombre válido se manda tal cual a la base (la regla vive en la base)', JSON.stringify(db.calls) === JSON.stringify([['create_group', { p_name: 'Cálculo 3B' }]]) && r.name === 'Cálculo 3B', JSON.stringify(db.calls));
  for (const bad of [undefined, {}, { name: 5 }, { name: null }, { name: 'x'.repeat(201) }]) {
    const d = mockDb(); const o = await outcome(() => groups.createGroup(d, bad));
    ok(`createGroup con ${JSON.stringify(bad)?.slice(0, 30)} → 400 sin tocar la base`, o.status === 400 && d.calls.length === 0, JSON.stringify(o));
  }
}

// ---------------------------------------------------------------- SQL, servidor y cliente dicen lo mismo
{
  const schema = read('db/schema.sql');
  const migration = read('server/test/fixtures/migracion-fase-9d.sql');
  const delFn = schema.match(/create or replace function public\.delete_my_account\(p_password text\)[\s\S]*?\n\$\$;/)[0];
  const grpFn = schema.match(/create or replace function public\.create_group\(p_name text\)[\s\S]*?\n\$\$;/)[0];
  const ruleBlock = schema.slice(schema.indexOf('-- Nombres de grupo: caracteres permitidos (fase 9D)'), schema.indexOf('-- Clases y maestros (fase 11A)')).replace(/(?:\n-- ?-*)+\s*$/, '\n');
  const sqlReasons = (t) => [...t.matchAll(/'reason',\s*'([a-z_]+)'/g)].map((m) => m[1]);
  const serverSrc = read('server/src/services/online.service.js');
  const known = new Set([...serverSrc.matchAll(/^\s{2}([a-z_]+):\s*\[\d{3},/gm)].map((m) => m[1]));
  for (const [name, fn] of [['delete_my_account', delFn], ['create_group', grpFn]]) {
    const missing = sqlReasons(fn).filter((r) => !known.has(r));
    ok(`${name}: todos sus motivos tienen mensaje en el servidor`, missing.length === 0, missing.join());
  }
  ok('delete_my_account: motivos = too_many_password_attempts, wrong_password (y nada más)', JSON.stringify([...new Set(sqlReasons(delFn))].sort()) === '["too_many_password_attempts","wrong_password"]', JSON.stringify(sqlReasons(delFn)));
  ok('la migración trae el mismo delete_my_account y create_group que el schema', migration.includes(delFn) && migration.includes(grpFn));
  ok('la migración trae el bloque de la regla de nombres tal cual', migration.includes(ruleBlock.slice(ruleBlock.indexOf('create or replace function public.group_name_is_valid'))));
  ok('el schema quita la función vieja y ya no la crea ni le da permisos', /drop function if exists public\.delete_my_account\(\);/.test(schema) && !/create or replace function public\.delete_my_account\(\)/.test(schema) && !/(grant execute|revoke all) on function public\.delete_my_account\(\)/.test(schema));
  ok('la migración quita la función vieja', /drop function if exists public\.delete_my_account\(\);/.test(migration));
  const code = (t) => t.replace(/--.*$/gm, '');
  ok('delete_my_account: SECURITY DEFINER con search_path vacío', /delete_my_account\(p_password text\)\s+returns jsonb\s+language plpgsql\s+security definer\s+set search_path = ''/.test(delFn));
  ok('la contraseña se compara con crypt contra el hash y nunca se guarda ni se registra', /extensions\.crypt\(p_password, v_hash\)/.test(delFn) && !/raise (notice|warning|log|info)/i.test(delFn) && !/insert into [^;]*p_password/i.test(code(delFn)));
  ok('tope: 5 intentos en 15 minutos con bloqueo por cuenta', /c_max_fails\s+constant integer := 5/.test(delFn) && /interval '15 minutes'/.test(delFn) && /pg_advisory_xact_lock/.test(delFn));
  ok('el mensaje del servidor dice 15 minutos (igual que la base)', /15 minutos/.test(serverSrc.match(/too_many_password_attempts:.*/)[0]));
  ok('solo authenticated puede ejecutar delete_my_account(text)', schema.includes('revoke all on function public.delete_my_account(text) from public, anon, authenticated;') && schema.includes('grant execute on function public.delete_my_account(text) to authenticated;'));
  ok('account_delete_attempts: RLS activa y sin ningún GRANT', /alter table public\.account_delete_attempts enable row level security;/.test(schema) && /revoke all on table public\.account_delete_attempts from public, anon, authenticated;/.test(schema) && !/grant [a-z, ]+ on (table )?public\.account_delete_attempts/i.test(schema));
  ok('la regla de nombres NO es un CHECK (rompería pass_group_on con un grupo viejo)', !/check\s*\(\s*public\.group_name_is_valid/i.test(code(schema)) && /before insert or update of name on public\.study_groups/.test(schema));
  // la misma regla que el apodo (menos la longitud)
  const nickRe = schema.match(/nickname ~ '(\^\[A-Za-z0-9[^']+\$)'/)[1];
  ok('group_name_is_valid usa exactamente los caracteres del apodo', ruleBlock.includes(`p_name ~ '${nickRe}'`), nickRe);
  ok('el SQL nuevo no usa claves secretas ni service_role', !/service_role|sb_secret/i.test(ruleBlock + delFn));
  // pgcrypto
  ok('se instala pgcrypto en el esquema extensions (si falta) antes de usarlo', schema.indexOf('create extension if not exists pgcrypto with schema extensions;') > -1 && schema.indexOf('create extension if not exists pgcrypto') < schema.indexOf('create or replace function public.delete_my_account(p_password text)'));

  // ---- cliente
  const dlg = read('client/js/onlineDialogs.js');
  const prof = read('client/js/views/profileView.js');
  const soc = read('client/js/socialDialogs.js');
  ok('el diálogo pide la contraseña (type password, current-password) y la manda a onConfirm', /id: 'delete-password'/.test(dlg) && /type: 'password'/.test(dlg) && /autocomplete: 'current-password'/.test(dlg) && /await onConfirm\(password\.value\)/.test(dlg));
  ok('el botón de borrar exige contraseña Y la palabra BORRAR', /password\.value !== '' && input\.value\.trim\(\)\.toUpperCase\(\) === CONFIRM_WORD/.test(dlg));
  ok('la contraseña no se guarda en ningún almacenamiento ni consola', !/(localStorage|sessionStorage|console\.)[^;\n]*password/i.test(dlg + prof));
  ok('profileView manda { confirm, password }', /onConfirm: async \(password\) =>/.test(prof) && /api\.post\('\/account\/delete', \{ confirm: CONFIRM_WORD, password \}\)/.test(prof));
  ok('el diálogo de crear grupo explica los caracteres permitidos y lo enlaza con aria-describedby', /id: 'group-name-hint'/.test(soc) && /'aria-describedby': 'group-name-hint group-name-error'/.test(soc) && /Letras, números, espacios y \. _ -/.test(soc));
  ok('el cliente sigue sin usar innerHTML en estos archivos', !/innerHTML/.test(dlg + soc));
}

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
