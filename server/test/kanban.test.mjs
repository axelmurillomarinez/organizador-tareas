// Kanban: la vista «kanban» vive en SQL, servidor, modo sin cuenta y cliente. Esta prueba comprueba que sigan
// iguales entre sí, que la migración sea el bloque del schema y que solo amplíe lo permitido (no toque datos).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const noComments = (t) => t.replace(/--.*$/gm, '');
const squash = (t) => noComments(t).replace(/\s+/g, ' ').trim();
const listOf = (src, re) => { const m = src.match(re); return m ? [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]) : null; };

const schema = read('db/schema.sql');
const migration = read('server/test/fixtures/migracion-kanban.sql');
const server = listOf(read('server/src/services/preferences.service.js'), /const VIEWS = \[([^\]]*)\]/);
const local = listOf(read('client/js/local/rules.js'), /export const VIEWS = \[([^\]]*)\]/);
const home = [...read('client/js/views/homeView.js').match(/const VIEWS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['(\w+)',/g)].map((m) => m[1]);
const COLS = ['list', 'difficulty', 'kanban'];

ok('servidor: acepta lista, dificultad y kanban', JSON.stringify(server) === JSON.stringify(COLS), JSON.stringify(server));
ok('modo sin cuenta: acepta las mismas vistas', JSON.stringify(local) === JSON.stringify(COLS), JSON.stringify(local));
ok('pantalla de inicio: ofrece las mismas vistas, en ese orden', JSON.stringify(home) === JSON.stringify(COLS), JSON.stringify(home));

const check = "check (task_view in ('list', 'difficulty', 'kanban'))";
ok('schema.sql: la columna nueva acepta kanban y el bloque para bases viejas pone la misma restricción', schema.split(check).length - 1 === 2);
ok('schema.sql: ya no queda la restricción vieja', !schema.includes("check (task_view in ('list', 'difficulty'))"));

const block = schema.slice(schema.indexOf('do $$\ndeclare\n  v_name text;'), schema.indexOf('$$;\n', schema.indexOf('v_name text;')) + 3);
ok('el bloque de schema.sql se encontró', block.startsWith('do $$') && block.endsWith('$$;'), block.slice(0, 40));
ok('la migración trae exactamente el bloque de schema.sql', squash(migration) === squash(block), squash(migration).slice(0, 80));

const sql = squash(migration).toLowerCase();
ok('la migración no cambia datos (sin update, delete, insert, truncate ni drop table)', !/\b(update|delete|insert|truncate)\b|drop table/.test(sql.replace(/pg_constraint[\s\S]*?loop/, '')), sql);
ok('la migración solo quita restricciones de task_view y pone la nueva', (sql.match(/drop constraint/g) ?? []).length === 1 && sql.includes("like '%task_view%'") && sql.includes('add constraint profiles_task_view_check'));
ok('la migración busca la restricción por su contenido, sin depender del nombre', !/drop constraint (if exists )?profiles_task_view_check/.test(sql));

// Las columnas del Kanban son los estados que acepta el servidor
const states = listOf(read('server/src/services/tasks.service.js'), /const STATUSES = \[([^\]]*)\]/);
const keys = [...read('client/js/board.js').match(/const KANBAN_TITLES = \{([^}]*)\}/)[1].matchAll(/(\w+):/g)].map((m) => m[1]);
ok('las tres columnas del Kanban son los tres estados de una tarea', JSON.stringify(keys) === JSON.stringify(states), JSON.stringify([keys, states]));

// Llegar a «Hecho» pasa por el verificador (complete), y salir de «Hecho» pregunta
const homeSrc = read('client/js/views/homeView.js');
ok('Kanban: soltar en «Hecho» llama a complete() (verificador y «Finalizar»)', /async function setStatus\(task, status\) \{\s*if \(status === 'completed'\) return complete\(task\);/.test(homeSrc));
ok('Kanban: reabrir pide confirmación antes de guardar', /reopening && !confirm\(/.test(homeSrc));

console.log(`\n${pass} bien, ${fail} mal`); process.exit(fail ? 1 : 0);
