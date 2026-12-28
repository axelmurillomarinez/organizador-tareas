// La fase 8 repite datos en SQL, servidor y cliente (versión del aviso, tope diario, zona horaria, campos
// del ranking). Esta prueba comprueba que sigan iguales y que la migración sea el bloque nuevo del schema.
import { readFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const num = (re, src) => Number(src.match(re)?.[1]);

const schema = read('db/schema.sql');
const migration = read('server/test/fixtures/migracion-fase-8-ranking.sql');
const HEADER = '-- Ranking mensual entre amigos (fase 8)';
const i9 = schema.indexOf('-- Topes por cuenta (fase 9A)');
const sec8 = schema.slice(schema.indexOf(HEADER), i9 > 0 ? schema.lastIndexOf('-- ----', i9) : undefined); // sin el bloque de la fase 9A
const service = read('server/src/services/online.service.js');
const routes = read('server/src/routes/online.js');
const notice = read('client/js/privacyNotice.js');
const rankingView = read('client/js/views/rankingView.js');
const friendsView = read('client/js/views/friendsView.js');
const mainSrc = read('client/js/main.js');
const css = read('client/css/styles.css');
// Fase 12 vuelve a definir esta función (suma la foto y cuenta los puntos de cuestionarios): vale la última definición
const rankFn = [...schema.matchAll(/create or replace function public\.get_friends_ranking\(\)[\s\S]*?\n\$\$;/g)].at(-1)[0];
const visFn = sec8.match(/create or replace function public\.set_ranking_visibility\(p_visible boolean\)[\s\S]*?\n\$\$;/)[0];
const stateFn = sec8.match(/create or replace function public\.online_state\(\)[\s\S]*?\n\$\$;/)[0];
const noComments = (t) => t.replace(/--.*$/gm, '');

// ---- el bloque del schema
ok('el bloque de la fase 8 está al final del schema', schema.indexOf(HEADER) > schema.indexOf('-- Invitaciones por enlace, reportes y grupos o clases'));
ok('agrega la columna show_in_rankings solo si no existe, con valor predeterminado (seguro con usuarios existentes)', /alter table public\.online_settings\s+add column if not exists show_in_rankings boolean not null default true;/.test(sec8));
ok('el bloque no borra ni modifica datos ni tablas', !/\b(drop|delete|truncate)\b/i.test(noComments(sec8).replace(/drop policy/gi, '')) && !/\balter table[^;]*\b(drop|alter column|rename)\b/i.test(noComments(sec8)) && !/\b(update|insert into)\s+public\.(tasks|profiles|friendships|public_profiles)\b/i.test(noComments(sec8)));
ok('las tres funciones son SECURITY DEFINER con search_path vacío', [rankFn, visFn, stateFn].every((f) => /security definer\s+set search_path = ''/.test(f)));
ok('las tres usan auth.uid() y exigen sesión (not_authenticated)', [rankFn, visFn, stateFn].every((f) => /auth\.uid\(\)/.test(f) && /not_authenticated/.test(f)));
ok('get_friends_ranking y online_state son de solo lectura (stable); set_ranking_visibility escribe', /\bstable\b/.test(rankFn.split('as $$')[0]) && /\bstable\b/.test(stateFn.split('as $$')[0]) && !/\bstable\b/.test(visFn.split('as $$')[0]));
for (const [name, sig] of [['online_state', ''], ['set_ranking_visibility', 'boolean'], ['get_friends_ranking', '']]) {
  ok(`${name}: revoke a public, anon y authenticated y grant solo a authenticated`, sec8.includes(`revoke all on function public.${name}(${sig}) from public, anon, authenticated;`) && sec8.includes(`grant execute on function public.${name}(${sig}) to authenticated;`));
}
ok('nunca se da EXECUTE a anon ni a public en este bloque', !/grant execute on function[^;]*to[^;]*\b(anon|public)\b/i.test(sec8));
ok('no se agrega ninguna política ni GRANT a tablas', !/create policy|grant (select|insert|update|delete|all) on/i.test(noComments(sec8)));
ok('el bloque no usa claves secretas ni service_role', !/service_role|sb_secret/i.test(sec8));

// ---- privacidad: qué devuelve el ranking
const keys = [...rankFn.matchAll(/jsonb_build_object\(\s*'position'[\s\S]*?\)\s*order by/g)].map((m) => [...m[0].matchAll(/'([a-z_]+)',/g)].map((k) => k[1]))[0];
ok('cada fila del ranking tiene exactamente: position, nickname, avatar, photo, rank_id, rank_name, tasks, is_me', JSON.stringify(keys) === JSON.stringify(['position', 'nickname', 'avatar', 'photo', 'rank_id', 'rank_name', 'tasks', 'is_me']), JSON.stringify(keys));
const serverKeys = [...service.match(/const RANKING_FIELDS = \[([^\]]*)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
ok('el servidor copia justo esos mismos campos y ninguno más', JSON.stringify(serverKeys) === JSON.stringify(keys), `${serverKeys} vs ${keys}`);
ok('el ranking no devuelve ids de personas, correo, display_name ni títulos o descripciones de tareas', !/user_id'|'id'|email|display_name|'title'|'description'/.test(noComments(rankFn).replace(/auth\.users/g, '')) && !/\bemail\b|display_name/i.test(noComments(rankFn)));
ok('el ranking lee solo status, completed_at y user_id de las tareas (nunca título, notas ni descripción)', !/t\.(title|notes?|description|course|subject)/i.test(noComments(rankFn)));
ok('el apodo pasa por el mismo filtro de apodos que el resto del modo online', /nickname_is_clean\(/.test(rankFn));
ok('el círculo es tú más tus amigos aceptados (y solo eso)', /f\.status = 'accepted'/.test(rankFn) && /v_uid in \(f\.requester_id, f\.addressee_id\)/.test(rankFn));
ok('quien no aparece (aviso viejo o salió) recibe joined:false y filas vacías', /'joined', false[\s\S]*'rows', '\[\]'::jsonb/.test(rankFn));
ok('el rango personal sale de todas las tareas completadas, no solo del mes', /from public\.ranks r/.test(rankFn) && /rank_name|r\.name/.test(rankFn));

// ---- constantes iguales en SQL, servidor y cliente
const serverVer = num(/export const NOTICE_VERSION = (\d+)/, service);
const clientVer = num(/export const NOTICE_VERSION = (\d+)/, notice);
const sqlMinNotice = num(/v_min_notice constant integer := (\d+)/, rankFn);
ok(`versión del aviso: ${serverVer} igual en servidor y cliente, y el ranking sigue pidiendo desde la 3 (la primera que lo explica): ${sqlMinNotice}`, serverVer === clientVer && sqlMinNotice === 3 && serverVer >= sqlMinNotice, `${serverVer} ${clientVer} ${sqlMinNotice}`);
const sqlCap = num(/v_cap constant integer := (\d+)/, rankFn);
ok(`tope diario: ${sqlCap} tareas en el SQL y el mismo número en el texto del aviso`, sqlCap === 10 && new RegExp(`hasta ${sqlCap} tareas por día`).test(notice), String(sqlCap));
ok('zona horaria: America/Mexico_City en el SQL y «Ciudad de México» en el aviso y en la pantalla', /v_tz constant text := 'America\/Mexico_City'/.test(rankFn) && /Ciudad de México/.test(notice) && /Ciudad de México/.test(rankingView));
ok('el mes y el día usan la misma zona horaria (nada se calcula en UTC)', /date_trunc\('month', now\(\) at time zone v_tz\)/.test(rankFn) && /\(t\.completed_at at time zone v_tz\)::date/.test(rankFn) && !/at time zone 'UTC'/i.test(rankFn));
ok('el mes es [inicio, inicio + 1 mes): incluye el primer instante y excluye el siguiente', /t\.completed_at >= v_start and t\.completed_at < v_end/.test(rankFn));
ok('el tope se aplica por día y persona, antes de sumar', /least\(count\(\*\)::integer, v_cap\)/.test(rankFn) && /sum\(p\.n\)/.test(rankFn));
ok('los empates comparten puesto (rank, no row_number)', /\(rank\(\) over \(order by \w+\.score desc\)\)::integer as pos/.test(rankFn) && !/row_number\(\)/.test(rankFn));

// ---- servidor: motivos y rutas
const sqlReasons = [...new Set([...noComments(visFn + rankFn).matchAll(/'reason',\s*'([a-z_]+)'/g)].map((m) => m[1]))].sort();
const serverReasons = new Set([...service.matchAll(/^  ([a-z_]+): \[(\d+),/gm)].map((m) => m[1]));
ok(`el servidor traduce los motivos que devuelve el ranking (${sqlReasons.join(', ')})`, sqlReasons.every((r) => serverReasons.has(r)));
ok('el servidor llama a get_friends_ranking y set_ranking_visibility sin ids de persona (solo p_visible)', /rpcAction\(db, 'get_friends_ranking', \{\}\)/.test(service) && /rpcAction\(db, 'set_ranking_visibility', \{ p_visible: body\.visible \}\)/.test(service));
ok('las rutas del ranking: GET /ranking y PUT /ranking/visibility, detrás de requireAuth (se monta en /api/online)', /router\.get\('\/ranking'/.test(routes) && /router\.put\('\/ranking\/visibility'/.test(routes));
ok('el estado del modo online incluye show_in_rankings en SQL y servidor', /'show_in_rankings', coalesce\(s\.show_in_rankings, true\)/.test(stateFn) && /show_in_rankings: row\?\.show_in_rankings !== false/.test(service));

// ---- cliente
ok('el cliente tiene la ruta #/friends/ranking solo con cuenta', /!LOCAL_MODE && location\.hash === '#\/friends\/ranking'\) view = await buildFriends\('ranking'\)/.test(mainSrc));
ok('la pantalla del ranking pide el panel solo si hay aviso vigente (a ella se llega desde la tarjeta del inicio, ya sin pestañas)', /rankPanel = ready && tab === 'ranking'/.test(friendsView) && /const ready = state\.enabled && !needsNotice\(\)/.test(friendsView) && !/link\('ranking'/.test(friendsView));
ok('la pantalla del ranking usa h() y api.js: sin innerHTML ni fetch directo', !/innerHTML|insertAdjacentHTML|outerHTML|document\.write|fetch\(/.test(rankingView) && /from '\.\.\/api\.js'/.test(rankingView));
ok('la pantalla del ranking solo llama a GET /online/ranking y PUT /online/ranking/visibility', [...new Set([...rankingView.matchAll(/api\.(get|put|post|delete|patch)\(\s*'([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`))].sort().join() === 'get /online/ranking,put /online/ranking/visibility');
ok('el aviso tiene su sección del ranking y dice que se puede salir', /title: 'Ranking mensual entre amigos'/.test(notice) && /Puedes salir del ranking cuando quieras/.test(notice));
ok('el aviso ya no afirma que los amigos nunca ven cuántas tareas llevas', !/ni cuántas tareas llevas/.test(notice));
ok('los estilos del ranking existen (.ranking-item, .rank-pos, .rank-count)', ['.ranking-item', '.rank-pos', '.rank-count'].every((c) => css.includes(c)));
ok('sw.js no cambió: no lista archivos, así que el archivo nuevo no necesita registrarse', !/rankingView/.test(read('client/sw.js')) && !/\.js'/.test(read('client/sw.js').replace(/\/\/.*$/gm, '')));

// ---- migración 8 = bloque nuevo del schema
const sec8Trim = sec8.replace(/\s+$/, '');
ok('la migración trae completo el bloque de la fase 8 del schema', migration.includes(sec8Trim.slice(sec8Trim.indexOf('alter table public.online_settings'))));
ok('la migración dice que se corre ANTES de publicar el código y que se puede repetir', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration));
ok('la migración termina con una consulta de verificación', /select[\s\S]*show_in_rankings[\s\S]*;\s*$/i.test(migration.slice(migration.indexOf(sec8Trim.slice(-60)))));

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
