// Lógica pura del cliente de la fase 7: amigos más cercanos y la invitación guardada.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

// localStorage simulado y document mínimo (los módulos del cliente los esperan)
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.location = { origin: 'https://app.example', pathname: '/' };

// nearestFriends vive en un módulo que importa pantalla: se extrae su código tal cual
const src = readFileSync(`${ROOT}/client/js/views/homeFriends.js`, 'utf8');
const fnCode = src.slice(src.indexOf('export const NEAREST_COUNT'), src.indexOf('// getMine() devuelve'));
const { nearestFriends, NEAREST_COUNT } = await import('data:text/javascript,' + encodeURIComponent(fnCode));

const f = (nickname, rank_id) => ({ id: nickname ?? 'anon' + rank_id, nickname, rank_id });
ok('cuenta 3 por defecto', NEAREST_COUNT === 3);
ok('sin amigos: lista vacía', nearestFriends([], 2).length === 0);
ok('menos de 3 amigos: devuelve los que hay', nearestFriends([f('Ana', 1), f('Beto', 5)], 3).length === 2);
const list = [f('ana', 4), f('Beto', 2), f('Carla', 3), f('Dani', 1), f('Eva', 5), f('Zoe', 3), f(null, 5)];
ok('los 3 más cercanos a mi rango (3); empate por apodo', JSON.stringify(nearestFriends(list, 3).map((x) => x.nickname)) === JSON.stringify(['Carla', 'Zoe', 'ana']), JSON.stringify(nearestFriends(list, 3).map((x) => x.nickname)));
ok('si estoy en el rango más bajo: salen los de rango más bajo', JSON.stringify(nearestFriends(list, 1).map((x) => x.nickname)) === JSON.stringify(['Dani', 'Beto', 'Carla']), JSON.stringify(nearestFriends(list, 1).map((x) => x.nickname)));
ok('en el rango más alto: primero los del mismo rango (con apodo antes que sin apodo), luego el siguiente', JSON.stringify(nearestFriends(list, 5).map((x) => x.nickname)) === JSON.stringify(['Eva', null, 'ana']), JSON.stringify(nearestFriends(list, 5).map((x) => x.nickname)));
ok('mismo rango y apodo con acento: orden de español (Álvaro antes que Beto)', JSON.stringify(nearestFriends([f('Beto', 2), f('Álvaro', 2), f('Zoe', 2)], 2).map((x) => x.nickname)) === JSON.stringify(['Álvaro', 'Beto', 'Zoe']));
ok('no cambia la lista original', (() => { const copy = JSON.stringify(list); nearestFriends(list, 3); return JSON.stringify(list) === copy; })());
ok('un amigo sin rango (dato faltante) va después de los que sí tienen', JSON.stringify(nearestFriends([f('Sin', undefined), f('Con', 5)], 1).map((x) => x.nickname)) === JSON.stringify(['Con', 'Sin']));
ok('si yo no tengo rango: no truena y devuelve por orden alfabético', JSON.stringify(nearestFriends([f('Zoe', 1), f('Ana', 2)], null).map((x) => x.nickname)) === JSON.stringify(['Ana', 'Zoe']));

// invite.js
const inv = await import(url(`${ROOT}/client/js/invite.js`));
const T = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
ok('inviteUrl: origen + ruta + #/join/ + código', inv.inviteUrl(T) === `https://app.example/#/join/${T}`);
ok('TOKEN_PATTERN acepta 32 hex (mayúsculas también)', inv.TOKEN_PATTERN.test(T) && inv.TOKEN_PATTERN.test(T.toUpperCase()));
ok('TOKEN_PATTERN rechaza 31, 33, no hex, vacío y con espacios', ![T.slice(1), T + '0', 'g'.repeat(32), '', ` ${T}`, `${T}\n`].some((x) => inv.TOKEN_PATTERN.test(x)));
inv.savePendingInvite(T);
ok('invitación guardada se lee una vez', inv.takePendingInvite() === T && inv.takePendingInvite() === null);
inv.savePendingInvite(T); inv.clearPendingInvite();
ok('clearPendingInvite la borra', inv.takePendingInvite() === null);
store.set('organizador:pending-invite', JSON.stringify({ token: T, at: Date.now() - 7 * 24 * 3600 * 1000 - 1000 }));
ok('una invitación de hace más de 7 días no se retoma (y se borra)', inv.takePendingInvite() === null && !store.has('organizador:pending-invite'));
store.set('organizador:pending-invite', JSON.stringify({ token: T, at: Date.now() - 6 * 24 * 3600 * 1000 }));
ok('una de hace 6 días sí', inv.takePendingInvite() === T);
for (const bad of ['{', 'null', '"x"', JSON.stringify({ token: '<script>', at: Date.now() }), JSON.stringify({ at: Date.now() }), JSON.stringify({ token: T })]) {
  store.set('organizador:pending-invite', bad);
  ok(`valor guardado inválido se ignora y se borra (${bad.slice(0, 22)})`, inv.takePendingInvite() === null && !store.has('organizador:pending-invite'));
}
globalThis.localStorage = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); }, removeItem() { throw new Error('bloqueado'); } };
ok('sin acceso a localStorage no truena', (() => { try { inv.savePendingInvite(T); inv.clearPendingInvite(); return inv.takePendingInvite() === null; } catch { return false; } })());

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
