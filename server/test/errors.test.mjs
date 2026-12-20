import assert from 'node:assert/strict';
import { FriendlyError, apiErrorMessage, userMessage, CONNECTION_MESSAGE, UNEXPECTED_MESSAGE } from '../../client/js/errors.js';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok  ', name); };

ok('4xx usa el mensaje del servidor', () => assert.equal(apiErrorMessage(400, 'title es obligatorio'), 'title es obligatorio'));
ok('404 sin mensaje -> genérico', () => assert.equal(apiErrorMessage(404, undefined), UNEXPECTED_MESSAGE));
ok('4xx con texto vacío -> genérico', () => assert.equal(apiErrorMessage(400, '   '), UNEXPECTED_MESSAGE));
ok('429 -> demasiadas peticiones', () => assert.match(apiErrorMessage(429, 'x'), /Demasiadas peticiones/));
ok('503 con mensaje del servidor conserva el del servidor', () =>
  assert.equal(apiErrorMessage(503, 'No se pudo comprobar tu sesión en este momento. Inténtalo de nuevo en unos segundos.'),
    'No se pudo comprobar tu sesión en este momento. Inténtalo de nuevo en unos segundos.'));
ok('502/504 sin mensaje -> servidor no disponible', () => { assert.match(apiErrorMessage(502), /no está disponible/); assert.match(apiErrorMessage(504), /no está disponible/); });
ok('500 oculta «Error interno del servidor»', () => assert.match(apiErrorMessage(500, 'Error interno del servidor'), /problema en el servidor/));
ok('ningún mensaje menciona npm run dev', () => {
  for (const s of [400, 401, 403, 404, 409, 429, 500, 502, 503, 504]) assert.ok(!/npm|dev\b/i.test(apiErrorMessage(s)));
  assert.ok(!/npm run dev/.test(CONNECTION_MESSAGE));
});
ok('userMessage: FriendlyError se muestra tal cual', () => assert.equal(userMessage(new FriendlyError('hola')), 'hola'));
ok('userMessage: error de código -> genérico', () => {
  const orig = console.error; let logged = null; console.error = (e) => (logged = e);
  try { assert.equal(userMessage(new TypeError("Cannot read properties of undefined")), UNEXPECTED_MESSAGE); } finally { console.error = orig; }
  assert.ok(logged instanceof TypeError, 'el detalle queda en la consola');
});
console.log(`\n${n} pruebas pasaron`);
