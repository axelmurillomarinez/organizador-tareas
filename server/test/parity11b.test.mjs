// Fase 11B (tareas de clase): el schema, la migración, el servidor, el cliente, el aviso y el README tienen que
// decir lo mismo, la migración no debe tocar datos y el maestro solo puede ver un conteo (nunca quién).
import { readFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const noComments = (t) => t.replace(/--.*$/gm, '');
const num = (re, text) => Number(text.match(re)?.[1]);

const schema = read('db/schema.sql');
const HEADER = '-- Tareas de clase (fase 11B)';
const start = schema.lastIndexOf('-- ----', schema.indexOf(HEADER));
const end = schema.lastIndexOf('-- ----', schema.indexOf('-- Reportar un error (fase 3 del rediseño)')); // la fase 3 del rediseño va después
const block = schema.slice(start, end).trimEnd() + '\n';
const code = noComments(block);
const migration = read('server/test/fixtures/migracion-fase-11b-tareas-clase.sql');
// La fase 11C amplió list_class_tasks (completed_count) y cambió un comentario. La migración 11B es la que se entregó entonces:
// se compara con el bloque del schema SIN esos cambios de la 11C (cada uno debe estar, o el schema y esta prueba se salieron de sintonía).
const REVERT_11C = [
  ["  v_min_notice constant integer := 4;  -- primera versión del aviso que habla de added_count\n  v_min_progress constant integer := 5;  -- primera versión del aviso que habla del progreso (completed_count)\n", "  v_min_notice constant integer := 4;  -- primera versión del aviso que habla de este conteo\n"],
  ["--   added_count = cuántos alumnos la agregaron; SOLO para el maestro (para un alumno es null)\n--   completed_count = cuántos de esos la completaron (fase 11C; solo cuenta alumnos con el aviso v5); igual,\n--                     solo para el maestro\n", "--   added_count = cuántos alumnos la agregaron; SOLO para el maestro (para un alumno es null)\n"],
  ["-- En la fase 11B lo único que ve el maestro de un alumno es CUÁNTOS alumnos agregaron cada tarea (un\n-- número, sin nombres; no ve si la completaron ni nada de su lista). La fase 11C, más abajo, amplía eso.\n-- El conteo de agregadas cuenta solo a los alumnos activos de esa clase con el modo online encendido que\n-- aceptaron el aviso de privacidad versión 4 (v_min_notice): el aviso v4 es el primero que habla de él.\n", "-- Lo único nuevo que ve el maestro de un alumno es CUÁNTOS alumnos agregaron cada tarea (un número, sin\n-- nombres; no ve si la completaron ni nada de su lista). Solo cuentan los alumnos activos de esa clase\n-- con el modo online encendido que aceptaron el aviso de privacidad versión 4 (v_min_notice): el\n-- aviso v4 es el primero que habla de este conteo.\n"],
  ["             ) end,\n             'completed_count', case when v_uid = v_creator then (\n               select count(*)::integer\n               from public.tasks t\n               join public.group_members m\n                 on m.group_id = ct.group_id and m.user_id = t.user_id and m.status = 'active' and m.user_id <> v_creator\n               join public.online_settings os\n                 on os.user_id = t.user_id and os.online_enabled and coalesce(os.notice_version, 0) >= v_min_progress\n               where t.class_task_id = ct.id and t.status = 'completed'\n             ) end\n", "             ) end\n"],
];
let block11b = null; // se arma más abajo, cuando ya existe «block»
const migCode = noComments(migration);
const groupsSvc = read('server/src/services/groups.service.js');
const onlineSvc = read('server/src/services/online.service.js');
const groupsRoutes = read('server/src/routes/groups.js');
const groupsView = read('client/js/views/groupsView.js');
const dialogs = read('client/js/socialDialogs.js');
const notice = read('client/js/privacyNotice.js');
const readme = read('README.md');
const fnBlock = (text, name) => text.match(new RegExp(`(?:^--[^\\n]*\\n)*create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?\\n\\$\\$;\\n`, 'm'))[0];
const FNS = ['create_class_task', 'delete_class_task', 'list_class_tasks', 'add_class_task'];

// ---- el bloque del schema y la migración
ok('el bloque de la fase 11B está después del de la 11A en el schema', start > schema.indexOf('-- Clases y maestros (fase 11A)') && block.includes('create or replace function public.add_class_task'));
block11b = REVERT_11C.reduce((t, [from, to]) => (t === null || !t.includes(from) ? null : t.replace(from, to)), block);
ok('lo que la fase 11C cambió en el bloque 11B está donde esta prueba espera (para poder deshacerlo)', block11b !== null);
ok('la migración trae el bloque entero, tal cual (comentarios incluidos), salvo lo que la 11C amplió', block11b !== null && migration.includes(block11b), 'diferencias');
ok('la migración trae las 4 funciones idénticas al schema (list_class_tasks, salvo la ampliación de la 11C)', block11b !== null && FNS.every((f) => migration.includes(fnBlock(block11b, f))));
ok('la migración dice que se corre ANTES de publicar, que se puede repetir, que pide la 11A y que no modifica ni borra filas', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration) && /fase 11A/.test(migration) && /NO modifica ni borra ninguna fila/.test(migration));
ok('la migración dice que no redefine ninguna función que ya existía, y es verdad', /no redefine ninguna función/.test(migration) && [...migCode.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]).sort().join() === [...FNS].sort().join());
ok('la migración termina con una verificación de 6 filas', (migration.match(/\n\s*union all\s*\n/g) ?? []).length === 5 && /select [\s\S]*;\s*$/.test(migration));

// ---- la migración no toca datos
const outsideFns = migCode.replace(/create or replace function[\s\S]*?\n\$\$;/g, '');
ok('fuera de las funciones, la migración solo crea una tabla, una columna y índices nuevos, activa RLS y quita permisos (ningún INSERT, UPDATE, DELETE, TRUNCATE ni DROP)', !/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+(table|column|function|index|policy|constraint|trigger))\b/i.test(outsideFns), outsideFns.match(/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+\w+)\b/i)?.[0]);
ok('tabla, columna e índices con IF NOT EXISTS', [...code.matchAll(/create table (if not exists )?public\.\w+/g)].length === 1 && [...code.matchAll(/create table (if not exists )?public\.\w+/g)].every((m) => m[1]) && [...code.matchAll(/add column (if not exists )?\w+/g)].length === 1 && [...code.matchAll(/add column (if not exists )?\w+/g)].every((m) => m[1]) && [...code.matchAll(/create (unique )?index (if not exists )?\w+/g)].length === 3 && [...code.matchAll(/create (unique )?index (if not exists )?\w+/g)].every((m) => m[2]));
ok('la columna nueva de tasks es opcional y, si se borra la tarea de clase, queda en null (las tareas del alumno no se pierden)', /alter table public\.tasks add column if not exists class_task_id uuid references public\.class_tasks \(id\) on delete set null;/.test(code));
ok('las tareas de clase se borran con su clase (on delete cascade)', /group_id\s+uuid not null references public\.study_groups \(id\) on delete cascade/.test(code));
ok('cada alumno agrega cada tarea una sola vez (índice único parcial) y hay un índice para el conteo', /create unique index if not exists tasks_class_task_uniq on public\.tasks \(user_id, class_task_id\) where class_task_id is not null;/.test(code) && /create index if not exists tasks_class_task_idx on public\.tasks \(class_task_id\) where class_task_id is not null;/.test(code));

// ---- permisos y seguridad
ok('RLS activa en class_tasks, sin políticas y sin ningún GRANT para anon ni authenticated', /alter table public\.class_tasks enable row level security;/.test(code) && !/create policy/i.test(code) && /revoke all on table public\.class_tasks from anon, authenticated;/.test(code) && !/grant [a-z, ]+ on (table )?public\.class_tasks/i.test(code));
ok('las 4 funciones tienen REVOKE a public, anon y authenticated, y GRANT solo a authenticated', FNS.every((f) => new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, authenticated;`).test(block)) && [...block.matchAll(/grant execute on function public\.(\w+)\(/g)].map((m) => m[1]).sort().join() === [...FNS].sort().join() && [...block.matchAll(/grant execute on function public\.\w+\([^)]*\) to (\w+);/g)].every((m) => m[1] === 'authenticated'));
ok('las 4 funciones son SECURITY DEFINER con search_path vacío', FNS.every((f) => new RegExp(`function public\\.${f}\\([^)]*\\)\\s+returns \\w+\\s+language plpgsql\\s+(?:stable\\s+)?security definer\\s+set search_path = ''\\s+as`).test(block)));
ok('ninguna función de 11B usa claves secretas ni service_role, ni lee correos o display_name', !/service_role|sb_secret/i.test(code) && !/\bemail\b|display_name/i.test(code));
ok('publicar y borrar exigen ser maestro, y solo el maestro de esa clase (creator_id = v_uid y is_class)', /from public\.teachers where user_id = v_uid/.test(fnBlock(block, 'create_class_task')) && /creator_id = v_uid and is_class for update/.test(fnBlock(block, 'create_class_task')) && /from public\.teachers where user_id = v_uid/.test(fnBlock(block, 'delete_class_task')) && /g\.creator_id = v_uid and g\.is_class/.test(fnBlock(block, 'delete_class_task')));
ok('listar y agregar exigen el modo online y ser miembro ACTIVO de una clase', ['list_class_tasks', 'add_class_task'].every((f) => /online_enabled/.test(fnBlock(block, f)) && /me\.status = 'active'/.test(fnBlock(block, f)) && /is_class/.test(fnBlock(block, f))));

// ---- lo único que ve el maestro: un conteo
const list = fnBlock(block, 'list_class_tasks');
const minNotice = num(/v_min_notice constant integer := (\d+)/, list);
ok('el conteo (added_count) solo se calcula para el maestro de la clase (v_uid = v_creator); para un alumno es null', /'added_count', case when v_uid = v_creator then \(/.test(list) && /\) end\s*\) order by/.test(list));
ok('el conteo solo cuenta alumnos activos, no al maestro, con el modo online encendido y el aviso de privacidad que habla de él', /m\.status = 'active' and m\.user_id <> v_creator/.test(list) && /os\.online_enabled and coalesce\(os\.notice_version, 0\) >= v_min_notice/.test(list));
ok(`el aviso mínimo del conteo agregado (${minNotice}) es la versión 4, la primera que lo explica, y no es mayor que la vigente`, minNotice === 4 && minNotice <= num(/export const NOTICE_VERSION = (\d+)/, onlineSvc) && minNotice <= num(/export const NOTICE_VERSION = (\d+)/, notice));
ok('la lista solo trae id, título, descripción, fecha, creación, added, added_count y completed_count: ningún id ni nombre de persona', /jsonb_build_object\(\s*'id', ct\.id,\s*'title', ct\.title,\s*'description', ct\.description,\s*'due_date', ct\.due_date,\s*'created_at', ct\.created_at,\s*'added', exists \([^)]*\),\s*'added_count',/.test(list) && !/'user_id'|'nickname'|'avatar'|'email'/.test(list));
ok('el maestro nunca escribe en las tareas de un alumno: el único INSERT en tasks es add_class_task y usa el id de quien llama', [...code.matchAll(/insert into public\.tasks/g)].length === 1 && /insert into public\.tasks \(user_id, title, description, due_date, class_task_id\)\s+values \(v_uid, v_ct\.title, v_ct\.description, v_ct\.due_date, v_ct\.id\)/.test(fnBlock(block, 'add_class_task')) && !/update public\.tasks|delete from public\.tasks/.test(code));
ok('agregar dos veces devuelve already_added (unique_violation) y los topes de tareas por cuenta se aplican como siempre (el INSERT pasa por el disparador)', /exception when unique_violation then\s+return jsonb_build_object\('ok', false, 'reason', 'already_added'\)/.test(fnBlock(block, 'add_class_task')) && !/disable trigger|session_replication_role/i.test(code));

// ---- topes: SQL, servidor, cliente y README
const sqlMax = num(/c_max_class_tasks constant integer := (\d+)/, fnBlock(block, 'create_class_task'));
ok(`tope de ${sqlMax} tareas por clase igual en SQL, servidor, cliente y README`, sqlMax === 30 && /Esta clase ya tiene 30 tareas/.test(onlineSvc) && num(/export const CLASS_TASK_MAX = (\d+)/, dialogs) === sqlMax && /30 tareas/.test(readme.slice(readme.indexOf('Tareas de clase (fase 11B)'))));
ok('título de 200 y descripción de 2000: igual en SQL, servidor y cliente', /char_length\(title\) between 1 and 200/.test(code) && /char_length\(description\) <= 2000/.test(code) && /char_length\(v_title\) > 200/.test(code) && /char_length\(v_desc\) > 2000/.test(code) && num(/export const CLASS_TASK_TITLE_MAX = (\d+)/, dialogs) === 200 && num(/export const CLASS_TASK_DESCRIPTION_MAX = (\d+)/, dialogs) === 2000 && /entre 1 y 200/.test(groupsSvc) && /hasta 2000 caracteres/.test(groupsSvc));
const reasons = ['bad_title', 'bad_description', 'too_many_class_tasks', 'already_added'];
ok('cada motivo nuevo del SQL tiene su mensaje en el servidor', reasons.every((r) => code.includes(`'${r}'`) && new RegExp(`\\b${r}: \\[\\d{3}, `).test(onlineSvc)));
ok('cada motivo que devuelve el SQL de 11B está en el servidor (nuevos o ya existentes)', [...new Set([...code.matchAll(/'reason', '(\w+)'/g)].map((m) => m[1]))].every((r) => new RegExp(`\\b${r}: \\[\\d{3}, `).test(onlineSvc)));

// ---- servidor
ok('las 4 rutas nuevas existen y llaman a su servicio', ["router.get('/:id/tasks'", "router.post('/:id/tasks'", "router.delete('/tasks/:taskId'", "router.post('/tasks/:taskId/add'"].every((t) => groupsRoutes.includes(t)) && ['listClassTasks', 'createClassTask', 'deleteClassTask', 'addClassTask'].every((f) => groupsRoutes.includes(`await ${f}(`)));
ok('el servicio de tareas de clase solo pasa por funciones de la base (rpcAction) y deja solo campos conocidos', ['list_class_tasks', 'create_class_task', 'delete_class_task', 'add_class_task'].every((f) => groupsSvc.includes(`rpcAction(db, '${f}'`)) && !/\.from\('class_tasks'\)|\.from\('tasks'\)/.test(groupsSvc));
ok('el servidor no usa la clave secreta ni service_role en estos servicios', !/service_role|sb_secret/i.test(groupsSvc + groupsRoutes));
ok('las tareas de clase no se devuelven con class_task_id desde /api/tasks (la copia es del alumno y no se exporta con el enlace)', !/class_task_id/.test(read('server/src/services/tasks.service.js')) && !/class_task_id/.test(read('server/src/services/export.service.js')));

// ---- cliente
const taskUi = groupsView.slice(groupsView.indexOf('async function toggleTasks'), groupsView.indexOf('function memberRow'));
ok('el cliente pinta todo con h() (nunca innerHTML) y usa la API de grupos', !/innerHTML|insertAdjacentHTML|outerHTML/.test(taskUi) && !/innerHTML/.test(dialogs.slice(dialogs.indexOf('askClassTask'))) && /api\.get\(`\/groups\/\$\{group\.id\}\/tasks`\)/.test(taskUi) && /api\.delete\(`\/groups\/tasks\/\$\{t\.id\}`\)/.test(taskUi) && /api\.post\(`\/groups\/tasks\/\$\{t\.id\}\/add`\)/.test(taskUi) && /api\.post\(`\/groups\/\$\{group\.id\}\/tasks`, body\)/.test(taskUi));
ok('el maestro ve «Nueva tarea», «Borrar» y el conteo; el alumno ve «Agregar a mis tareas» y no ve el conteo', /group\.is_creator && h\('div', \{ class: 'row' \}, button\('Nueva tarea'/.test(taskUi) && /group\.is_creator\s+\? button\('Borrar'/.test(taskUi) && /'Agregar a mis tareas'/.test(taskUi) && /group\.is_creator && h\('span', \{ class: 'muted small' \}, `\$\{count\}/.test(taskUi));
ok('borrar una tarea de clase avisa que las copias de los alumnos se quedan', /confirm\(`¿Borrar «\$\{t\.title\}» de la clase\? Las copias que ya agregaron los alumnos se quedan\.`\)/.test(taskUi));
ok('la ventana de nueva tarea avisa que cada alumno decide si la agrega y que el maestro ve el estado solo de quienes la agreguen (fase 11C)', /cada uno decide si la agrega a sus tareas\. De quienes la agreguen a sus tareas verás su estado en «Ver progreso»/.test(dialogs));
ok('el cliente no guarda tareas de clase en el navegador (ni localStorage ni sessionStorage)', !/localStorage|sessionStorage/.test(taskUi) && !/localStorage|sessionStorage/.test(dialogs.slice(dialogs.indexOf('askClassTask'))));

// ---- aviso de privacidad (la sección «Clases y maestros» nació en la v4; la 11C la reescribió en la v5, ver parity11c)
ok('el aviso tiene su sección «Clases y maestros», dice que la copia es del alumno y que si el maestro se va la clase se borra', /title: 'Clases y maestros'/.test(notice) && /Una tarea de clase no se agrega sola/.test(notice) && /La copia es tuya/.test(notice) && /la clase se borra para todos sus alumnos/.test(notice));
ok('el aviso lista qué datos se guardan de una clase', /Si estás en una clase: la clase, las tareas que tu maestro publica/.test(notice));

// ---- README
const rd = readme.slice(readme.indexOf('Tareas de clase (fase 11B)'));
ok('el README documenta las 4 rutas, la migración, el aviso v4 y que se corre antes de publicar', ['GET /api/groups/:id/tasks', 'POST /api/groups/:id/tasks', 'DELETE /api/groups/tasks/:taskId', 'POST /api/groups/tasks/:taskId/add', 'migracion-fase-11b-tareas-clase.sql', 'versión 4'].every((t) => readme.includes(t)) && /ANTES de publicar|antes de publicar/.test(rd));

console.log(`\n${pass} bien, ${fail} mal`);
if (fail) process.exit(1);
