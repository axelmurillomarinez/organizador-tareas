// Pruebas del generador de QR: estructura del símbolo, capacidades, errores y determinismo.
// La decodificación real (con OpenCV/WeChat) se hace en /tmp/qr/verify.py.
import { qrMatrix, qrCapacity } from '../../client/js/qr.js';
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

const caps = { '1-L': 17, '1-M': 14, '1-Q': 11, '1-H': 7, '2-M': 26, '5-M': 84, '10-M': 213, '40-L': 2953, '40-M': 2331, '40-Q': 1663, '40-H': 1273, '7-L': 154, '20-L': 858 };
for (const [key, expected] of Object.entries(caps)) {
  const [v, l] = key.split('-');
  ok(`capacidad v${v}-${l} = ${expected} bytes`, qrCapacity(Number(v), l) === expected, String(qrCapacity(Number(v), l)));
}

const finder = (m, x0, y0) => {
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
    const edge = x === 0 || x === 6 || y === 0 || y === 6;
    const center = x >= 2 && x <= 4 && y >= 2 && y <= 4;
    if (m[y0 + y][x0 + x] !== (edge || center)) return false;
  }
  return true;
};
for (const [text, level] of [['a', 'M'], ['https://organizador-tareas-rk1k.onrender.com/#/join/a1b2c3d4e5f60718293a4b5c6d7e8f90', 'M'], ['x'.repeat(200), 'L'], ['y'.repeat(500), 'H']]) {
  const m = qrMatrix(text, level);
  const n = m.length;
  ok(`tamaño válido (${text.length} bytes, ${level}): ${n}`, (n - 17) % 4 === 0 && n >= 21 && n <= 177);
  ok('matriz cuadrada', m.every((row) => row.length === n));
  ok('tres patrones de esquina', finder(m, 0, 0) && finder(m, n - 7, 0) && finder(m, 0, n - 7));
  ok('separadores claros alrededor de los patrones', [...Array(8).keys()].every((i) => !m[7][i] && !m[i][7] && !m[7][n - 8 + i] && !m[i][n - 8] && !m[n - 8][i] && !m[n - 8 + i][7]));
  let timing = true;
  for (let i = 8; i < n - 8; i++) if (m[6][i] !== (i % 2 === 0) || m[i][6] !== (i % 2 === 0)) timing = false;
  ok('líneas de sincronía alternadas', timing);
  ok('módulo oscuro fijo', m[n - 8][8] === true);
  ok('determinista (mismo texto → misma matriz)', JSON.stringify(qrMatrix(text, level)) === JSON.stringify(m));
}
ok('el mismo texto con otro nivel da otra matriz', JSON.stringify(qrMatrix('hola mundo', 'L')) !== JSON.stringify(qrMatrix('hola mundo', 'H')));
ok('la URL de invitación (84 bytes) cabe en versión 5 con nivel M (37×37)', qrMatrix('https://organizador-tareas-rk1k.onrender.com/#/join/a1b2c3d4e5f60718293a4b5c6d7e8f90', 'M').length === 37);
for (const v of [1, 2, 5, 10, 20, 40]) for (const l of ['L', 'M', 'Q', 'H']) {
  const cap = qrCapacity(v, l);
  const exact = qrMatrix('a'.repeat(cap), l).length;
  ok(`v${v}-${l}: ${cap} bytes caben justo en la versión ${v}`, exact === v * 4 + 17, String(exact));
  if (v < 40) ok(`v${v}-${l}: ${cap + 1} bytes pasan a la versión ${v + 1}`, qrMatrix('a'.repeat(cap + 1), l).length === (v + 1) * 4 + 17);
}
let threw = null;
try { qrMatrix('a'.repeat(2954), 'L'); } catch (e) { threw = e; }
ok('2954 bytes con nivel L → error claro', threw instanceof Error && /demasiado largo/.test(threw.message));
threw = null;
try { qrMatrix('a', 'Z'); } catch (e) { threw = e; }
ok('nivel desconocido → error', threw instanceof Error);
ok('texto con acentos y emojis (UTF-8) funciona', qrMatrix('ñandú ✓ 日本', 'M').length >= 21);
ok('el texto vacío funciona', qrMatrix('', 'M').length === 21);
console.log(`\n${pass}/${pass + fail} comprobaciones correctas`);
process.exit(fail ? 1 : 0);
