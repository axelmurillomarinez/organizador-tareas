// Fase 9A: los topes viven en SQL, servidor, cliente y modo sin cuenta. Esta prueba comprueba que sigan iguales
// entre sí, que la migración sea el bloque del schema y que no toque datos.
import { readFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const noComments = (t) => t.replace(/--.*$/gm, '');

const schema = read('db/schema.sql');
const HEADER = '-- Topes por cuenta (fase 9A)';
const start = schema.lastIndexOf('-- ----', schema.indexOf(HEADER));
// (la fase 9D agrega su bloque después de este; aquí solo se mira el de la 9A)
const endIdx = schema.indexOf('-- Nombres de grupo: caracteres permitidos (fase 9D)');
const block = schema.slice(start, endIdx > -1 ? schema.lastIndexOf('-- ----', endIdx) : undefined);
const code = noComments(block);
const migration = read('server/test/fixtures/migracion-fase-9a-topes.sql');
const diag = read('server/test/fixtures/diagnostico-fase-9a-solo-lectura.sql');
const tasksSvc = read('server/src/services/tasks.service.js');
const notesSvc = read('server/src/services/notes.service.js');
const cardsSvc = read('server/src/services/cards.service.js');
const errorsSrv = read('server/src/utils/errors.js');
const rules = read('client/js/local/rules.js');
const taskView = read('client/js/views/taskView.js');
const cardsTool = read('client/js/tools/cards.js');
const readme = read('README.md');
const fn = (name) => block.match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`))[0];
const FNS = ['enforce_task_limits', 'enforce_card_limits', 'enforce_note_limits', 'enforce_session_limits'];

// ---- el bloque del schema
ok('el bloque de la fase 9A está al final del schema', start > schema.indexOf('-- Ranking mensual entre amigos (fase 8)') && block.trimEnd().endsWith('revoke all on function public.enforce_session_limits() from public, anon, authenticated;'));
ok('la migración trae el bloque entero, tal cual', migration.includes(block.slice(block.indexOf(HEADER) - 80).replace(/^[\s\S]*?\n(?=-- Topes)/, '')) || migration.includes(block.trim()));
ok('la migración dice que se corre ANTES de publicar el código, que se puede repetir y que no modifica datos', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration) && /No\s+(--\s+)?modifica ni borra/.test(migration));
ok('la migración termina con una consulta de verificación de los 4 disparadores', /select t\.tgname[\s\S]*pomodoro_sessions_limits[\s\S]*;\s*$/.test(migration));
ok('la migración menciona el diagnóstico de solo lectura', /diagnostico-fase-9a-solo-lectura\.sql/.test(migration));
ok('el bloque solo crea índices, funciones y disparadores (no toca tablas ni datos)',
  !/\b(delete\s+from|truncate|update\s+public\.|insert\s+into|alter\s+table|create\s+table)\b/i.test(code) && !/\bdrop\s+(table|column|function|index|policy|constraint)\b/i.test(code));
ok('los únicos DROP son «drop trigger if exists» de los 4 disparadores propios', [...code.matchAll(/drop trigger if exists (\w+) on/g)].map((m) => m[1]).sort().join() === 'pomodoro_sessions_limits,recall_cards_limits,study_notes_limits,tasks_limits');
ok('los índices usan IF NOT EXISTS', [...code.matchAll(/create index (if not exists )?(\w+)/g)].every((m) => m[1]) && [...code.matchAll(/create index/g)].length === 3);
ok('las 4 funciones tienen search_path vacío y NO son SECURITY DEFINER (corren con los permisos de quien escribe, así RLS cuenta solo lo suyo)', FNS.every((f) => /returns trigger\s+language plpgsql\s+set search_path = ''\s+as \$\$/.test(fn(f))) && !/security definer/i.test(code));
ok('las 4 tienen REVOKE a public, anon y authenticated y ningún GRANT', FNS.every((f) => block.includes(`revoke all on function public.${f}() from public, anon, authenticated;`)) && !/\bgrant\b/i.test(code));
ok('hay un solo disparador por tabla con la función que le toca', [['tasks_limits', 'before insert or update of status, description on public.tasks', 'enforce_task_limits'],
  ['recall_cards_limits', 'before insert or update of question, answer on public.recall_cards', 'enforce_card_limits'],
  ['study_notes_limits', 'before insert or update of content on public.study_notes', 'enforce_note_limits'],
  ['pomodoro_sessions_limits', 'before insert on public.pomodoro_sessions', 'enforce_session_limits']].every(([n, when, f]) => new RegExp(`create trigger ${n}\\s+${when.replace(/\s+/g, '\\s+')}\\s+for each row execute function public\\.${f}\\(\\);`).test(block)));
ok('todos los errores usan el código 54000 y hay 8 (3 de tareas, 2 de tarjetas, 2 de notas, 1 de sesiones)', [...code.matchAll(/raise exception/g)].length === 8 && [...code.matchAll(/using errcode = '54000'/g)].length === 8);
ok('los conteos bloquean por cuenta antes de contar (pg_advisory_xact_lock en cada función)', FNS.every((f) => /pg_advisory_xact_lock\(hashtextextended\('topes:' \|\| new\.user_id::text, 0\)\)/.test(fn(f))));
ok('los textos solo se revisan al crear o cambiar (no se rompen filas viejas)', /tg_op = 'INSERT' or new\.description is distinct from old\.description/.test(fn('enforce_task_limits')) && /new\.question is distinct from old\.question/.test(fn('enforce_card_limits')) && /new\.content is distinct from old\.content/.test(fn('enforce_note_limits')));
ok('editar una nota que ya existe (upsert) no cuenta como nota nueva', /not exists \(select 1 from public\.study_notes where task_id = new\.task_id and technique_id = new\.technique_id\)/.test(fn('enforce_note_limits')));
ok('los descansos y el enfoque se cuentan por separado (kind = new.kind)', /where user_id = new\.user_id and kind = new\.kind\) >= 3000/.test(fn('enforce_session_limits')));

// ---- números iguales en SQL, mensajes, servidor, cliente, modo sin cuenta y diagnóstico
const num = (re, src) => Number(src.match(re)?.[1]);
const sqlDesc = num(/char_length\(new\.description\) > (\d+)/, fn('enforce_task_limits'));
ok(`descripción: ${sqlDesc} en SQL, servidor, modo sin cuenta y campo de la pantalla`,
  sqlDesc === 2000 && num(/const DESCRIPTION_MAX = (\d+)/, tasksSvc) === sqlDesc && num(/body\.description\.length > (\d+)/, rules) === sqlDesc && /rows: 3, maxlength: 2000/.test(taskView) && new RegExp(`máximo ${sqlDesc} caracteres`).test(fn('enforce_task_limits')));
ok('tarjetas: 2000 en SQL, servidor y campos de la pantalla', num(/char_length\(new\.question\) > (\d+)/, fn('enforce_card_limits')) === 2000 && num(/text\.length > (\d+)/, cardsSvc) === 2000 && (cardsTool.match(/maxlength: 2000/g) || []).length === 2);
const sqlNote = num(/octet_length\(new\.content::text\) > (\d+)/, fn('enforce_note_limits'));
const srvNote = num(/const NOTE_MAX_BYTES = (\d+)/, notesSvc);
ok(`notas: servidor y modo sin cuenta piden ≤ ${srvNote} bytes y la base acepta ${sqlNote} (hay holgura para los espacios de jsonb)`, sqlNote === 5120 && srvNote === 5000 && num(/\.length > (\d+)\) \{\s+throw new HttpError\(400, 'Las notas/, rules) === srvNote && sqlNote - srvNote >= 64);
const limits = [['tasks', /select count\(\*\) from public\.tasks where user_id = new\.user_id\) >= (\d+)/, 'enforce_task_limits', 3000, /límite de 3000 tareas/],
  ['open', /status <> 'completed'\) >= (\d+)/, 'enforce_task_limits', 300, /límite de 300 tareas abiertas/],
  ['cards', /public\.recall_cards where user_id = new\.user_id\) >= (\d+)/, 'enforce_card_limits', 500, /límite de 500 tarjetas/],
  ['notes', /public\.study_notes where user_id = new\.user_id\) >= (\d+)/, 'enforce_note_limits', 300, /límite de 300 notas/],
  ['sessions', /kind = new\.kind\) >= (\d+)/, 'enforce_session_limits', 3000, /3000 de enfoque y 3000 de descanso/]];
for (const [name, re, f, want, msg] of limits) ok(`tope «${name}»: ${want} en la condición y en el mensaje`, num(re, fn(f)) === want && msg.test(fn(f)));
ok('el diagnóstico usa los mismos topes (2000, 5120, 3000, 300, 500, 300, 3000)', /char_length\(description\) > 2000/.test(diag) && /char_length\(question\) > 2000/.test(diag) && /octet_length\(content::text\) > 5120/.test(diag) &&
  /public\.tasks group by user_id having count\(\*\) > 3000/.test(diag) && /status <> 'completed'\s+group by user_id having count\(\*\) > 300/.test(diag) && /public\.recall_cards group by user_id having count\(\*\) > 500/.test(diag) && /public\.study_notes group by user_id having count\(\*\) > 300/.test(diag) && /group by user_id, kind\s+having count\(\*\) > 3000/.test(diag));
ok('el diagnóstico es de solo lectura (un SELECT, sin escribir ni crear nada)', !/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke)\b/i.test(noComments(diag)) && /^\s*select/im.test(noComments(diag)) && noComments(diag).trim().endsWith(';'));
ok('el diagnóstico no devuelve correos, nombres ni contenido (solo conteos y tamaños)', !/\b(email|display_name|title|nickname)\b/i.test(noComments(diag)));

// ---- error del servidor
ok('el servidor traduce 54000 → 422 con el mensaje de la base', /error\.code === '54000'\) return new HttpError\(422, error\.message\)/.test(errorsSrv));
ok('el 54000 se traduce antes de la tabla MAPPED y la tabla no lo trae', errorsSrv.indexOf("'54000'") < errorsSrv.indexOf('MAPPED[error.code]') && !/'54000':/.test(errorsSrv));

// ---- documentación
ok('el README menciona la migración, el diagnóstico y los 8 topes con sus números', /migracion-fase-9a-topes\.sql/.test(readme) && /diagnostico-fase-9a-solo-lectura\.sql/.test(readme) && ['2000 caracteres', '5 KB', '3000 tareas', '300 abiertas', '500 tarjetas', '300 notas', '3000 sesiones'].every((t) => readme.includes(t)));
ok('el README dice que el error de tope es 54000 → 422', /54000/.test(readme) && /`422`/.test(readme));
ok('el README avisa que frena el abuso pero no lo elimina y que quedan fuera display_name y Auth', /no lo elimina/.test(readme) && /display_name/.test(readme));
ok('el README no promete más de lo medido (15 MB por cuenta llena, no 10)', /15 MB/.test(readme) && !/unos 10 MB/.test(readme));

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
