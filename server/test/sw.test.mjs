import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };
const source = fs.readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');

function load({ windows = [] } = {}) {
  const handlers = {}; const log = { opened: [], focused: 0, closed: 0 };
  const self = {
    location: { origin: 'https://x.test' },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting() {},
    clients: {
      claim: async () => {},
      matchAll: async (opts) => { log.matchOpts = opts; return windows.map((w) => ({ ...w, focus: async () => { log.focused++; return 'focused'; } })); },
      openWindow: async (url) => { log.opened.push(url); return 'opened'; },
    },
  };
  vm.runInNewContext(source, { self, caches: {}, fetch() {}, URL, Response });
  return { handlers, log };
}
async function click(env) {
  let waited; const event = { notification: { close: () => env.log.closed++ }, waitUntil: (p) => { waited = p; } };
  env.handlers.notificationclick(event); return await waited;
}

await ok('sw: sigue registrando install, activate y fetch', () => {
  const { handlers } = load();
  for (const t of ['install', 'activate', 'fetch', 'notificationclick']) assert.equal(typeof handlers[t], 'function', t);
});
await ok('notificationclick: cierra el aviso y trae al frente la app abierta', async () => {
  const env = load({ windows: [{ url: 'https://x.test/' }] });
  assert.equal(await click(env), 'focused');
  assert.equal(env.log.closed, 1); assert.equal(env.log.focused, 1); assert.deepEqual(env.log.opened, []);
  assert.equal(env.log.matchOpts.type, 'window');
});
await ok('notificationclick: si la app no está abierta, la abre en «/»', async () => {
  const env = load({ windows: [] });
  assert.equal(await click(env), 'opened');
  assert.equal(env.log.closed, 1); assert.deepEqual(env.log.opened, ['/']);
});
console.log(`\n${n} pruebas pasaron`);
