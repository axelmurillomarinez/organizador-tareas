// Fase 11A (clases y maestros): el schema, la migración, el servidor, el cliente y el README tienen que decir lo mismo,
// la migración no debe tocar datos y los códigos de maestro no se pueden pedir desde la app.
import { readFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const noComments = (t) => t.replace(/--.*$/gm, '');

const schema = read('db/schema.sql');
const HEADER = '-- Clases y maestros (fase 11A)';
const start = schema.lastIndexOf('-- ----', schema.indexOf(HEADER));
const block = schema.slice(start).trimEnd() + '\n';
const code = noComments(block);
const migration = read('server/test/fixtures/migracion-fase-11a-clases.sql');
const migCode = noComments(migration);
const before11a = read('server/test/fixtures/schema-antes-11a-extractos.sql');
const groupsSvc = read('server/src/services/groups.service.js');
const onlineSvc = read('server/src/services/online.service.js');
const groupsRoutes = read('server/src/routes/groups.js');
const groupsView = read('client/js/views/groupsView.js');
const profileView = read('client/js/views/profileView.js');
const dialogs = read('client/js/socialDialogs.js');
const readme = read('README.md');
const fnBlock = (text, name) => text.match(new RegExp(`(?:^--[^\\n]*\\n)*create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?\\n\\$\\$;\\n`, 'm'))[0];
const fnBody = (name) => fnBlock(block, name);
const NEW_FNS = ['new_teacher_code', 'become_teacher', 'teacher_state', 'create_class', 'set_class_syllabus'];
const REDEFINED = ['pass_group_on', 'join_group', 'list_groups'];

// ---- el bloque del schema y la migración
ok('el bloque de la fase 11A está al final del schema', start > schema.indexOf('-- Nombres de grupo: caracteres permitidos (fase 9D)') && block.includes('create or replace function public.set_class_syllabus'));
ok('la migración trae el bloque entero, tal cual (comentarios incluidos)', migration.includes(block.slice(block.indexOf(HEADER) - 0).replace(/^[\s\S]*?\n(?=-- Una CLASE)/, '')) || migration.includes(block.slice(block.indexOf('create table if not exists public.teacher_codes'))), 'diferencias');
ok('la migración trae las 5 funciones nuevas idénticas al schema', NEW_FNS.every((f) => migration.includes(fnBody(f))));
ok('la migración trae las 3 funciones redefinidas idénticas al schema', REDEFINED.every((f) => migration.includes(fnBlock(schema, f))));
ok('las 3 redefinidas del schema ya NO son las de antes de la fase 11A', REDEFINED.every((f) => fnBlock(schema, f) !== fnBlock(before11a, f)));
ok('la migración dice que se corre ANTES de publicar, que se puede repetir y que no modifica ni borra filas', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration) && /NO modifica ni borra ninguna fila/.test(migration));
ok('la migración explica cómo dar de alta a un maestro y que el código no se pega en chats ni en el repositorio', /select public\.new_teacher_code\('Maestra Laura'\);/.test(migration) && /No lo\n-- pegues en un chat ni en el repositorio/.test(migration));
ok('la migración termina con una verificación de 6 filas', (migration.match(/\n\s*union all\s*\n/g) ?? []).length === 5 && /select [\s\S]*;\s*$/.test(migration));

// ---- la migración no toca datos
const outsideFns = migCode.replace(/create or replace function[\s\S]*?\n\$\$;/g, '');
ok('fuera de las funciones, la migración solo crea tablas, columnas e índices nuevos, activa RLS y quita permisos (ningún INSERT, UPDATE, DELETE, TRUNCATE ni DROP)', !/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+(table|column|function|index|policy|constraint|trigger))\b/i.test(outsideFns), outsideFns.match(/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+\w+)\b/i)?.[0]);
ok('tablas, columnas e índices con IF NOT EXISTS', [...code.matchAll(/create table (if not exists )?public\.\w+/g)].every((m) => m[1]) && [...code.matchAll(/add column (if not exists )?\w+/g)].every((m) => m[1]) && [...code.matchAll(/create index (if not exists )?\w+/g)].every((m) => m[1]) && [...code.matchAll(/add column/g)].length === 2);
ok('las 2 columnas nuevas son opcionales o con valor por defecto (los grupos viejos no se rompen)', /add column if not exists is_class boolean not null default false;/.test(code) && /add column if not exists syllabus text\s+constraint study_groups_syllabus_check check \(syllabus is null or char_length\(syllabus\) <= 5000\);/.test(code));
ok('la única restricción nueva sobre filas viejas es la del temario, que acepta null (ningún grupo viejo la incumple)', [...code.matchAll(/\bconstraint\b/g)].length === 1);

// ---- permisos y seguridad
ok('RLS activa en las 2 tablas, sin políticas y sin ningún GRANT para anon ni authenticated', /alter table public\.teacher_codes enable row level security;/.test(code) && /alter table public\.teachers\s+enable row level security;/.test(code) && !/create policy/i.test(code) && /revoke all on table public\.teacher_codes, public\.teachers from anon, authenticated;/.test(code) && !/grant [a-z, ]+ on (table )?public\.(teacher_codes|teachers)/i.test(code));
ok('las 5 funciones nuevas tienen REVOKE a public, anon y authenticated', NEW_FNS.every((f) => new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, authenticated;`).test(block)));
const GRANTED = ['become_teacher', 'teacher_state', 'create_class', 'set_class_syllabus'];
ok('authenticated solo puede ejecutar become_teacher, teacher_state, create_class y set_class_syllabus', [...block.matchAll(/grant execute on function public\.(\w+)\(/g)].map((m) => m[1]).sort().join() === [...GRANTED].sort().join());
ok('new_teacher_code NO tiene GRANT: la app no puede generar códigos de maestro', !/grant[^;]*new_teacher_code/i.test(block) && /revoke all on function public\.new_teacher_code\(text\) from public, anon, authenticated;/.test(block));
ok('las 4 funciones de la app son SECURITY DEFINER con search_path vacío', GRANTED.every((f) => new RegExp(`function public\\.${f}\\([^)]*\\)\\s+returns \\w+\\s+language plpgsql\\s+(?:stable\\s+)?security definer\\s+set search_path = ''\\s+as`).test(block)));
ok('new_teacher_code tiene search_path vacío y NO es security definer (solo la corre quien tiene acceso al SQL Editor)', /function public\.new_teacher_code\(p_note text default null\)\s+returns text\s+language plpgsql\s+set search_path = ''\s+as/.test(block) && !/security definer/i.test(fnBody('new_teacher_code')));
ok('el código se guarda y se busca solo como hash SHA-256 (nunca en claro)', /insert into public\.teacher_codes \(code_hash, note\)\s+values \(encode\(sha256\(convert_to\(v_code, 'UTF8'\)\), 'hex'\)/.test(fnBody('new_teacher_code')) && /where code_hash = encode\(sha256\(convert_to\(v_code, 'UTF8'\)\), 'hex'\) and used_at is null\s+for update/.test(fnBody('become_teacher')) && /code_hash\s+text not null unique check \(code_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/.test(code));
ok('un código se canjea una sola vez (used_at is null + for update) y marca quién lo usó', /update public\.teacher_codes set used_by = v_uid, used_at = now\(\) where id = v_id;/.test(fnBody('become_teacher')));
ok('los intentos fallidos comparten el límite de 10 por hora con los códigos de amigo y de grupo', /public\.attempts_exceeded\(v_uid\)/.test(fnBody('become_teacher')) && /insert into public\.friend_code_attempts \(user_id\) values \(v_uid\);\s+return jsonb_build_object\('ok', false, 'reason', 'bad_teacher_code'\)/.test(fnBody('become_teacher')));
ok('crear clase y editar temario exigen ser maestro; crear clase exige el modo online', /from public\.teachers where user_id = v_uid/.test(fnBody('create_class')) && /'not_teacher'/.test(fnBody('create_class')) && /'online_off'/.test(fnBody('create_class')) && /'not_teacher'/.test(fnBody('set_class_syllabus')));
ok('solo el maestro de esa clase edita su temario (creator_id = v_uid y is_class)', /where id = p_group_id and creator_id = v_uid and is_class/.test(fnBody('set_class_syllabus')));
ok('list_groups solo devuelve el temario de las clases', /'is_class', g\.is_class,\s+'syllabus', case when g\.is_class then g\.syllabus end,/.test(fnBlock(schema, 'list_groups')));
ok('pass_group_on borra la clase (no la pasa a un alumno) antes de buscar a quién pasarla', (() => { const f = fnBlock(schema, 'pass_group_on'); return f.indexOf('is_class') > -1 && f.indexOf('delete from public.study_groups where id = p_group_id; return true;') > -1 && f.indexOf('delete from public.study_groups where id = p_group_id; return true;') < f.indexOf('update public.study_groups'); })() || /is_class\) then\s+delete from public\.study_groups where id = p_group_id;\s+return true;/.test(fnBlock(schema, 'pass_group_on')));
ok('ninguna función de 11A usa claves secretas ni service_role, ni lee correos o display_name', !/service_role|sb_secret/i.test(code) && !/\bemail\b|display_name/i.test(code));

// ---- números iguales en SQL, servidor, cliente y README
const num = (re, src) => Number(src.match(re)?.[1]);
ok('tope de 10 clases: SQL, mensaje del servidor, ventana del cliente y README', num(/c_max_classes constant integer := (\d+);/, fnBody('create_class')) === 10 && /creator_id = v_uid and is_class\) >= c_max_classes then\s+return jsonb_build_object\('ok', false, 'reason', 'too_many_classes'\)/.test(fnBody('create_class')) && /Ya creaste 10 clases/.test(onlineSvc) && /hasta 10 clases/.test(dialogs) && /10 clases/.test(readme));
ok('tope de 60 alumnos: SQL (join_group), mensaje del servidor, texto del cliente y README', num(/c_max_class_members constant integer := (\d+);/, fnBlock(schema, 'join_group')) === 60 && /60 en una clase/.test(onlineSvc) && /60 en una clase/.test(groupsView) && /hasta 60 por clase/.test(dialogs) && /60 (personas|alumnos)/.test(readme));
ok('el tope de 40 de los grupos normales no cambió', num(/c_max_members constant integer := (\d+);/, fnBlock(schema, 'join_group')) === 40);
const sqlSyl = [...code.matchAll(/5000/g)].length;
ok('temario de 5000: CHECK de la tabla, set_class_syllabus, mensaje del servidor, tope del cliente y README', /char_length\(syllabus\) <= 5000/.test(code) && /char_length\(v_text\) > 5000/.test(fnBody('set_class_syllabus')) && sqlSyl >= 2 && /hasta 5000 caracteres/.test(onlineSvc) && num(/export const SYLLABUS_MAX = (\d+)/, dialogs) === 5000 && /maxlength: SYLLABUS_MAX/.test(dialogs) && /5000 caracteres/.test(readme));
ok('servidor: tope de entrada del temario (10000) es mayor que el de la base (la base manda)', num(/const MAX_SYLLABUS_INPUT = (\d+)/, groupsSvc) === 10000);
ok('código de maestro: 12 caracteres en SQL (4 + 4 + 4), servidor y campo del cliente (14 con guiones)', /v_code text := public\.new_friend_code\(\) \|\| substr\(public\.new_friend_code\(\), 1, 4\);/.test(fnBody('new_teacher_code')) && num(/const TEACHER_CODE_LENGTH = (\d+)/, groupsSvc) === 12 && /maxlength: 14/.test(dialogs) && /ABCD-EFGH-JKLM/.test(dialogs));
ok('el cliente nunca guarda el código de maestro (ni localStorage ni sessionStorage)', !/localStorage|sessionStorage/.test(dialogs.slice(dialogs.indexOf('askTeacherCode'))) && !/localStorage|sessionStorage/.test(profileView));

// ---- servidor: motivos, rutas y que la app no pueda generar códigos
const sqlReasons = (t) => [...new Set([...t.matchAll(/'reason',\s*'([a-z_]+)'/g)].map((m) => m[1]))];
const known = new Set([...onlineSvc.matchAll(/^\s{2}([a-z_]+):\s*\[\d{3},/gm)].map((m) => m[1]));
const all11a = NEW_FNS.flatMap((f) => sqlReasons(fnBody(f)));
const missing = all11a.filter((r) => !known.has(r));
ok(`el servidor traduce los motivos de las funciones nuevas (${[...new Set(all11a)].sort().join(', ')})`, missing.length === 0 && all11a.length >= 8, missing.join());
ok('el servidor llama a become_teacher, teacher_state, create_class y set_class_syllabus con los parámetros de SQL', /rpcAction\(db, 'become_teacher', \{ p_code: code \}\)/.test(groupsSvc) && /rpc\(db, 'teacher_state', \{\}\)/.test(groupsSvc) && /rpcAction\(db, 'create_class', \{ p_name: cleanName\(body\) \}\)/.test(groupsSvc) && /rpcAction\(db, 'set_class_syllabus', \{ p_group_id: assertId\(groupId\), p_text: text \}\)/.test(groupsSvc) && /function public\.become_teacher\(p_code text\)/.test(block) && /function public\.create_class\(p_name text\)/.test(block) && /function public\.set_class_syllabus\(p_group_id uuid, p_text text\)/.test(block));
ok('ni el servidor ni el cliente llaman a new_teacher_code', ![groupsSvc, onlineSvc, groupsRoutes, groupsView, profileView, dialogs].some((t) => /new_teacher_code/.test(noComments(t.replace(/\/\/.*$/gm, '')))));
ok('el servidor y el cliente solo usan SECURITY DEFINER vía la clave publishable (sin claves secretas)', !/service_role|sb_secret|SUPABASE_SERVICE/i.test(groupsSvc + groupsRoutes));
ok('rutas nuevas montadas en /api/groups, que ya va después de requireAuth', /router\.get\('\/teacher'/.test(groupsRoutes) && /router\.post\('\/teacher'/.test(groupsRoutes) && /router\.post\('\/classes'/.test(groupsRoutes) && /router\.put\('\/:id\/syllabus'/.test(groupsRoutes));

// ---- cliente: texto sin innerHTML y el temario como texto
ok('el temario y los nombres se pintan con h() (nunca con innerHTML)', !/innerHTML|insertAdjacentHTML|outerHTML/.test(groupsView + profileView + dialogs));
ok('la lista de grupos del cliente usa is_class y syllabus que manda el servidor', /g\.is_class === true/.test(groupsSvc) && /group\.is_class/.test(groupsView) && /group\.syllabus/.test(groupsView));
ok('el servidor no manda el temario de un grupo normal aunque la base lo enviara', /syllabus: g\.is_class === true \? \(g\.syllabus \?\? null\) : null/.test(groupsSvc));

// ---- README
ok('el README documenta las 4 rutas, new_teacher_code y que la clase se borra si el maestro se va', ['GET /api/groups/teacher', 'POST /api/groups/teacher', 'POST /api/groups/classes', 'PUT /api/groups/:id/syllabus', 'new_teacher_code', 'migracion-fase-11a-clases.sql'].every((t) => readme.includes(t)) && /se borra/.test(readme.slice(readme.indexOf('Clases y maestros'))));
ok('el aviso de privacidad no cambió en 11A (la versión sigue siendo 3: el maestro no ve nada nuevo de los alumnos)', num(/export const NOTICE_VERSION = (\d+)/, onlineSvc) === 3 && num(/export const NOTICE_VERSION = (\d+)/, read('client/js/privacyNotice.js')) === 3);

console.log(`\n${pass}/${pass + fail} comprobaciones correctas`);
process.exit(fail ? 1 : 0);
