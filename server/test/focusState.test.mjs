import assert from 'node:assert/strict';
import { FOCUS_INTERVAL_MS, parseState, parseSettings, isDue, clockWentBack, DEFAULT_SETTINGS } from '../../client/js/focusState.js';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const good = { userId: 'u1', taskId: 't1', title: 'Estudiar', lastAlertAt: 1000 };

ok('el intervalo es de 5 minutos', () => assert.equal(FOCUS_INTERVAL_MS, 300000));
ok('parseState acepta un estado válido', () => assert.deepEqual(parseState(JSON.stringify(good)), good));
ok('parseState conserva el claim de la pestaña', () => assert.equal(parseState(JSON.stringify({ ...good, claim: 'abc' })).claim, 'abc'));
ok('parseState descarta claim que no es texto', () => assert.equal('claim' in parseState(JSON.stringify({ ...good, claim: 5 })), false));
ok('parseState: basura -> null', () => {
  for (const raw of [null, undefined, '', 'no es json', '5', 'null', '[]', '"x"']) assert.equal(parseState(raw), null, String(raw));
});
ok('parseState: falta o tiene mal tipo un campo -> null', () => {
  for (const key of ['userId', 'taskId', 'title', 'lastAlertAt']) {
    const missing = { ...good }; delete missing[key];
    assert.equal(parseState(JSON.stringify(missing)), null, 'falta ' + key);
  }
  assert.equal(parseState(JSON.stringify({ ...good, userId: '' })), null);
  assert.equal(parseState(JSON.stringify({ ...good, taskId: 7 })), null);
  assert.equal(parseState(JSON.stringify({ ...good, lastAlertAt: '1000' })), null);
  assert.equal(parseState(JSON.stringify({ ...good, lastAlertAt: null })), null);
});
ok('parseState recorta un título larguísimo a 200', () => assert.equal(parseState(JSON.stringify({ ...good, title: 'x'.repeat(500) })).title.length, 200));
ok('parseState ignora campos que no conoce', () => assert.deepEqual(parseState(JSON.stringify({ ...good, extra: 1 })), good));

ok('parseSettings: sin nada -> todo encendido', () => {
  assert.deepEqual(parseSettings(null), { vibrate: true, sound: true, system: true });
  assert.deepEqual(parseSettings('basura'), DEFAULT_SETTINGS);
});
ok('parseSettings: respeta lo apagado y lo encendido', () => assert.deepEqual(parseSettings('{"sound":false,"system":false}'), { vibrate: true, sound: false, system: false }));
ok('parseSettings: valores que no son booleanos se ignoran', () => assert.deepEqual(parseSettings('{"sound":"no","vibrate":0,"system":null}'), DEFAULT_SETTINGS));
ok('parseSettings no devuelve el mismo objeto de los valores por defecto', () => {
  const s = parseSettings(null); s.sound = false;
  assert.equal(DEFAULT_SETTINGS.sound, true);
});

ok('isDue: justo antes de 5 min no toca', () => assert.equal(isDue(good, 1000 + FOCUS_INTERVAL_MS - 1), false));
ok('isDue: a los 5 min exactos toca', () => assert.equal(isDue(good, 1000 + FOCUS_INTERVAL_MS), true));
ok('isDue: tras horas sin abrir la app sigue siendo un solo "toca"', () => assert.equal(isDue(good, 1000 + 3 * 3600 * 1000), true));
ok('isDue: con el reloj atrasado no toca y se detecta', () => {
  assert.equal(isDue(good, 500), false);
  assert.equal(clockWentBack(good, 500), true);
  assert.equal(clockWentBack(good, 1000), false);
});
console.log(`\n${n} pruebas pasaron`);
