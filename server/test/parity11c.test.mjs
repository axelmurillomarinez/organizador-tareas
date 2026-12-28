// Fase 11C (progreso de la clase para el maestro): el schema, la migración, el servidor, el cliente, el aviso v5 y el README
// tienen que decir lo mismo; la migración no debe tocar datos; y el maestro solo ve el estado de las tareas de clase que
// el alumno agregó (nunca el resto de su lista, ni ids de cuenta ni correos).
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
const HEADER = '-- Progreso de la clase (fase 11C)';
const start = schema.lastIndexOf('-- ----', schema.indexOf(HEADER));
// Fase 12 va después, en otro bloque: el de la 11C termina donde empieza ese (su cabecera «-- Fase 12: gran actualización»)
const end12 = schema.lastIndexOf('-- ====', schema.indexOf('-- Fase 12: gran actualización'));
const block = schema.slice(start, end12 > start ? end12 : undefined).trimEnd() + '\n';
const code = noComments(block);
const migration = read('server/test/fixtures/migracion-fase-11c-progreso-clase.sql');
const migCode = noComments(migration);
const groupsSvc = read('server/src/services/groups.service.js');
const onlineSvc = read('server/src/services/online.service.js');
const groupsRoutes = read('server/src/routes/groups.js');
const groupsView = read('client/js/views/groupsView.js');
const dialogs = read('client/js/socialDialogs.js');
const notice = read('client/js/privacyNotice.js');
const css = read('client/css/styles.css');
const sw = read('client/sw.js');
const readme = read('README.md');
const fnBlock = (text, name) => text.match(new RegExp(`(?:^--[^\\n]*\\n)*create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?\\n\\$\\$;\\n`, 'm'))[0];
const progress = fnBlock(block, 'class_progress');
const list = fnBlock(schema, 'list_class_tasks');
const noticeVersion = num(/export const NOTICE_VERSION = (\d+)/, notice);

// ---- schema y migración
ok('el bloque de la fase 11C va al final del schema, después del de reportar un error', start > schema.indexOf('-- Reportar un error (fase 3 del rediseño)') && block.includes('create or replace function public.class_progress'));
ok('la migración trae el bloque entero, tal cual (comentarios incluidos)', migration.includes(block), 'diferencias');
const fnOnly = (t) => t.slice(t.indexOf('create or replace function')); // sin los comentarios que la preceden
ok('la migración trae class_progress y list_class_tasks idénticas al schema', migration.includes(fnOnly(progress)) && migration.includes(fnOnly(list)));
ok('la migración dice que se corre ANTES de publicar, que se puede repetir, que pide la 11A y la 11B y que no modifica ni borra filas', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration) && /11A/.test(migration) && /11B/.test(migration) && /NO crea ni modifica tablas ni columnas, NO modifica ni borra ninguna fila/.test(migration));
ok('la migración solo redefine class_progress y list_class_tasks', [...migCode.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]).sort().join() === 'class_progress,list_class_tasks');
const outsideFns = migCode.replace(/create or replace function[\s\S]*?\n\$\$;/g, '');
ok('fuera de las funciones, la migración solo quita permisos y los da a authenticated, y devuelve la verificación (ningún INSERT, UPDATE, DELETE, TRUNCATE, DROP ni ALTER ni CREATE TABLE)', !/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+|alter\s+table|create\s+table|create\s+index)\b/i.test(outsideFns) && /revoke all on function public\.class_progress\(uuid\) from public, anon, authenticated;/.test(outsideFns) && /grant execute on function public\.class_progress\(uuid\) to authenticated;/.test(outsideFns));
ok('la migración termina con una verificación de 4 filas', (migration.match(/\n\s*union all\s*\n/g) ?? []).length === 3 && /select [\s\S]*;\s*$/.test(migration));
ok('ninguna tabla ni columna nueva en la 11C', !/create table|add column|create index/i.test(code));

// ---- class_progress: seguridad
ok('class_progress: SECURITY DEFINER, search_path vacío, de solo lectura (stable), REVOKE a public/anon/authenticated y GRANT solo a authenticated', /language plpgsql\s+stable\s+security definer\s+set search_path = ''\s+as/.test(progress) && /revoke all on function public\.class_progress\(uuid\) from public, anon, authenticated;/.test(block) && [...block.matchAll(/grant execute on function public\.class_progress\(uuid\) to ([\w, ]+);/g)].map((m) => m[1]).join() === 'authenticated');
ok('class_progress no escribe nada y no usa claves secretas', !/\b(insert\s+into|update\s+public|delete\s+from|truncate)\b/i.test(noComments(progress)) && !/service_role|sb_secret/i.test(code));
ok('exige sesión, ser maestro, el modo online encendido y que la clase sea suya (creator_id = v_uid y is_class)', /raise exception 'not_authenticated'/.test(progress) && /from public\.teachers where user_id = v_uid/.test(progress) && /from public\.online_settings where user_id = v_uid and online_enabled/.test(progress) && /id = p_group_id and creator_id = v_uid and is_class/.test(progress));
ok('los tres motivos de rechazo que devuelve (not_teacher, online_off, not_found) tienen mensaje en el servidor', ['not_teacher', 'online_off', 'not_found'].every((r) => progress.includes(`'${r}'`) && new RegExp(`\\b${r}: \\[\\d{3}, `).test(onlineSvc)));

// ---- class_progress: qué trae y qué no
ok('solo cuenta alumnos ACTIVOS de esa clase con el modo online encendido, y no al maestro', /m\.group_id = p_group_id and m\.status = 'active' and m\.user_id <> v_uid/.test(progress) && /join public\.online_settings os on os\.user_id = m\.user_id and os\.online_enabled/.test(progress));
ok('cada alumno trae solo id (el del miembro), apodo limpio, avatar, shared y tasks', /jsonb_build_object\(\s*'id', m\.id,\s*'nickname', case when public\.nickname_is_clean\(pp\.nickname\) then pp\.nickname end,\s*'avatar', pp\.avatar,\s*'shared', coalesce\(os\.notice_version, 0\) >= v_min_progress,\s*'tasks', case when/.test(progress));
ok('cada tarea trae solo id, estado, verified y on_time', /jsonb_build_object\(\s*'id', ct\.id,\s*'status', t\.status,\s*'verified', t\.verified_at is not null,\s*'on_time', case when/.test(progress));
ok('nunca devuelve ids de cuenta, correos ni el contenido de las tareas del alumno', !/'user_id'|'email'|display_name|\bt\.(title|description|id)\b/.test(noComments(progress)) && !/\bauth\.users\b/.test(code));
ok('solo mira las tareas del alumno que vienen de una tarea de ESTA clase (class_task_id y group_id)', /join public\.class_tasks ct on ct\.id = t\.class_task_id and ct\.group_id = p_group_id/.test(progress) && /where t\.user_id = m\.user_id/.test(progress));
ok('«a tiempo» se compara contra la fecha límite de la CLASE (ct.due_date), no la de la copia, con la hora de Ciudad de México', /t\.completed_at at time zone 'America\/Mexico_City'\)::date <= ct\.due_date/.test(progress) && !/\bt\.due_date/.test(progress) && /t\.status = 'completed' and ct\.due_date is not null/.test(progress));
ok('sin aviso v5 el alumno sale con shared false y sin tareas (tasks queda null), nunca como «no la agregó»', /case when coalesce\(os\.notice_version, 0\) >= v_min_progress then \(/.test(progress) && /\) end\s*\) order by m\.joined_at, m\.id\)/.test(progress));
const minProgress = num(/v_min_progress constant integer := (\d+)/, progress);
ok(`el aviso mínimo del progreso (${minProgress}) es la versión vigente del aviso en servidor y cliente (y mayor que la del conteo agregado)`, num(/export const NOTICE_VERSION = (\d+)/, onlineSvc) >= minProgress && minProgress === 5 && noticeVersion >= minProgress && minProgress > num(/v_min_notice constant integer := (\d+)/, list));
ok('completed_count en list_class_tasks: solo el maestro, solo tareas completadas y solo alumnos con el aviso v5', /'completed_count', case when v_uid = v_creator then \(/.test(list) && /coalesce\(os\.notice_version, 0\) >= v_min_progress\s+where t\.class_task_id = ct\.id and t\.status = 'completed'/.test(list) && num(/v_min_progress constant integer := (\d+)/, list) === minProgress);

// ---- servidor
ok('la ruta GET /:id/progress existe y llama a getClassProgress', groupsRoutes.includes("router.get('/:id/progress'") && /getClassProgress\(req\.db, req\.params\.id\)/.test(groupsRoutes));
ok('el servicio solo pasa por class_progress (rpcAction) y deja solo campos conocidos', groupsSvc.includes("rpcAction(db, 'class_progress'") && !/\.from\('tasks'\)|\.from\('class_tasks'\)/.test(groupsSvc) && /id: s\.id,\s*nickname: s\.nickname \?\? null,\s*avatar: s\.avatar \?\? DEFAULT_AVATAR,\s*shared: s\.shared === true,/.test(groupsSvc));
ok('el servicio no devuelve user_id ni correo en el progreso', !/user_id|email/.test(groupsSvc.slice(groupsSvc.indexOf('export async function getClassProgress'), groupsSvc.indexOf('// body: { title, description?, due_date? }'))));
ok('NOTICE_VERSION: la misma en servidor y cliente, y al menos 5 (la fase 12 la sube a 6)', num(/export const NOTICE_VERSION = (\d+)/, onlineSvc) === noticeVersion && noticeVersion >= 5);
ok('sw.js no cambió: sigue siendo network-first sin lista de archivos', /network-first|networkFirst|fetch\(request\)/i.test(sw) && !/addAll\(\[/.test(sw));

// ---- cliente
const ui = groupsView.slice(groupsView.indexOf('async function toggleProgress'), groupsView.indexOf('function leaveButton'));
ok('el cliente pinta todo con h() (nunca innerHTML) y no guarda nada en el navegador', !/innerHTML|insertAdjacentHTML|outerHTML/.test(ui) && !/localStorage|sessionStorage/.test(ui));
ok('«Ver progreso» solo para el maestro de una clase y llama a /groups/:id/progress', /group\.is_class\s+&&\s+group\.is_creator\s+&&\s+h\('button'[\s\S]*?toggleProgress\(group\)/.test(groupsView) && /api\.get\(`\/groups\/\$\{group\.id\}\/progress`\)/.test(ui) && /api\.get\(`\/groups\/\$\{progressGroupId\}\/progress`\)/.test(groupsView));
ok('«Sin datos» para quien no aceptó el aviso nuevo, con su explicación, y «X de Y completadas» para los demás', /'Sin datos'/.test(ui) && /Aún no acepta el aviso de privacidad nuevo\./.test(ui) && /\$\{done\} de \$\{total\} completadas/.test(ui));
ok('cada tarea del alumno dice «No la agregó» o su estado, con «a tiempo», «tarde» y «verificada» solo si está completada', /'No la agregó'/.test(ui) && /entry\.status === 'completed'/.test(ui) && /'a tiempo'/.test(ui) && /'tarde'/.test(ui) && /'verificada'/.test(ui) && /STATUS_LABELS\[entry\.status\]/.test(ui));
ok('el estado nunca depende solo del color: es texto en una etiqueta', !/style\.|setAttribute\('style'|style:/.test(ui));
ok('el alumno ve la línea que dice qué ve el maestro, al abrir las tareas de la clase', /!group\.is_creator && h\('p', \{ class: 'muted small' \}, 'El maestro ve el estado de las tareas de clase que agregas a tus tareas \(pendiente, en progreso o completada\)\. No ve nada más de tu lista\.'\)/.test(groupsView));
ok('el maestro ve en cada tarea cuántos la agregaron y cuántos la completaron', /\$\{t\.completed_count \?\? 0\} \$\{t\.completed_count === 1 \? 'la completó' : 'la completaron'\}/.test(groupsView));
ok('la ventana de nueva tarea ya no dice que el maestro «solo ve cuántos»', !/Tú solo ves cuántos/.test(dialogs) && /verás su estado en «Ver progreso»/.test(dialogs));
ok('el detalle de cada alumno es un <details> con un área de toque de al menos 44 px', /h\(\s*'details'/.test(ui) && /\.progress-detail summary \{[^}]*min-height: 44px/.test(css));
ok('se recarga el progreso cuando algo cambia (reload) y se cierra si ya no es el maestro', /progressGroupId && groups\.some\(\(g\) => g\.id === progressGroupId && g\.is_class && g\.is_creator\)/.test(groupsView));

// ---- aviso de privacidad v5
const maestros = notice.slice(notice.indexOf("title: 'Clases y maestros'"), notice.indexOf("title: 'Invitaciones por enlace'"));
ok('el aviso v5 dice qué ve el maestro de cada alumno: apodo, avatar, estado, a tiempo o tarde y verificador, solo de las tareas que el alumno agrega', /apodo, su avatar y, solo de las tareas de clase que tú decides agregar a tus tareas, en qué estado están \(pendiente, en progreso o completada\)/.test(maestros) && /si las completaste a tiempo o tarde respecto de la fecha límite de la clase/.test(maestros) && /si pasaron por el verificador/.test(maestros));
ok('el aviso v5 dice qué NO ve (el resto de tus tareas, notas, tarjetas ni correo), que sin aceptarlo sale «Sin datos» y cuándo dejas de aparecer', /No ve el resto de tus tareas, notas ni tarjetas, ni tu correo/.test(maestros) && /si no, el maestro te ve como «Sin datos»/.test(maestros) && /Si sales de la clase o apagas el modo online, dejas de aparecer/.test(maestros));
ok('el aviso ya no promete que el maestro solo ve un número', !/solo ve cuántos alumnos agregaron cada tarea/.test(notice) && !/ni si la completaste/.test(notice));
ok('«Qué datos guardamos» dice que se guarda el estado de las tareas de clase y «Tus controles» dice cómo dejar de mostrarlas', /Si estás en una clase: [^']*cuáles agregaste a tus tareas, con su estado\./.test(notice) && /Para que el maestro deje de ver una tarea de clase, borra tu copia de tus tareas o sal de la clase\./.test(notice));

// ---- README
const rd = readme.slice(readme.indexOf('Progreso de la clase (fase 11C)'));
ok('el README documenta la ruta, la función, la migración, el aviso v5 y que se corre antes de publicar', readme.includes('Progreso de la clase (fase 11C)') && ['GET /api/groups/:id/progress', 'class_progress', 'migracion-fase-11c-progreso-clase.sql', 'versión 5', 'Sin datos', 'ANTES'].every((t) => rd.includes(t)), rd.slice(0, 80));

console.log(`\n${pass} bien, ${fail} mal`);
if (fail) process.exit(1);
