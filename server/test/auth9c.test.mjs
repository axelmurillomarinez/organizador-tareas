// Fase 9C: clave de sitio de Turnstile (servidor: env, /api/config, CSP) y token del CAPTCHA (cliente: auth.js).
// Express, dotenv, cors y @supabase son simulados (módulos falsos propios); Turnstile y Supabase del navegador también.
import { cpSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-srv9c');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const read = (rel) => readFileSync(`${ROOT}/${rel}`, 'utf8').replace(/\r\n/g, '\n');

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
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

// ======================================================================== servidor
function scenario(key) {
  const code = `
    process.env.SUPABASE_URL = 'http://localhost:54321'; process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';
    ${key === undefined ? '' : `process.env.TURNSTILE_SITE_KEY = ${JSON.stringify(key)};`}
    const warns = []; console.warn = (...a) => warns.push(a.join(' '));
    try {
      const { env } = await import('${url(TMP)}/src/config/env.js');
      const { SECURITY_HEADERS } = await import('${url(TMP)}/src/middleware/securityHeaders.js');
      const router = (await import('${url(TMP)}/src/routes/index.js')).default;
      const route = router.routes.find((r) => r.method === 'GET' && r.path === '/config');
      let body; route.handlers[0]({}, { json: (b) => { body = b; } });
      console.log(JSON.stringify({ site: env.turnstileSiteKey, csp: SECURITY_HEADERS['Content-Security-Policy-Report-Only'], config: body, warns }));
    } catch (e) { console.log(JSON.stringify({ error: e.message })); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  return JSON.parse(r.stdout.trim().split('\n').pop());
}
const directives = (csp) => Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));
const CF = 'https://challenges.cloudflare.com';

const none = scenario(undefined);
ok('sin clave: env.turnstileSiteKey es null', none.site === null, JSON.stringify(none));
ok('sin clave: /api/config entrega turnstileSiteKey null (y sigue entregando Supabase)', none.config.turnstileSiteKey === null && none.config.supabaseUrl === 'http://localhost:54321' && none.config.supabaseAnonKey === 'sb_publishable_test', JSON.stringify(none.config));
ok('sin clave: la CSP no menciona a Cloudflare ni agrega frame-src', !none.csp.includes('cloudflare') && !('frame-src' in directives(none.csp)), none.csp);
const dNone = directives(none.csp);
ok('sin clave: script-src sigue siendo solo \'self\'', dNone['script-src'] === "'self'", dNone['script-src']);

const KEY = '0x4AAAAAAABkMYinukE8nzY';
const withKey = scenario(KEY);
ok('con clave: env la guarda tal cual', withKey.site === KEY, JSON.stringify(withKey));
ok('con clave: /api/config la entrega', withKey.config.turnstileSiteKey === KEY, JSON.stringify(withKey.config));
const dKey = directives(withKey.csp);
ok(`con clave: script-src permite 'self' y ${CF}`, dKey['script-src'] === `'self' ${CF}`, dKey['script-src']);
ok(`con clave: frame-src permite solo ${CF}`, dKey['frame-src'] === CF, dKey['frame-src']);
const rest = (d) => Object.entries(d).filter(([k]) => !['script-src', 'frame-src'].includes(k)).map(([k, v]) => `${k} ${v}`).join('; ');
ok('con clave: el resto de las directivas no cambia', rest(dKey) === rest(dNone), rest(dKey));
ok('con clave: connect-src no se abre a Cloudflare (no se usa pre-clearance)', !dKey['connect-src'].includes('cloudflare'), dKey['connect-src']);
ok('con clave: sigue en modo solo reporte (no hay cabecera que bloquee)', withKey.csp !== undefined);

ok('clave con espacios alrededor: se recorta', scenario(`  ${KEY}\n`).site === KEY);
ok('clave vacía: sin CAPTCHA', scenario('').site === null);
ok('clave de solo espacios: sin CAPTCHA', scenario('   ').site === null);
ok('clave de prueba de Cloudflare (1x00000000000000000000AA) es válida', scenario('1x00000000000000000000AA').site === '1x00000000000000000000AA');
for (const [label, bad] of [['con espacio en medio', 'abc defghij'], ['con comillas', 'abc"defghijk'], ['con <script>', '<script>alert(1)</script>'], ['demasiado corta', 'abc'], ['demasiado larga', 'a'.repeat(65)], ['con punto y coma', 'abcdefgh;ijk'], ['con salto de línea en medio', 'abcdefgh\nijkl']]) {
  const r = scenario(bad);
  ok(`clave inválida (${label}): el servidor no arranca y nombra la variable`, typeof r.error === 'string' && r.error.includes('TURNSTILE_SITE_KEY'), JSON.stringify(r).slice(0, 160));
}
const secretLike = scenario('0x4AAAAAAABkMYinukE8nzYxxxxxxxxxxxxxxx');
ok('clave de 38 caracteres (parece la secreta): avisa pero no tumba el servidor', secretLike.site === '0x4AAAAAAABkMYinukE8nzYxxxxxxxxxxxxxxx' && secretLike.warns.length === 1 && /SECRETA/.test(secretLike.warns[0]), JSON.stringify(secretLike.warns));
ok('clave normal: sin avisos en la consola', withKey.warns.length === 0 && none.warns.length === 0);
ok('la clave nunca se escribe en la respuesta de salud ni en otras rutas (solo /config la entrega)', !/turnstileSiteKey/.test(read('server/src/routes/index.js').replace(/router\.get\('\/config'[\s\S]*?\}\);/, '')));
ok('.env.example documenta TURNSTILE_SITE_KEY vacía y que la secreta va en Supabase', /^TURNSTILE_SITE_KEY=$/m.test(read('server/.env.example')) && /SECRETA/.test(read('server/.env.example')));

// ======================================================================== cliente: auth.js
const store = { scripts: [], removed: [] };
globalThis.window = globalThis;
globalThis.location = { hash: '', origin: 'http://x.test' }; // initAuth lee la dirección (fase 10: enlace del correo)
globalThis.document = {
  createElement: (tag) => ({ tag, remove() { store.removed.push(this); store.scripts = store.scripts.filter((s) => s !== this); } }),
  head: { append: (el) => store.scripts.push(el) },
  querySelector: (sel) => { const m = sel.match(/script\[src="(.*)"\]/); return m ? (store.scripts.find((s) => s.src === m[1]) ?? null) : null; },
};
let configBody = { supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: KEY };
globalThis.fetch = async (url) => (url === '/api/config' ? { ok: true, json: async () => configBody } : { ok: false });
const calls = [];
let authResult = { data: { session: { access_token: 'x' } }, error: null };
window.supabase = { createClient: () => ({ auth: {
  signInWithPassword: async (args) => { calls.push(['signIn', args]); return { error: authResult.error }; },
  signUp: async (args) => { calls.push(['signUp', args]); return { data: authResult.data, error: authResult.error }; },
} }) };

const auth = await import(url(`${ROOT}/client/js/auth.js`));
const flush = () => new Promise((r) => setTimeout(r, 0));

ok('MIN_PASSWORD es 8', auth.MIN_PASSWORD === 8);
ok('antes de initAuth no hay CAPTCHA', auth.captchaEnabled() === false);
await auth.initAuth();
ok('initAuth con clave: captchaEnabled() es true', auth.captchaEnabled() === true);
configBody = { supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: null };
await auth.initAuth();
ok('initAuth con null: captchaEnabled() es false', auth.captchaEnabled() === false);
for (const weird of [undefined, '', 123, {}, true]) {
  configBody = { supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: weird };
  await auth.initAuth();
  ok(`initAuth con turnstileSiteKey ${JSON.stringify(weird)} (servidor viejo o dato raro): sin CAPTCHA`, auth.captchaEnabled() === false);
}
configBody = { supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: KEY };
await auth.initAuth();

await auth.signIn('a@b.c', 'secreto12', 'tok-1');
ok('signIn manda email, contraseña y options.captchaToken', JSON.stringify(calls.at(-1)) === JSON.stringify(['signIn', { email: 'a@b.c', password: 'secreto12', options: { captchaToken: 'tok-1' } }]), JSON.stringify(calls.at(-1)));
await auth.signIn('a@b.c', 'secreto12');
ok('signIn sin token: captchaToken queda sin definir (el JSON no lo lleva)', calls.at(-1)[1].options.captchaToken === undefined && !JSON.stringify(calls.at(-1)[1]).includes('captchaToken'));
const up = await auth.signUp('n@b.c', 'secreto12', 'tok-2');
ok('signUp manda options.captchaToken y devuelve los datos', JSON.stringify(calls.at(-1)[1]) === JSON.stringify({ email: 'n@b.c', password: 'secreto12', options: { captchaToken: 'tok-2' } }) && up.session.access_token === 'x');
authResult = { data: null, error: Object.assign(new Error('captcha protection: request disallowed (not-provided)'), { code: 'captcha_failed', status: 400 }) };
let thrown = null;
try { await auth.signIn('a@b.c', 'x'); } catch (e) { thrown = e; }
ok('signIn lanza el error de Supabase tal cual', thrown?.code === 'captcha_failed');
thrown = null;
try { await auth.signUp('a@b.c', 'x'); } catch (e) { thrown = e; }
ok('signUp lanza el error de Supabase tal cual', thrown?.code === 'captcha_failed');
const m = auth.authErrorMessage(thrown);
ok('captcha_failed: mensaje en español que menciona el bloqueador y recargar', /bloqueador/.test(m) && /recarga/.test(m) && !/captcha protection/.test(m), m);
ok('weak_password: pide al menos 8 caracteres', /al menos 8 caracteres/.test(auth.authErrorMessage({ code: 'weak_password' })));
ok('los mensajes que ya existían siguen igual (credenciales)', auth.authErrorMessage({ code: 'invalid_credentials' }) === 'Correo o contraseña incorrectos.');

// --- widget
const fakeTurnstile = () => {
  const t = { renders: [], resets: [], removes: [], throwOn: null };
  t.render = (container, opts) => { t.renders.push({ container, opts }); return `w${t.renders.length}`; };
  t.reset = (id) => { if (t.throwOn === 'reset') throw new Error('x'); t.resets.push(id); };
  t.remove = (id) => { if (t.throwOn === 'remove') throw new Error('x'); t.removes.push(id); };
  return t;
};
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const box = { id: 'box' };

let cap = auth.mountCaptcha(box);
ok('mountCaptcha: pide el script de Cloudflare con render=explicit, una sola vez', store.scripts.length === 1 && store.scripts[0].src === SCRIPT && store.scripts[0].async === true, JSON.stringify(store.scripts));
ok('mientras carga: sin token y en espera', cap.token === null && cap.waiting === true);
const cap2 = auth.mountCaptcha({ id: 'box2' });
ok('un segundo widget mientras carga no pide el script otra vez', store.scripts.length === 1);
window.turnstile = fakeTurnstile();
store.scripts[0].onload();
await flush();
const T = window.turnstile;
ok('al cargar el script se dibuja el widget en el contenedor con la clave, en español y flexible', T.renders.length === 2 && T.renders[0].container === box && T.renders[0].opts.sitekey === KEY && T.renders[0].opts.language === 'es' && T.renders[0].opts.size === 'flexible', JSON.stringify(T.renders.map((r) => r.opts.sitekey)));
ok('tras dibujar sigue en espera (sin token)', cap.waiting === true && cap.token === null);
T.renders[0].opts.callback('token-A');
ok('callback: guarda el token y deja de esperar', cap.token === 'token-A' && cap.waiting === false);
ok('el token de un widget no se pasa al otro', cap2.token === null);
T.renders[0].opts['expired-callback']();
ok('expired-callback: el token se borra y vuelve a esperar', cap.token === null && cap.waiting === true);
T.renders[0].opts.callback('token-B');
T.renders[0].opts['timeout-callback']();
ok('timeout-callback: el token se borra', cap.token === null);
const handled = T.renders[0].opts['error-callback']('300030');
ok('error-callback: marca fallo, no espera más y avisa que ya lo manejó (true)', handled === true && cap.waiting === false && cap.token === null);
T.renders[0].opts.callback('token-C');
ok('un token posterior al error recupera el widget', cap.token === 'token-C' && cap.waiting === false);
T.renders[0].opts['expired-callback']();
ok('tras recuperarse de un error, si el token vence vuelve a esperar (el fallo ya no cuenta)', cap.token === null && cap.waiting === true);
T.renders[0].opts.callback('token-C');
cap.reset();
ok('reset(): borra el token y reinicia el widget correcto', cap.token === null && JSON.stringify(T.resets) === JSON.stringify(['w1']), JSON.stringify(T.resets));
cap.remove();
ok('remove(): quita el widget correcto y borra el token', JSON.stringify(T.removes) === JSON.stringify(['w1']) && cap.token === null);
T.renders[0].opts.callback('tarde');
cap.reset(); cap.remove();
ok('remove() dos veces o reset() después de quitarlo no vuelve a tocar el widget', T.removes.length === 1 && T.resets.length === 1, JSON.stringify([T.resets, T.removes]));
T.throwOn = 'reset'; cap2.reset();
T.throwOn = 'remove'; cap2.remove();
ok('si Turnstile lanza al reiniciar o quitar, no se propaga', true);

// quitar antes de que cargue el script: no se dibuja nada
store.scripts = []; delete window.turnstile;
const prevRenders = T.renders.length;
// (el cargador memorizado ya resolvió: se prueba con un widget nuevo y el script ya cargado)
window.turnstile = T;
const cap3 = auth.mountCaptcha({ id: 'box3' });
cap3.remove();
await flush();
ok('con el script ya cargado no se vuelve a pedir y un widget quitado antes de dibujarse no se dibuja', store.scripts.length === 0 && T.renders.length === prevRenders);

// el script no carga (bloqueador de anuncios): fallo claro y se puede reintentar
delete window.turnstile;
// el módulo memoriza la promesa resuelta: se importa una copia nueva con otro query para empezar limpio
const auth2 = await import(url(`${ROOT}/client/js/auth.js`) + '?fresh=1');
configBody = { supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: KEY };
await auth2.initAuth();
store.scripts = []; store.removed = [];
const warns = []; const realWarn = console.warn; console.warn = (...a) => warns.push(a.join(' '));
const capF = auth2.mountCaptcha({ id: 'boxF' });
ok('script pedido y widget en espera', store.scripts.length === 1 && capF.waiting === true);
store.scripts[0].onerror();
await flush();
ok('script bloqueado: el widget queda en fallo (ya no espera) y se explica en la consola', capF.waiting === false && capF.token === null && warns.length === 1 && /bloqueador/.test(warns[0]), JSON.stringify(warns));
ok('el script fallido se quita de la página', store.removed.length === 1 && store.scripts.length === 0);
const capR = auth2.mountCaptcha({ id: 'boxR' });
ok('un widget nuevo después del fallo vuelve a pedir el script', store.scripts.length === 1 && capR.waiting === true);
window.turnstile = fakeTurnstile();
store.scripts[0].onload();
await flush();
window.turnstile.renders[0]?.opts.callback('ok-token');
ok('y esta vez funciona', capR.token === 'ok-token' && window.turnstile.renders.length === 1);
// onload sin window.turnstile (script raro)
delete window.turnstile;
const auth3 = await import(url(`${ROOT}/client/js/auth.js`) + '?fresh=2');
await auth3.initAuth();
store.scripts = [];
const capX = auth3.mountCaptcha({ id: 'boxX' });
store.scripts[0].onload();
await flush();
ok('onload sin window.turnstile: cuenta como fallo, no se queda esperando', capX.waiting === false);
console.warn = realWarn;

// ======================================================================== el código del repositorio dice lo mismo
const av = read('client/js/views/authView.js');
ok('authView: el mínimo de contraseña solo se exige al registrarse (el inicio de sesión no lo lleva)', /minlength: isLogin \? null : MIN_PASSWORD/.test(av));
ok('authView: ya no queda el 6 fijo', !/minlength: 6/.test(av) && !/Mínimo 6/.test(av));
ok('authView: un token por intento (reset tras el intento, remove al entrar)', /used\?\.remove\(\)/.test(av) && /used\?\.reset\(\)/.test(av));
ok('authView: manda el token a signIn y a signUp', /signIn\(email\.value\.trim\(\), password\.value, used\?\.token \?\? undefined\)/.test(av) && /signUp\(email\.value\.trim\(\), password\.value, used\?\.token \?\? undefined\)/.test(av));
ok('authView: la nota de privacidad menciona a Cloudflare, solo con CAPTCHA', /Cloudflare Turnstile/.test(av) && /captchaBox &&/.test(av));
ok('sw.js no cambió: no intercepta lo de otros dominios', /url\.origin !== self\.location\.origin/.test(read('client/sw.js')));

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
