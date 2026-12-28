// Fase 2 del rediseño del inicio: tarjetas «Grupos» y «Ranking» en el inicio, botón «Agregar amigos» y
// pantalla Amigos sin pestañas. Comprueba, sobre el código fuente, las reglas que no se ven a simple vista.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };

const social = read('client/js/views/homeSocial.js');
const home = read('client/js/views/homeView.js');
const friendsCard = read('client/js/views/homeFriends.js');
const friends = read('client/js/views/friendsView.js');
const main = read('client/js/main.js');
const profile = read('client/js/views/profileView.js');
const sw = read('client/sw.js');

ok('las tarjetas Grupos y Ranking solo se crean con cuenta (no en modo sin cuenta)', /groupsCard = LOCAL_MODE \? null : buildGroupsCard\(\)/.test(home) && /rankingCard = LOCAL_MODE \? null : buildRankingCard\(\)/.test(home));
ok('van debajo de la de amigos y antes del formulario', /friendsCard\?\.el,\n\s+groupsCard\?\.el,\n\s+rankingCard\?\.el,\n\s+form,/.test(home));
ok('se arrancan con el estado que ya trajo la tarjeta de amigos (sin pedir /online otra vez)', /onState: \(state\) => \{\s+groupsCard\.start\(state\);\s+rankingCard\.start\(state\);/.test(home) && !/api\.get\('\/online'/.test(social));
ok('la tarjeta de amigos avisa el estado, y con null solo si no pudo saberlo', /onState\?\.\(state\)/.test(friendsCard) && /if \(!known\) onState\?\.\(null\)/.test(friendsCard));
ok('el ranking del inicio se actualiza al completar y al reabrir una tarea (2 lugares)', (home.match(/rankingCard\?\.refresh\(\)/g) ?? []).length === 2);
ok('las tarjetas salen solo con el modo online encendido y el aviso vigente (misma regla que friendsView)', /state\?\.enabled === true && \(state\.notice_version \?\? 0\) >= NOTICE_VERSION/.test(social) && /state\.enabled && \(state\.notice_version \?\? 0\) < NOTICE_VERSION/.test(friends));
ok('las tarjetas solo llaman GET /groups y GET /online/ranking', [...new Set([...social.matchAll(/api\.(get|put|post|delete|patch)\(\s*'([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`))].sort().join() === 'get /groups,get /online/ranking');
ok('las tarjetas usan h(): sin innerHTML ni fetch directo', !/innerHTML|insertAdjacentHTML|outerHTML|document\.write|fetch\(/.test(social));
ok('las tarjetas no pasan false/null a replaceChildren (se filtra)', /\.\.\.content\.filter\(Boolean\)/.test(social));
ok('«Ver grupos» y «Ver ranking» abren las pantallas que ya existían', /href: '#\/friends\/groups'/.test(social) && /href: '#\/friends\/ranking'/.test(social) && /location\.hash === '#\/friends\/groups'/.test(main) && /location\.hash === '#\/friends\/ranking'/.test(main));
ok('el botón de la tarjeta de amigos dice «Agregar amigos» y abre #/friends', /href: '#\/friends' \}, 'Agregar amigos'/.test(friendsCard));
ok('la pantalla Amigos ya no tiene pestañas', !/tabsEl|renderTabs|segmented tabs|class: 'segment'/.test(friends));
ok('«Invitar amigos» y «Crear grupo» van debajo del título, no en la barra superior', /actionEl/.test(friends) && /'Invitar amigos'/.test(friends) && /'Crear grupo'/.test(friends) && !/top\.replaceChildren\([^)]*Invitar amigos/.test(friends));
// Fase 13: «←» lleva a Hoy o a Todas mis tareas según de dónde vino (backLink de nav.js)
ok('la barra superior de las tres pantallas lleva la flecha de regreso (backLink)', /const back = backLink\(\);[\s\S]*top\.replaceChildren\(back, nav\.el\)/.test(friends));
ok('la pantalla Amigos ya no tiene su propio menú «Configuración de amigos» (fase 3: va en el menú Configuración)', !/Configuración de amigos/.test(friends) && /nav = createNavMenu\(\);/.test(friends));
ok('Perfil ya no manda a la «pestaña Grupos»', !/pestaña/.test(profile) && /Ver grupos/.test(profile));
ok('sw.js no cambió: no lista archivos, así que homeSocial.js no necesita registrarse', !/homeSocial/.test(sw));

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
