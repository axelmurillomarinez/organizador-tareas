// Fase 10: recuperar contraseña (cliente). Supabase y el navegador son simulados.
// Cubre auth.js (pedir el enlace, contraseña nueva, leer el enlace del correo) y que main.js y las pantallas lo usen.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(`${ROOT}/${rel}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

// ---------------------------------------------------------------- navegador y Supabase simulados
globalThis.window = globalThis;
globalThis.location = { hash: '', origin: 'https://app.test' };
globalThis.document = { createElement: () => ({}), head: { append() {} }, querySelector: () => null };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ supabaseUrl: 'http://s', supabaseAnonKey: 'k', turnstileSiteKey: null }) });
const calls = [];
let next = { error: null };
const bus = { cb: null };
window.supabase = { createClient: () => ({ auth: {
  resetPasswordForEmail: async (email, options) => { calls.push(['reset', email, options]); return { data: {}, error: next.error }; },
  updateUser: async (args) => { calls.push(['update', args]); return { data: {}, error: next.error }; },
  onAuthStateChange: (cb) => { bus.cb = cb; },
  getSession: async () => ({ data: { session: null } }),
} }) };

const auth = await import(pathToFileURL(`${ROOT}/client/js/auth.js`).href);

// ---------------------------------------------------------------- pedir el enlace
await auth.initAuth();
await auth.requestPasswordReset('a@b.c', 'tok-1');
ok('requestPasswordReset manda el correo y redirectTo + captchaToken', JSON.stringify(calls.at(-1)) === JSON.stringify(['reset', 'a@b.c', { redirectTo: 'https://app.test/', captchaToken: 'tok-1' }]), JSON.stringify(calls.at(-1)));
await auth.requestPasswordReset('a@b.c');
ok('sin token (CAPTCHA apagado): captchaToken no viaja', !JSON.stringify(calls.at(-1)).includes('captchaToken'));
const allowed = /^https:\/\/app\.test\/.*$/; // «https://app.test/**» en Redirect URLs de Supabase
ok('redirectTo coincide con «<dirección de la app>/**» (lleva «/» al final)', allowed.test(calls.at(-1)[2].redirectTo), calls.at(-1)[2].redirectTo);
next = { error: Object.assign(new Error('x'), { code: 'over_email_send_rate_limit', status: 429 }) };
let thrown = null;
try { await auth.requestPasswordReset('a@b.c'); } catch (e) { thrown = e; }
ok('si Supabase responde con error, se lanza tal cual', thrown?.code === 'over_email_send_rate_limit');
ok('límite de correos: mensaje en español de «demasiados intentos»', /Demasiados intentos/.test(auth.authErrorMessage(thrown)));
next = { error: null };

// ---------------------------------------------------------------- contraseña nueva
await auth.updatePassword('nueva-clave-1');
ok('updatePassword llama a updateUser con la contraseña', JSON.stringify(calls.at(-1)) === JSON.stringify(['update', { password: 'nueva-clave-1' }]));
next = { error: Object.assign(new Error('New password should be different'), { code: 'same_password', status: 422 }) };
thrown = null;
try { await auth.updatePassword('igual'); } catch (e) { thrown = e; }
ok('updatePassword lanza el error de Supabase', thrown?.code === 'same_password');
ok('same_password: pide una contraseña distinta, en español', /distinta/.test(auth.authErrorMessage(thrown)) && !/different/.test(auth.authErrorMessage(thrown)));
ok('weak_password sigue pidiendo 8 caracteres', /al menos 8 caracteres/.test(auth.authErrorMessage({ code: 'weak_password' })));
const missing = Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError', status: 400 });
ok('sesión que venció: manda a pedir un enlace nuevo', /enlace nuevo/.test(auth.authErrorMessage(missing)) && /¿Olvidaste tu contraseña\?/.test(auth.authErrorMessage(missing)));
const realError = console.error; console.error = () => {}; // authErrorMessage anota el detalle en la consola
ok('un error raro sigue saliendo genérico y en español', auth.authErrorMessage({ code: 'x_raro', status: 500 }) === 'No se pudo completar la acción. Inténtalo de nuevo.');
console.error = realError;
next = { error: null };

// ---------------------------------------------------------------- leer el enlace del correo (la dirección al abrir la app)
async function openWith(hash) { location.hash = hash; await auth.initAuth(); }
const TOKENS = 'access_token=abc.def.ghi&expires_at=1&expires_in=3600&refresh_token=r&token_type=bearer';
await openWith(`#${TOKENS}&type=recovery`);
ok('enlace de recuperación: la app queda en modo «contraseña nueva»', auth.isRecovering() === true);
ok('enlace de recuperación: sin aviso de error', auth.takeLinkError() === null);
auth.finishRecovery();
ok('finishRecovery() apaga el modo', auth.isRecovering() === false);
await openWith(`#${TOKENS}&type=signup`);
ok('enlace de confirmar correo (type=signup): no es recuperación', auth.isRecovering() === false);
await openWith('#type=recovery');
ok('type=recovery sin token: no cuenta (no hay sesión que abrir)', auth.isRecovering() === false);
await openWith('');
ok('dirección vacía: no es recuperación y no hay aviso', auth.isRecovering() === false && auth.takeLinkError() === null);
await openWith('#/join/0123456789abcdef0123456789abcdef');
ok('enlace de invitación: no se confunde con el del correo', auth.isRecovering() === false && auth.takeLinkError() === null);
await openWith('#/profile');
ok('rutas normales (#/profile): sin aviso', auth.isRecovering() === false && auth.takeLinkError() === null);
await openWith('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
ok('enlace vencido o ya usado: aviso en español con la salida', auth.isRecovering() === false);
let msg = auth.takeLinkError();
ok('el aviso dice que venció o ya se usó y manda a «¿Olvidaste tu contraseña?»', /venció o ya se usó/.test(msg) && /¿Olvidaste tu contraseña\?/.test(msg) && !/invalid/.test(msg), msg);
ok('el aviso se entrega una sola vez', auth.takeLinkError() === null);
await openWith('#error=server_error&error_code=unexpected_failure&error_description=boom');
msg = auth.takeLinkError();
ok('otro error del enlace: «no es válido» (el texto en inglés de Supabase no se muestra)', /no es válido/.test(msg) && !/boom/.test(msg), msg);
await openWith('');
ok('al abrir otra vez sin enlace, el aviso anterior ya no está', auth.takeLinkError() === null);

// ---------------------------------------------------------------- evento de Supabase
const seen = [];
auth.onAuthChange((session, event) => seen.push([Boolean(session), event]));
bus.cb('SIGNED_IN', { user: {} });
ok('onAuthChange entrega la sesión y el evento', JSON.stringify(seen.at(-1)) === JSON.stringify([true, 'SIGNED_IN']));
ok('un evento normal no activa la recuperación', auth.isRecovering() === false);
bus.cb('PASSWORD_RECOVERY', { user: {} });
ok('PASSWORD_RECOVERY activa el modo (respaldo si la dirección ya no traía el aviso)', auth.isRecovering() === true && seen.at(-1)[1] === 'PASSWORD_RECOVERY');
auth.finishRecovery();
bus.cb('TOKEN_REFRESHED', { user: {} });
ok('refrescar el token no vuelve a activar la recuperación', auth.isRecovering() === false);
bus.cb('SIGNED_OUT', null);
ok('al salir llega sesión nula y el evento', JSON.stringify(seen.at(-1)) === JSON.stringify([false, 'SIGNED_OUT']));

// ---------------------------------------------------------------- el código del repositorio dice lo mismo
const main = read('client/js/main.js');
const av = read('client/js/views/authView.js');
const np = read('client/js/views/newPasswordView.js');
ok('main: la pantalla «Contraseña nueva» va antes que el acceso y que la app (loggedIn && isRecovering())', main.indexOf('loggedIn && isRecovering()') !== -1 && main.indexOf('loggedIn && isRecovering()') < main.indexOf('} else if (!loggedIn) {'));
ok('main: «Cancelar y salir» apaga la recuperación y cierra la sesión', /onCancel: async \(\) => \{\s*finishRecovery\(\);\s*await signOut\(\);/.test(main));
ok('main: al guardar la contraseña apaga la recuperación y abre la app', /onDone: \(\) => \{\s*finishRecovery\(\);\s*route\(\);/.test(main));
ok('main: sin sesión al arrancar, la recuperación se apaga (no sale «Contraseña nueva» en un inicio de sesión normal)', /else finishRecovery\(\);/.test(main));
ok('main: el aviso del enlace vencido sale en el acceso', /takeLinkError\(\)/.test(main) && /notice: invite \? INVITE_NOTICE : linkNotice/.test(main));
ok('main: el token del enlace se quita de la dirección', /access_token\|error_code/.test(main) && /history\.replaceState\(null, '', location\.pathname \+ location\.search\)/.test(main));
ok('main: PASSWORD_RECOVERY con la sesión ya abierta vuelve a dibujar la pantalla', /event === 'PASSWORD_RECOVERY'\) return void setTimeout\(route, 0\)/.test(main));
ok('authView: el enlace «¿Olvidaste tu contraseña?» solo está en el inicio de sesión', /isLogin &&\s*h\(\s*'p'/.test(av) && /'¿Olvidaste tu contraseña\?'/.test(av));
ok('authView: pide el enlace con el token del CAPTCHA, igual que signIn y signUp', /requestPasswordReset\(email\.value\.trim\(\), used\?\.token \?\? undefined\)/.test(av));
ok('authView: tras enviar avisa que revise también spam', /revisa también la carpeta de spam/.test(av));
ok('authView: no se muestra la contraseña al pedir el enlace', /!isForgot &&/.test(av));
ok('newPasswordView: mínimo MIN_PASSWORD y autocomplete new-password', /minlength: MIN_PASSWORD/.test(np) && /autocomplete: 'new-password'/.test(np));
ok('newPasswordView y authView comparten el botón de mostrar contraseña', /passwordField\(password\)/.test(np) && /passwordField\(password\)/.test(av) && !/password-toggle/.test(av) && !/password-toggle/.test(np));
ok('sw.js no cambió: sigue sin interceptar lo de otros dominios ni /api', /url\.origin !== self\.location\.origin/.test(read('client/sw.js')) && /pathname\.startsWith\('\/api'\)/.test(read('client/sw.js')));

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
