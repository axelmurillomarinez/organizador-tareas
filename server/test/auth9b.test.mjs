// Fase 9B: revisión local del token, tope global de validaciones, límite por persona y cabeceras de seguridad.
// Express, dotenv, cors y @supabase/supabase-js son simulados (aquí no hay red ni paquetes).
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-srv9b');
rmSync(TMP, { recursive: true, force: true });
for (const name of ['express', 'dotenv', 'cors', '@supabase/supabase-js']) mkdirSync(`${TMP}/node_modules/${name}`, { recursive: true });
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
export default function express() {
  const app = { uses: [], disabled: [] };
  app.disable = (name) => app.disabled.push(name);
  app.use = (...args) => app.uses.push(args);
  return app;
}
express.raw = () => function rawParser() {};
express.json = () => function jsonParser() {};
express.static = () => function staticFiles() {};
`);
writeFileSync(`${TMP}/node_modules/dotenv/config.js`, '');
writeFileSync(`${TMP}/node_modules/cors/index.js`, 'export default () => function corsMiddleware() {};');
writeFileSync(`${TMP}/node_modules/@supabase/supabase-js/index.js`, `
globalThis.__getUserCalls = 0;
globalThis.__getUser = async () => ({ data: { user: { id: 'u1' } }, error: null });
export function createClient() { return { auth: { getUser: async (t) => { globalThis.__getUserCalls++; return globalThis.__getUser(t); } } }; }
`);
cpSync(`${ROOT}/server/src`, `${TMP}/src`, { recursive: true });
process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';

const auth = await import(url(`${TMP}/src/middleware/auth.js`));
const { requireAuth, tokenLooksValid, MAX_VALIDATIONS_PER_MINUTE } = auth;
const { limitPerUser, MAX_REQUESTS_PER_MINUTE } = await import(url(`${TMP}/src/middleware/rateLimit.js`));
const { securityHeaders, SECURITY_HEADERS } = await import(url(`${TMP}/src/middleware/securityHeaders.js`));
const indexRouter = (await import(url(`${TMP}/src/routes/index.js`))).default;
const app = (await import(url(`${TMP}/src/app.js`))).default;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const read = (rel) => readFileSync(`${ROOT}/${rel}`, 'utf8').replace(/\r\n/g, '\n');

// reloj falso: todo el tiempo sale de Date.now()
const realNow = Date.now;
let clock = 1_900_000_000_000;
Date.now = () => clock;
const nowSec = () => Math.floor(clock / 1000);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
let seq = 0;
const UID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function jwt(over = {}, header = { alg: 'ES256', typ: 'JWT' }) {
  seq += 1;
  const payload = { iss: 'http://localhost:54321/auth/v1', aud: 'authenticated', sub: UID(seq), exp: nowSec() + 3600, role: 'authenticated', jti: `t${seq}`, ...over };
  for (const k of Object.keys(payload)) if (payload[k] === undefined) delete payload[k];
  return `${b64(header)}.${b64(payload)}.firma`;
}
const outcome = async (fn) => { try { await fn(); return { threw: false }; } catch (e) { return { threw: true, status: e.status, message: e.message }; } };
function makeRes() {
  const headers = {};
  return { headers, statusCode: 200, body: undefined, set(k, v) { headers[k] = v; return this; }, setHeader(k, v) { headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
async function call(token, res = makeRes()) {
  const req = { headers: token === undefined ? {} : { authorization: `Bearer ${token}` } };
  let nexted = false;
  const out = await outcome(() => requireAuth(req, res, () => { nexted = true; }));
  return { ...out, nexted, req, res };
}
const warns = [];
const realWarn = console.warn;
console.warn = (...a) => { warns.push(a.join(' ')); };

// ---------------------------------------------------------------- tokenLooksValid
{
  const good = jwt();
  ok('token: uno bien formado (como los de Supabase) pasa', tokenLooksValid(good) === true);
  ok('token: no es un JWT (sin puntos / vacío / dos partes)', ['', 'abc', 'a.b', 'a.b.c.d'].every((t) => tokenLooksValid(t) === false));
  ok('token: encabezado o contenido que no es JSON', tokenLooksValid('###.###.x') === false && tokenLooksValid(`${b64({ alg: 'ES256' })}.${Buffer.from('no json').toString('base64url')}.x`) === false);
  ok('token: contenido JSON que no es un objeto (null, número, texto)', ['null', '7', '"x"'].every((v) => tokenLooksValid(`${b64({ alg: 'ES256' })}.${Buffer.from(v).toString('base64url')}.x`) === false));
  ok('token: alg «none» (o NONE) no pasa', tokenLooksValid(jwt({}, { alg: 'none' })) === false && tokenLooksValid(jwt({}, { alg: 'NONE' })) === false);
  ok('token: sin alg o alg que no es texto no pasa', tokenLooksValid(jwt({}, {})) === false && tokenLooksValid(jwt({}, { alg: 5 })) === false);
  ok('token: HS256 y RS256 también pasan (la firma no se revisa aquí)', tokenLooksValid(jwt({}, { alg: 'HS256' })) === true && tokenLooksValid(jwt({}, { alg: 'RS256' })) === true);
  ok('token: vencido no pasa', tokenLooksValid(jwt({ exp: nowSec() - 1 })) === false);
  ok('token: exp justo ahora ya está vencido (borde)', tokenLooksValid(jwt({ exp: nowSec() })) === false && tokenLooksValid(jwt({ exp: nowSec() + 1 })) === true);
  ok('token: sin exp o con exp en texto no pasa', tokenLooksValid(jwt({ exp: undefined })) === false && tokenLooksValid(jwt({ exp: String(nowSec() + 99) })) === false);
  ok('token: audiencia distinta de authenticated no pasa (clave anon, servicio)', tokenLooksValid(jwt({ aud: 'anon' })) === false && tokenLooksValid(jwt({ aud: undefined })) === false && tokenLooksValid(jwt({ aud: ['authenticated'] })) === false);
  ok('token: sin sub o con sub que no es UUID no pasa', tokenLooksValid(jwt({ sub: undefined })) === false && tokenLooksValid(jwt({ sub: 'u1' })) === false && tokenLooksValid(jwt({ sub: `${UID(1)}x` })) === false && tokenLooksValid(jwt({ sub: 12 })) === false);
  ok('token: emisor que no es de Supabase Auth no pasa; sirve cualquier dominio que termine en /auth/v1', tokenLooksValid(jwt({ iss: 'https://evil.example/' })) === false && tokenLooksValid(jwt({ iss: undefined })) === false && tokenLooksValid(jwt({ iss: 'https://api.midominio.com/auth/v1' })) === true && tokenLooksValid(jwt({ iss: 'https://abc.supabase.co/auth/v1' })) === true);
  ok('token: la clave publishable / anon legacy (sin sub) no pasa como sesión', tokenLooksValid(jwt({ role: 'anon', aud: undefined, sub: undefined })) === false && tokenLooksValid('sb_publishable_test') === false);
}

// ---------------------------------------------------------------- requireAuth
{
  warns.length = 0;
  globalThis.__getUserCalls = 0;
  let r = await call(undefined);
  ok('auth: sin Authorization → 401 «Falta el token…»', r.status === 401 && /Falta el token/.test(r.message) && !r.nexted);
  const reqBasic = { headers: { authorization: 'Basic abc' } };
  ok('auth: esquema distinto de Bearer → 401', (await outcome(() => requireAuth(reqBasic, makeRes(), () => {}))).status === 401);
  for (const t of ['basura', 'a.b.c', jwt({ exp: nowSec() - 10 }), jwt({ aud: 'anon' }), jwt({ sub: 'x' }), jwt({}, { alg: 'none' })]) {
    r = await call(t);
    ok(`auth: token basura o vencido → 401 sin llamar a Supabase (${t.slice(0, 14)}…)`, r.status === 401 && r.message === 'Token inválido o expirado' && !r.nexted && globalThis.__getUserCalls === 0, `${r.status} ${globalThis.__getUserCalls}`);
  }
  const good = jwt();
  r = await call(good);
  ok('auth: token bien formado → pasa, deja req.user y req.db, una sola pregunta a Supabase', r.nexted && r.req.user.id === 'u1' && r.req.db && globalThis.__getUserCalls === 1);
  r = await call(good);
  ok('auth: el mismo token la segunda vez sale de la memoria (sin otra pregunta)', r.nexted && globalThis.__getUserCalls === 1);

  globalThis.__getUser = async () => ({ data: { user: null }, error: { status: 401, name: 'AuthApiError' } });
  r = await call(jwt());
  ok('auth: Supabase dice que el token no sirve → 401 (la firma la revisa Supabase)', r.status === 401 && !r.nexted);
  globalThis.__getUser = async () => ({ data: { user: null }, error: { status: 429, name: 'AuthApiError' } });
  const res503 = makeRes();
  r = await call(jwt(), res503);
  ok('auth: Supabase con 429 → 503 con Retry-After (no se cierra la sesión)', !r.threw && res503.statusCode === 503 && res503.headers['Retry-After'] === '5' && /No se pudo comprobar tu sesión/.test(res503.body?.error ?? ''), JSON.stringify(res503.body));
  ok('auth: ese aviso sí queda en el registro (una vez por petición) y no trae el token', warns.length >= 1 && warns.every((w) => !/firma|\.\w+\.\w+/.test(w.replace(/\[auth\]|estado \d+/g, ''))), warns.join(' | '));
  globalThis.__getUser = async () => ({ data: { user: { id: 'u1' } }, error: null });
}

// ---------------------------------------------------------------- tope global de validaciones
{
  clock += 10 * 60_000; // ventana nueva
  globalThis.__getUserCalls = 0;
  warns.length = 0;
  ok('tope global: es de 300 por minuto', MAX_VALIDATIONS_PER_MINUTE === 300);
  const first = [];
  let allOk = true;
  for (let i = 0; i < MAX_VALIDATIONS_PER_MINUTE; i++) {
    const t = jwt(); first.push(t);
    const r = await call(t);
    if (!(r.nexted && !r.threw)) allOk = false;
  }
  ok('tope global: las primeras 300 validaciones nuevas pasan y llegan a Supabase', allOk && globalThis.__getUserCalls === 300, `${allOk} ${globalThis.__getUserCalls}`);
  const res = makeRes();
  let r = await call(jwt(), res);
  ok('tope global: la 301 → 503 con Retry-After, sin preguntarle a Supabase', !r.nexted && res.statusCode === 503 && res.headers['Retry-After'] === '5' && globalThis.__getUserCalls === 300, `${res.statusCode} ${globalThis.__getUserCalls}`);
  const warnsAtFirstOver = warns.length;
  for (let i = 0; i < 20; i++) await call(jwt());
  ok('tope global: pasado el tope sigue sin llamar a Supabase', globalThis.__getUserCalls === 300);
  ok('tope global: avisa al registro una sola vez por minuto, no una vez por petición', warns.length === warnsAtFirstOver && warns.filter((w) => /tope global/.test(w)).length === 1, `${warns.length} ${warnsAtFirstOver}`);
  r = await call(first[0]);
  ok('tope global: quien ya estaba en la memoria sigue entrando mientras dura el tope', r.nexted && globalThis.__getUserCalls === 300);
  const seen = jwt();
  const same = await Promise.all(Array.from({ length: 40 }, () => call(seen)));
  ok('tope global: un token nuevo no pasa con el tope lleno (503), y las 40 peticiones iguales no cambian nada', same.every((x) => !x.nexted) && globalThis.__getUserCalls === 300);
  clock += 60_000;
  r = await call(jwt());
  ok('tope global: al cambiar el minuto se pueden validar tokens nuevos otra vez', r.nexted && globalThis.__getUserCalls === 301, `${r.nexted} ${globalThis.__getUserCalls}`);
  // peticiones simultáneas con el mismo token nuevo comparten UNA validación (un solo lugar del tope)
  clock += 60_000;
  globalThis.__getUserCalls = 0;
  const shared = jwt();
  const many = await Promise.all(Array.from({ length: 50 }, () => call(shared)));
  ok('tope global: 50 peticiones a la vez con el mismo token nuevo gastan una sola validación', many.every((x) => x.nexted) && globalThis.__getUserCalls === 1, String(globalThis.__getUserCalls));
}

// ---------------------------------------------------------------- límite por persona
{
  ok('límite: es de 120 por minuto', MAX_REQUESTS_PER_MINUTE === 120);
  clock += 10 * 60_000;
  const reqFor = (id) => ({ user: { id } });
  const hit = (id, res = makeRes()) => { let nexted = false; let err = null; try { limitPerUser(reqFor(id), res, () => { nexted = true; }); } catch (e) { err = e; } return { nexted, err, res }; };

  let allowed = 0;
  for (let i = 0; i < 120; i++) if (hit('ana').nexted) allowed++;
  ok('límite: las primeras 120 peticiones de una persona pasan', allowed === 120, String(allowed));
  clock += 20_000; // 20 s dentro de la ventana
  const res = makeRes();
  let r = hit('ana', res);
  ok('límite: la 121 → 429 en español con Retry-After', !r.nexted && r.err?.status === 429 && /Demasiadas peticiones/.test(r.err.message) && /^\d+$/.test(res.headers['Retry-After']), `${r.err?.status} ${JSON.stringify(res.headers)}`);
  ok('límite: Retry-After son los segundos que faltan del minuto (40 s)', res.headers['Retry-After'] === '40', res.headers['Retry-After']);
  ok('límite: otra persona no se ve afectada', hit('beto').nexted);
  const again = hit('ana');
  ok('límite: sigue bloqueada el resto del minuto', !again.nexted && again.err?.status === 429);
  clock += 40_000;
  ok('límite: al terminar el minuto vuelve a poder pedir', hit('ana').nexted);
  clock += 59_999;
  let n = 0; for (let i = 0; i < 119; i++) if (hit('ana').nexted) n++;
  ok('límite: en el minuto nuevo también pasan 120 (1 + 119) y la siguiente se bloquea', n === 119 && hit('ana').err?.status === 429);
  clock += 120_000;

  // memoria acotada: con 5000 personas en seguimiento, la más antigua se descarta para dejar lugar
  for (let i = 0; i < 120; i++) hit('primera');
  const blocked = hit('primera').err?.status === 429;
  for (let i = 0; i < 5000; i++) hit(`x${i}`);
  ok('límite: con la memoria llena se descarta a la persona más antigua (la lista no crece sin fin)', blocked && hit('primera').nexted, String(blocked));
  clock += 61_000;
  let errors = 0;
  for (let i = 0; i < 6000; i++) { try { limitPerUser(reqFor(`u${i}`), makeRes(), () => {}); } catch { errors++; } }
  ok('límite: 6000 personas distintas en el mismo minuto no dan error (memoria acotada)', errors === 0, String(errors));
  clock += 61_000;
  ok('límite: pasado el minuto todo se libera y la primera persona vuelve a empezar', hit('u0').nexted);
}

// ---------------------------------------------------------------- cableado: orden en la API y en la app
{
  const kinds = indexRouter.routes.map((x) => (x.method === 'USE' ? (typeof x.args[0] === 'string' ? x.args[0] : x.args[0].name) : `${x.method} ${x.path}`));
  const iAuth = kinds.indexOf('requireAuth'), iLimit = kinds.indexOf('limitPerUser'), iTasks = kinds.indexOf('/tasks');
  ok('API: /health y /config siguen públicos (antes de requireAuth)', kinds.indexOf('GET /health') < iAuth && kinds.indexOf('GET /config') < iAuth, JSON.stringify(kinds));
  ok('API: limitPerUser va justo después de requireAuth y antes de todas las rutas con sesión', iAuth >= 0 && iLimit === iAuth + 1 && iLimit < iTasks, JSON.stringify(kinds));
  ok('API: todas las rutas con sesión están después del límite', kinds.filter((k) => k.startsWith('/')).every((k) => kinds.indexOf(k) > iLimit), JSON.stringify(kinds));

  const names = app.uses.map((u) => (typeof u[0] === 'string' ? u[0] : u[0].name));
  ok('app: se quita X-Powered-By', app.disabled.includes('x-powered-by'));
  ok('app: securityHeaders es lo primero, antes de /api y del frontend estático', names[0] === 'securityHeaders' && names.indexOf('securityHeaders') < names.indexOf('/api') && names.indexOf('securityHeaders') < names.indexOf('staticFiles'), JSON.stringify(names));
}

// ---------------------------------------------------------------- cabeceras de seguridad
{
  const res = makeRes();
  let nexted = false;
  securityHeaders({}, res, () => { nexted = true; });
  const h = res.headers;
  ok('cabeceras: llama a next()', nexted);
  ok('cabeceras: nosniff, X-Frame-Options DENY, Referrer-Policy no-referrer', h['X-Content-Type-Options'] === 'nosniff' && h['X-Frame-Options'] === 'DENY' && h['Referrer-Policy'] === 'no-referrer');
  ok('cabeceras: Permissions-Policy apaga cámara, micrófono, ubicación, pagos y USB', ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()'].every((x) => h['Permissions-Policy'].includes(x)));
  const csp = h['Content-Security-Policy-Report-Only'];
  ok('cabeceras: la CSP va SOLO EN REPORTE (no bloquea): existe Report-Only y no la versión que bloquea', typeof csp === 'string' && !('Content-Security-Policy' in h));
  ok('cabeceras: CSP limita scripts al propio dominio (sin CDN, sin inline, sin eval)', /script-src 'self'(;|$)/.test(csp) && !/jsdelivr|unsafe-inline|unsafe-eval|https?:\/\/(?!localhost)/.test(csp), csp);
  ok('cabeceras: CSP permite conectar al propio dominio y a Supabase (origen de SUPABASE_URL)', /connect-src 'self' http:\/\/localhost:54321(;|$)/.test(csp), csp);
  ok('cabeceras: CSP cierra objetos, base y formularios', /object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp) && /form-action 'self'/.test(csp) && /default-src 'self'/.test(csp));
  ok('cabeceras: SECURITY_HEADERS exportado coincide con lo enviado', JSON.stringify(SECURITY_HEADERS) === JSON.stringify(h));
}

// ---------------------------------------------------------------- archivos (paridad de código)
{
  const authSrc = read('server/src/middleware/auth.js');
  ok('código: requireAuth revisa la forma del token ANTES de consultar la memoria o Supabase', authSrc.indexOf('tokenLooksValid(token)') > 0 && authSrc.indexOf('tokenLooksValid(token)') < authSrc.indexOf('getVerifiedUser(token)', authSrc.indexOf('export async function requireAuth')), '');
  ok('código: el tope global se cobra dentro de validateWithSupabase (solo tokens que no estaban en memoria)', /async function validateWithSupabase\(token\) \{\s*const slot = validationSlot\(\);/.test(authSrc));
  const idx = read('server/src/index.js');
  ok('código: al arrancar avisa si falta client/vendor/supabase.js', /client\/vendor\/supabase\.js/.test(idx) && /npm run vendor/.test(idx) && /existsSync/.test(idx));
  const pkg = JSON.parse(read('server/package.json'));
  ok('código: package.json tiene «npm run vendor» y no agrega paquetes', pkg.scripts.vendor === 'node scripts/vendor.js' && JSON.stringify(Object.keys(pkg.dependencies).sort()) === JSON.stringify(['@supabase/supabase-js', 'cors', 'dotenv', 'express']), JSON.stringify(pkg));
  ok('código: scripts/vendor.js existe y lee el archivo de navegador que declara el paquete', existsSync(`${ROOT}/server/scripts/vendor.js`) && /jsdelivr/.test(read('server/scripts/vendor.js')) && /client\/vendor|\.\.\/\.\.\/client\/vendor/.test(read('server/scripts/vendor.js')));
  const clientAuth = read('client/js/auth.js');
  // fase 9C: la única dirección externa permitida es el script de Cloudflare Turnstile (no se puede alojar uno mismo)
  const sinTurnstile = clientAuth.replace('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', '');
  ok('código: el cliente no pide nada a un CDN (solo Turnstile de Cloudflare) y carga /vendor/supabase.js', !/jsdelivr|https?:\/\//.test(sinTurnstile) && /'\/vendor\/supabase\.js'/.test(clientAuth));
  ok('código: si no carga la librería avisa en consola cómo arreglarlo y muestra el mensaje de conexión', /npm run vendor/.test(clientAuth) && /FriendlyError\(CONNECTION_MESSAGE\)/.test(clientAuth));
  // la CSP no permite evaluar texto como código: que el cliente no lo haga (Playwright sí lo hace con wait_for_function(texto), y por eso el arnés lo ignora)
  const { readdirSync, statSync } = await import('node:fs');
  const files = (dir) => readdirSync(dir).flatMap((n) => (statSync(`${dir}/${n}`).isDirectory() ? files(`${dir}/${n}`) : [`${dir}/${n}`]));
  const EVAL_USE = /\beval\(|new Function|set(?:Timeout|Interval)\(\s*['"`]/;
  const evalUses = [...files(`${ROOT}/client/js`), `${ROOT}/client/sw.js`].filter((f) => f.endsWith('.js') && EVAL_USE.test(readFileSync(f, 'utf8')));
  ok('código: el cliente no usa eval, new Function ni temporizadores con texto', evalUses.length === 0, evalUses.join(' '));
  const html = read('client/index.html');
  ok('código: index.html no carga nada de fuera ni usa estilos o scripts en línea', !/https?:\/\/(?!www\.w3\.org)/.test(html) && !/<style|style=|onclick=|<script(?![^>]*src=)/.test(html));
  ok('código: sw.js no cambió (sigue organizador-v1, red primero, nunca guarda /api)', /const CACHE = 'organizador-v1'/.test(read('client/sw.js')) && /pathname\.startsWith\('\/api'\)/.test(read('client/sw.js')));
}

Date.now = realNow;
console.warn = realWarn;
console.log(`${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
