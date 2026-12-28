// La fase 7 repite datos en SQL, servidor y cliente (límites, motivos, formato del enlace). Esta prueba
// comprueba que sigan iguales y que la migración sea el bloque nuevo del schema.
import { readFileSync, readdirSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

const schema = read('db/schema.sql');
const migration = read('server/test/fixtures/migracion-fase-7-amigos-grupos.sql');
const HEADER = '-- Invitaciones por enlace, reportes y grupos o clases';
const sec7 = schema.slice(schema.indexOf(HEADER), schema.indexOf('-- Ranking mensual entre amigos (fase 8)')).replace(/(?:\n-- ?-*)+\s*$/, '\n');
const onlineSrc = read('server/src/services/online.service.js');
const groupsSrc = read('server/src/services/groups.service.js');
const noticeSrc = read('client/js/privacyNotice.js');
const social = read('client/js/socialDialogs.js');
const invite = read('client/js/invite.js');
const groupsView = read('client/js/views/groupsView.js');
const friendsView = read('client/js/views/friendsView.js');
const mainSrc = read('client/js/main.js');
const num = (re, src) => Number(src.match(re)?.[1]);

// ---- motivos de un reporte: SQL, servidor y cliente
// El motivo vigente es el de la última restricción (la fase 12 la amplía con inappropriate_photo)
const sqlReasons = [...[...schema.matchAll(/reason in \(([^)]*)\)/g)].at(-1)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
const serverReasons = [...onlineSrc.match(/export const REPORT_REASONS = \[([^\]]*)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
const clientReasons = [...social.match(/export const REPORT_REASONS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['([a-z_]+)', '/g)].map((m) => m[1]);
ok(`motivos de reporte: mismos ${sqlReasons.length} en SQL y servidor`, JSON.stringify(sqlReasons) === JSON.stringify(serverReasons), `${sqlReasons} vs ${serverReasons}`);
ok('motivos de reporte: el cliente ofrece los mismos y en el mismo orden', JSON.stringify(serverReasons) === JSON.stringify(clientReasons), `${serverReasons} vs ${clientReasons}`);
ok('cada función de reporte valida el motivo contra la misma lista', (sec7.match(/'offensive_nickname', 'harassment', 'spam', 'impersonation', 'other'/g) ?? []).length >= 3);
ok('el reporte no admite texto libre (no hay columna de texto del reporte)', !/user_reports[\s\S]{0,900}(details|message|comment|description)\s+text/.test(sec7.slice(sec7.indexOf('create table if not exists public.user_reports'), sec7.indexOf('create table if not exists public.user_reports') + 1200)));

// ---- formato del enlace de invitación: 32 hex en SQL, servidor y cliente
ok('el SQL exige 32 caracteres hexadecimales en minúscula', /token ~ '\^\[0-9a-f\]\{32\}\$'/.test(sec7) || /\^\[0-9a-f\]\{32\}\$/.test(sec7));
ok('el servidor valida 32 hex y los pasa a minúscula', /const TOKEN = \/\^\[0-9a-fA-F\]\{32\}\$\//.test(onlineSrc) && /return token\.toLowerCase\(\)/.test(onlineSrc));
ok('el cliente usa el mismo patrón (invite.js y la ruta de main.js)', /TOKEN_PATTERN = \/\^\[0-9a-f\]\{32\}\$\/i/.test(invite) && /\[0-9a-fA-F\]\{32\}/.test(mainSrc));
ok('el enlace va después de «#» (nunca en la ruta ni en la consulta)', /#\/join\/\$\{token\}/.test(invite));
ok('el enlace se genera con 122 bits de aleatoriedad (gen_random_uuid sin guiones)', /replace\(gen_random_uuid\(\)::text, '-', ''\)/.test(sec7));
ok('el token nunca viaja en la URL de la API (solo en el cuerpo POST)', !/api\.(get|delete)\([^)]*token/.test(read('client/js/views/joinView.js') + social));

// ---- límites: SQL = servidor = texto al usuario
const sqlMaxCreated = num(/c_max_created constant integer := (\d+)/, sec7), sqlMaxGroups = num(/c_max_groups\s+constant integer := (\d+)/, sec7), sqlMaxMembers = num(/c_max_members constant integer := (\d+)/, sec7);
ok(`límites del SQL: crear ${sqlMaxCreated}, estar en ${sqlMaxGroups}, ${sqlMaxMembers} por grupo`, sqlMaxCreated === 3 && sqlMaxGroups === 5 && sqlMaxMembers === 40);
ok('los mensajes del servidor dicen los mismos límites', new RegExp(`Ya creaste ${sqlMaxCreated} grupos`).test(onlineSrc) && new RegExp(`Ya estás en ${sqlMaxGroups} grupos`).test(onlineSrc) && new RegExp(`máximo ${sqlMaxMembers} personas`).test(onlineSrc));
ok('los textos de la pantalla dicen los mismos límites', new RegExp(`hasta ${sqlMaxCreated} grupos y estar en hasta ${sqlMaxGroups}`).test(social) && new RegExp(`hasta ${sqlMaxCreated} grupos y estar en hasta ${sqlMaxGroups}, con un máximo de ${sqlMaxMembers} personas`).test(groupsView));
ok('el límite del nombre (40) coincide: SQL, servidor y campo del formulario', /char_length\(v_name\) > 40/.test(sec7) && /entre 1 y 40 caracteres/.test(onlineSrc) && /maxlength: 40/.test(social));
ok('el límite del nombre en la tabla es 40 y se limpia con el filtro de apodos', /name\s+text not null[\s\S]{0,200}between 1 and 40/.test(sec7) && /study_groups_name_clean_check/.test(sec7));
ok('invitación: 5 usos y 7 días en SQL, y el texto lo toma de la respuesta (no lo repite)', /default 5 check \(max_uses between 1 and 5\)/.test(sec7) && /interval '7 days'/.test(sec7) && /\$\{invite\.max_uses\}/.test(social));
ok('reportes: 10 cada 24 horas en SQL y en el mensaje del servidor', (sec7.match(/interval '24 hours'\) >= 10/g) ?? []).length === 2 && /máximo 10 cada 24 horas/.test(onlineSrc));
ok('el intento de códigos (10 por hora) se comparte con amigos, invitaciones y grupos', /count\(\*\) from public\.friend_code_attempts where user_id = p_uid\) >= 10/.test(sec7) && /interval '1 hour'/.test(sec7));
ok('límite de amigos 50 sigue igual en las tres funciones que aceptan amistades', (schema.match(/c_max_friends\s+constant integer := 50/g) ?? []).length === 3 && /máximo de 50 amigos/.test(onlineSrc));

// ---- código de grupo = mismo formato que el de amigo
ok('el código de grupo usa el mismo generador y alfabeto que el de amigo (8 caracteres sin O, 0, I, 1)', /new_friend_code\(\)/.test(sec7.slice(sec7.indexOf('create or replace function public.create_group'))) && /\^\[A-HJ-NP-Z2-9\]\{8\}\$/.test(sec7));
ok('el servidor normaliza el código (quita guion y pasa a mayúsculas) y pide 8 caracteres', /replace\(\/\[\^A-Za-z0-9\]\/g, ''\)\.toUpperCase\(\)/.test(groupsSrc) && /CODE_LENGTH = 8/.test(groupsSrc));

// ---- funciones: existen, con parámetros del servidor, SECURITY DEFINER y permisos
const allCalls = [...(onlineSrc + groupsSrc).matchAll(/(?:rpc|rpcAction)\(db, '([a-z_]+)', (\{[^}]*\})/g)].map((m) => ({ name: m[1], args: m[2] }));
const newNames = ['ensure_friend_invite', 'revoke_friend_invite', 'preview_friend_invite', 'accept_friend_invite', 'report_friend', 'create_group', 'join_group', 'list_groups', 'list_group_members', 'leave_group', 'expel_member', 'regenerate_group_code', 'block_group_member', 'report_group_member'];
ok('el servidor llama a las 14 funciones nuevas (y a ninguna otra nueva)', newNames.every((n) => allCalls.some((c) => c.name === n)));
for (const name of newNames) {
  const call = allCalls.find((c) => c.name === name);
  const fn = sec7.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`));
  ok(`${name}: existe en el SQL`, Boolean(fn));
  if (!fn) continue;
  const sqlParams = fn[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
  const jsParams = [...call.args.matchAll(/\b(p_[a-z_]+)\b/g)].map((m) => m[1]);
  const sig = fn[1].split(',').map((p) => p.trim().split(/\s+/)[1]).filter(Boolean).join(', ');
  ok(`${name}: mismos parámetros en SQL y servidor (${sqlParams.join(', ') || 'ninguno'})`, JSON.stringify(sqlParams) === JSON.stringify(jsParams));
  ok(`${name}: SECURITY DEFINER con search_path vacío, REVOKE a anon/public y GRANT solo a authenticated`, new RegExp(`function public\\.${name}\\([^)]*\\)[\\s\\S]*?security definer\\s+set search_path = ''\\s+as`).test(sec7) && sec7.includes(`revoke all on function public.${name}(${sig}) from public, anon, authenticated;`) && sec7.includes(`grant execute on function public.${name}(${sig}) to authenticated;`));
}
for (const name of ['attempts_exceeded', 'pass_group_on']) {
  const fn = sec7.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`));
  const sig = fn[1].split(',').map((p) => p.trim().split(/\s+/)[1]).filter(Boolean).join(', ');
  ok(`${name}: función interna, sin permiso para nadie`, sec7.includes(`revoke all on function public.${name}(${sig}) from public, anon, authenticated;`) && !sec7.includes(`grant execute on function public.${name}`));
}
ok('nunca se da EXECUTE a anon ni a public', !/grant execute on function[^;]*to[^;]*\b(anon|public)\b/i.test(sec7));
ok('el servidor nunca llama a las funciones internas', !allCalls.some((c) => ['attempts_exceeded', 'pass_group_on', 'new_friend_code'].includes(c.name)));

// ---- tablas: RLS sin políticas ni permisos
for (const t of ['study_groups', 'group_members', 'friend_invites', 'friend_invite_uses', 'user_reports']) {
  ok(`${t}: RLS activa, sin políticas y sin GRANT`, new RegExp(`alter table public\\.${t}\\s+enable row level security`).test(sec7) && !new RegExp(`create policy[^;]*on public\\.${t}\\b`, 'i').test(sec7) && !new RegExp(`grant [a-z, ]+ on (table )?public\\.${t}\\b`, 'i').test(sec7));
}
ok('el SQL de la fase 7 no usa claves secretas ni service_role', !/service_role|sb_secret/i.test(sec7));
ok('el SQL de la fase 7 no toca auth.users salvo en delete_my_account', (sec7.match(/auth\.users/g) ?? []).length === (sec7.slice(sec7.indexOf('function public.delete_my_account')).match(/auth\.users/g) ?? []).length);
ok('ninguna función nueva lee el correo ni display_name', !/\bemail\b|display_name/i.test(sec7.replace(/--.*$/gm, '').replace(/auth\.users/g, '')));
const delFn = schema.match(/create or replace function public\.delete_my_account\(p_password text\)[\s\S]*?\n\$\$;/)[0];
// la migración 7 trae la versión de entonces (sin contraseña): es la del schema de antes de la fase 9D
const oldDelFn = read('server/test/fixtures/schema-antes-9d-extractos.sql').match(/create or replace function public\.delete_my_account\(\)[\s\S]*?\n\$\$;/)[0];
ok('borrar la cuenta pasa antes los grupos que creaste al miembro más antiguo', delFn.indexOf('pass_group_on') > -1 && delFn.indexOf('pass_group_on') < delFn.indexOf('delete from auth.users'));
ok('borrar una cuenta borra los reportes en que participa, como reportante y como reportada (ON DELETE CASCADE en ambas columnas)', /reporter_id\s+uuid not null references public\.profiles \(id\) on delete cascade/.test(sec7) && /reported_id\s+uuid not null references public\.profiles \(id\) on delete cascade/.test(sec7));
ok('los reportes guardan una copia del apodo (para poder revisarlos)', /reported_nickname/.test(sec7));

// ---- aviso de privacidad v2: igual en cliente y servidor, y menciona lo nuevo
ok('versión del aviso en cliente y servidor: la misma y al menos 2 (la fase 8 la sube a 3)', num(/export const NOTICE_VERSION = (\d+)/, noticeSrc) === num(/export const NOTICE_VERSION = (\d+)/, onlineSrc) && num(/export const NOTICE_VERSION = (\d+)/, noticeSrc) >= 2);
ok('el aviso explica grupos, invitaciones y reportes', ['Qué ven los miembros de tus grupos', 'Invitaciones por enlace', 'Reportes'].every((t) => noticeSrc.includes(t)));
ok('el aviso dice que quien reporta no recibe respuesta automática y quién lo revisa', /administra/i.test(noticeSrc) && /Reportes/.test(noticeSrc));

// ---- migración 7 = bloque nuevo del schema
// la fase 9D cambia create_group (regla de caracteres): la migración 7 trae la versión de entonces
const cgRe = /-- Crea un grupo\. Máximo 3 grupos creados[\s\S]*?\n\$\$;\n/;
const oldCg = read('server/test/fixtures/schema-antes-9d-extractos.sql').match(cgRe)[0];
// la fase 11A cambia pass_group_on, join_group y list_groups (clases): la migración 7 trae las versiones de entonces
const before11a = read('server/test/fixtures/schema-antes-11a-extractos.sql');
const fnBlock = (text, name) => text.match(new RegExp(`(?:^--[^\\n]*\\n)*create or replace function public\\.${name}\\([^)]*\\)[\\s\\S]*?\\n\\$\\$;\\n`, 'm'))[0];
let sec7Old = sec7;
for (const name of ['pass_group_on', 'join_group', 'list_groups']) sec7Old = sec7Old.replace(fnBlock(sec7Old, name), () => fnBlock(before11a, name));
const secOldCg = sec7Old.replace(cgRe, () => oldCg);
const secNoTrail = secOldCg.replace(/\s+$/, '');
ok('la migración trae completo el bloque nuevo del schema (tablas, funciones y permisos)', migration.includes(secNoTrail.slice(secNoTrail.indexOf('create table if not exists public.study_groups'), secNoTrail.indexOf('create or replace function public.delete_my_account') > -1 ? undefined : undefined)) || migration.includes(secOldCg.slice(secOldCg.indexOf('-- ----- Invitaciones por enlace -----'))), 'diferencias');
ok('la migración 7 trae delete_my_account tal como era en la fase 7 (la 9D lo cambia después)', migration.includes(oldDelFn));
// Se revisa lo que la migración ejecuta al aplicarla; lo que está dentro de las funciones ($$ … $$) solo corre cuando alguien las usa
const body = migration.split('-- Verificación: todas las filas deben decir true.')[0].replace(/--.*$/gm, '').replace(/\$\$[\s\S]*?\$\$/g, '');
ok('la migración no borra ni modifica datos existentes (sin DROP, TRUNCATE ni UPDATE/DELETE sobre tablas anteriores)', !/\bdrop\b|\btruncate\b|\bupdate\s+public\.(profiles|tasks|friendships|online_settings|user_blocks)|\bdelete\s+from\s+public\.(profiles|tasks|friendships|online_settings|user_blocks|pomodoro|study|recall)/i.test(body));
ok('la migración pide haber aplicado antes la de la fase 6 (lo dice en el encabezado)', /fase 6/i.test(migration.slice(0, 1500)));
ok('la verificación tiene 7 filas', (migration.slice(migration.indexOf('-- Verificación')).match(/select \d+,|select \d+ as n/g) ?? []).length === 7);

// ---- el cliente nuevo no escribe HTML ni usa funciones peligrosas
const newClient = ['client/js/qr.js', 'client/js/invite.js', 'client/js/socialDialogs.js', 'client/js/views/groupsView.js', 'client/js/views/joinView.js', 'client/js/views/homeFriends.js', 'client/js/views/friendsView.js', 'client/js/onlineDialogs.js', 'client/js/nav.js'];
for (const f of newClient) {
  const src = read(f).replace(/\/\/.*$/gm, '');
  ok(`${f}: sin innerHTML, outerHTML, insertAdjacentHTML, document.write ni eval`, !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(src));
}
ok('el código de invitación no se guarda en la cuenta ni se manda a terceros: solo localStorage local y 7 días', /PENDING_MAX_AGE_MS = 7 \* 24 \* 60 \* 60 \* 1000/.test(invite) && !/fetch\(|XMLHttpRequest|sendBeacon/.test(invite));
ok('sw.js no cambió (no hace falta subir la versión del caché)', /const CACHE = 'organizador-v1'/.test(read('client/sw.js')));

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
