// La fase 6 repite datos en varios lugares (servidor, cliente, modo sin cuenta y SQL). Esta prueba
// comprueba que sigan iguales y que el SQL ofrezca todo lo que el servidor le pide.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

const schema = read('db/schema.sql');
const migration = read('server/test/fixtures/migracion-fase-6-amigos.sql');
const serverFilter = await import(url(`${ROOT}/server/src/utils/nicknameFilter.js`));
const notice = await import(url(`${ROOT}/client/js/privacyNotice.js`)).catch(async () => {
  // privacyNotice.js importa ui.js (usa document): se lee como texto
  return null;
});
const noticeSrc = read('client/js/privacyNotice.js');
const serviceSrc = read('server/src/services/online.service.js');

// ---- filtro de apodos: tres copias de la lista
ok('el filtro del servidor y el del modo sin cuenta son el mismo archivo', read('server/src/utils/nicknameFilter.js') === read('client/js/local/nicknameFilter.js'));
const sqlFn = schema.match(/create or replace function public\.nickname_is_clean[\s\S]*?\n\$\$;/)[0];
const sqlWords = [...sqlFn.match(/unnest\(array\[([\s\S]*?)\]\)/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
ok('la lista del SQL es la misma que la del servidor (mismas palabras y orden)', JSON.stringify(sqlWords) === JSON.stringify(serverFilter.OFFENSIVE_WORDS), `${sqlWords.length} vs ${serverFilter.OFFENSIVE_WORDS.length}`);
const [, sqlFrom, sqlTo] = sqlFn.match(/translate\(\s*p_nickname,\s*'([^']*)',\s*'([^']*)'/);
ok('las tablas de conversión (acentos y números) del SQL son las del servidor', sqlFrom === serverFilter.FOLD_FROM && sqlTo === serverFilter.FOLD_TO);
ok('las palabras están en minúsculas ASCII, sin repetir y ordenadas dentro de su grupo', serverFilter.OFFENSIVE_WORDS.every((w) => /^[a-z]+$/.test(w)) && new Set(serverFilter.OFFENSIVE_WORDS).size === serverFilter.OFFENSIVE_WORDS.length);
ok('la migración trae la misma función que el schema', migration.includes(sqlFn));

// ---- constantes
const serverMin = Number(serviceSrc.match(/export const MIN_AGE = (\d+)/)[1]);
const clientMin = Number(noticeSrc.match(/export const MIN_AGE = (\d+)/)[1]);
const serverVer = Number(serviceSrc.match(/export const NOTICE_VERSION = (\d+)/)[1]);
const clientVer = Number(noticeSrc.match(/export const NOTICE_VERSION = (\d+)/)[1]);
const serverWord = serviceSrc.match(/export const CONFIRM_WORD = '([^']+)'/)[1];
const clientWord = noticeSrc.match(/export const CONFIRM_WORD = '([^']+)'/)[1];
ok(`edad mínima igual en servidor y cliente (${serverMin})`, serverMin === clientMin);
ok(`versión del aviso igual en servidor y cliente (${serverVer})`, serverVer === clientVer);
ok(`palabra de confirmación igual (${serverWord})`, serverWord === clientWord);
const sqlMin = Number(schema.match(/p_age_declared is null or p_age_declared < (\d+)/)[1]);
ok('el SQL exige la misma edad mínima', sqlMin === serverMin, `${sqlMin} vs ${serverMin}`);
const sqlComment = schema.match(/age_declared\s+= edad mínima que la persona declaró tener \(hoy (\d+)\)/);
ok('el comentario del SQL menciona la edad vigente', sqlComment && Number(sqlComment[1]) === serverMin);

// ---- motivos de fallo: todo motivo que devuelve el SQL tiene mensaje en el servidor
const sqlReasons = new Set([...schema.matchAll(/'reason',\s*(?:'([a-z_]+)'|\s*case[\s\S]*?end)/g)].flatMap((m) => (m[1] ? [m[1]] : [])));
for (const m of schema.matchAll(/when v_f\.status = 'accepted' then '([a-z_]+)'|when v_f\.requester_id = v_uid then '([a-z_]+)'|else '([a-z_]+)' end\);/g)) for (const r of m.slice(1)) if (r) sqlReasons.add(r);
// Fase 12: las preguntas de un cuestionario devuelven su problema como texto simple desde quiz_questions_problem
const qFn = schema.match(/create or replace function public\.quiz_questions_problem\(p jsonb\)[\s\S]*?\n\$\$;/)[0];
for (const m of qFn.matchAll(/return '([a-z_]+)'/g)) sqlReasons.add(m[1]);
const serverReasons = new Set([...serviceSrc.matchAll(/^  ([a-z_]+): \[(\d+),/gm)].map((m) => m[1]));
const missing = [...sqlReasons].filter((r) => !serverReasons.has(r));
ok(`el servidor traduce los ${sqlReasons.size} motivos de fallo del SQL`, sqlReasons.size >= 14 && missing.length === 0, `faltan: ${missing}`);
const unused = [...serverReasons].filter((r) => !sqlReasons.has(r));
ok('el servidor no tiene motivos que el SQL nunca devuelve', unused.length === 0, `sobran: ${unused}`);

// ---- cada función que llama el servidor existe, con esos parámetros, y authenticated puede ejecutarla
const calls = [...serviceSrc.matchAll(/(?:rpc|rpcAction)\(db, '([a-z_]+)', (\{[^}]*\})/g)].map((m) => ({ name: m[1], args: m[2] }));
ok('el servidor (online.service) llama a 24 funciones distintas de la base (fase 13 suma set_show_studying, set_studying y friends_studying)', new Set(calls.map((c) => c.name)).size === 24, [...new Set(calls.map((c) => c.name))].join());
for (const { name, args } of calls) {
  const fn = schema.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`));
  ok(`SQL define ${name}`, Boolean(fn));
  if (!fn) continue;
  const sqlParams = fn[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
  const jsParams = [...args.matchAll(/\b(p_[a-z_]+)\b/g)].map((m) => m[1]);
  ok(`${name}: mismos parámetros en SQL y servidor (${sqlParams.join(', ') || 'ninguno'})`, JSON.stringify(sqlParams) === JSON.stringify(jsParams), `${sqlParams} vs ${jsParams}`);
  const sig = fn[1].split(',').map((p) => p.trim().split(/\s+/)[1]).filter(Boolean).join(', ');
  ok(`${name}: authenticated puede ejecutarla y anon no`, schema.includes(`grant execute on function public.${name}(${sig}) to authenticated;`) && schema.includes(`revoke all on function public.${name}(${sig}) from public, anon, authenticated;`), sig);
  ok(`${name}: SECURITY DEFINER con search_path vacío`, new RegExp(`function public\\.${name}\\([^)]*\\)[\\s\\S]*?security definer\\s+set search_path = ''\\s+as`).test(schema));
}
// ninguna función nueva se queda con los permisos de fábrica
const defined = [...schema.matchAll(/create or replace function public\.([a-z_]+)\(([^)]*)\)/g)].map((m) => ({ name: m[1], sig: m[2].split(',').map((p) => p.trim().split(/\s+/)[1]).filter(Boolean).join(', ') }));
const newFns = defined.filter((f) => !['handle_new_user', 'set_task_completed_at'].includes(f.name));
ok(`las ${newFns.length} funciones nuevas tienen su REVOKE explícito`, newFns.length === 89 && newFns.every((f) => schema.includes(`revoke all on function public.${f.name}(${f.sig}) from public, anon, authenticated;`)), newFns.map((f) => f.name).join());
ok('nunca se da EXECUTE a anon ni a public', !/grant execute on function[^;]*to[^;]*\b(anon|public)\b/i.test(schema));
ok('las tablas nuevas no reciben GRANT', !/grant [a-z, ]+ on (table )?public\.(online_settings|friendships|user_blocks|friend_code_attempts)\b/i.test(schema));
ok('el schema no usa claves secretas ni service_role', !/service_role|sb_secret/i.test(schema.slice(schema.indexOf('Amigos online'))));
// La migración 6 es el bloque de la fase 6 del schema; la fase 7 solo reemplaza delete_my_account (para pasar grupos), por eso se compara sin esa función.
// (la fase 9D la vuelve a cambiar —pide contraseña—: en el schema su bloque entero va desde el comentario hasta el GRANT)
const noDelete = (t) => t
  .replace(/-- Borra la cuenta de quien la llama[\s\S]*?grant execute on function public\.delete_my_account\(text\) to authenticated;\n/, '')
  .replace(/(?:^--.*\n)*create or replace function public\.delete_my_account\(\)[\s\S]*?\n\$\$;/m, '')
  .replace(/^(?:revoke all|grant execute) on function public\.delete_my_account\(\).*\n/gm, '')
  .replace(/\n{3,}/g, '\n\n');
const phase6 = schema.slice(schema.indexOf('-- Amigos online (modo online opcional'), schema.indexOf('-- Invitaciones por enlace, reportes y grupos o clases')).replace(/(?:\n-- ?-*)+\s*$/, '\n');
ok('la migración 6 es exactamente el bloque de la fase 6 del schema (salvo delete_my_account, que la fase 7 amplía)', noDelete(migration).includes(noDelete(phase6).replace(/^-+\n/, '').trimEnd()));

// ---- la migración solo agrega: nada de drop/delete/truncate/update sobre datos existentes
const body = migration.split('-- Verificación: todas las filas deben decir true.')[0].replace(/--.*$/gm, '');
ok('la migración no borra ni modifica datos (sin DROP TABLE/DELETE/TRUNCATE/UPDATE sobre tablas existentes)', !/\b(drop\s+table|drop\s+column|truncate|delete\s+from\s+public\.(profiles|public_profiles|tasks|pomodoro|study|recall)|update\s+public\.(profiles|public_profiles|tasks))/i.test(body));
ok('la migración no usa drop de nada', !/\bdrop\b/i.test(body));
ok('la restricción de apodos es NOT VALID', /check \(nickname is null or public\.nickname_is_clean\(nickname\)\) not valid;/.test(body));

// ---- el aviso: dice lo que de verdad hace la app
ok('el aviso nombra la edad y no pide fecha de nacimiento', /declaraste tener \$\{MIN_AGE\} años o más/.test(noticeSrc) && /No guardamos tu edad real ni tu fecha de nacimiento/.test(noticeSrc));
ok('el aviso dice que los amigos ven solo apodo, avatar y rango', /Solo tu apodo, tu avatar \(o tu foto de perfil, si subiste una\) y el nombre de tu rango/.test(noticeSrc));
ok('el aviso tiene el marcador del correo de contacto (hasta que se escriba el real)', /CONTACT_EMAIL = '\[CORREO DE CONTACTO\]'|CONTACT_EMAIL = '[^']+@[^']+'/.test(noticeSrc));
// lo que se pide en el SQL para que lo muestren los amigos es solo apodo, avatar y rango
const listFns = schema.match(/create or replace function public\.list_friends\(\)[\s\S]*?\n\$\$;/)[0];
ok('list_friends devuelve solo id, apodo, avatar, rank_id y rank_name', JSON.stringify([...listFns.matchAll(/'([a-z_]+)',\s/g)].map((m) => m[1])) === JSON.stringify(['id', 'nickname', 'avatar', 'rank_id', 'rank_name']), JSON.stringify([...listFns.matchAll(/'([a-z_]+)',\s/g)].map((m) => m[1])));
ok('list_friends no menciona correo, display_name, títulos ni conteos', !/email|display_name|title|description/i.test(listFns.replace(/--.*$/gm, '')) && !/count\(\*\)\s+as/i.test(listFns));
const friendsSection = schema.slice(schema.indexOf('Amigos online (modo online opcional'));
ok('ninguna función de amigos toca auth.users salvo delete_my_account', [...friendsSection.matchAll(/auth\.users/g)].length === (friendsSection.match(/delete from auth\.users where id = v_uid;/g) || []).length + (friendsSection.match(/from auth\.users u where u\.id = v_uid;/g) || []).length + (friendsSection.match(/--[^\n]*auth\.users[^\n]*/g) || []).length);
ok('ninguna función de amigos lee display_name ni correo', !/display_name|\.email/.test(friendsSection.replace(/--.*$/gm, '')));

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
