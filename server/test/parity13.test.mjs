// Fase 3 del rediseño: menú «Configuración» (amigos, reportar un error, accesibilidad). Comprueba, sobre el
// código fuente, las reglas que no se ven a simple vista.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const noComments = (t) => t.replace(/--.*$/gm, '');

const schema = read('db/schema.sql');
const HEADER = '-- Reportar un error (fase 3 del rediseño)';
const start = schema.lastIndexOf('-- ----', schema.indexOf(HEADER));
const end = schema.lastIndexOf('-- ----', schema.indexOf('-- Progreso de la clase (fase 11C)')); // la 11C va después
const block = schema.slice(start, end).trimEnd() + '\n';
const code = noComments(block);
const migration = read('server/test/fixtures/migracion-fase-3-reportar-error.sql');
const migCode = noComments(migration);
const service = read('server/src/services/errorReports.service.js');
const route = read('server/src/routes/errorReports.js');
const index = read('server/src/routes/index.js');
const online = read('server/src/services/online.service.js');
const nav = read('client/js/nav.js');
const tools = read('client/js/friendTools.js');
const report = read('client/js/errorReport.js');
const a11y = read('client/js/accessibility.js');
const friends = read('client/js/views/friendsView.js');
const groups = read('client/js/views/groupsView.js');
const main = read('client/js/main.js');
const css = read('client/css/styles.css');
const sw = read('client/sw.js');
const readme = read('README.md');

// ---- base de datos
ok('el bloque va al final del schema, después del de la fase 11B', start > schema.indexOf('-- Tareas de clase (fase 11B)') && block.includes('create or replace function public.submit_error_report'));
ok('error_reports: mensaje de 1 a 1000 caracteres y recortado, pantalla hasta 100, se borra con la cuenta', /message\s+text not null check \(char_length\(message\) between 1 and 1000 and message = btrim\(message\)\)/.test(code) && /screen\s+text check \(char_length\(screen\) <= 100\)/.test(code) && /user_id\s+uuid not null references public\.profiles \(id\) on delete cascade/.test(code));
ok('RLS activa, sin políticas y sin ningún permiso para anon ni authenticated en la tabla', /alter table public\.error_reports enable row level security;/.test(code) && !/create policy/i.test(code) && /revoke all on table public\.error_reports from anon, authenticated;/.test(code) && !/grant [a-z, ]+ on (table )?public\.error_reports/i.test(code));
ok('submit_error_report: SECURITY DEFINER, search_path vacío, REVOKE a public/anon/authenticated y GRANT solo a authenticated', /security definer\nset search_path = ''/.test(code) && /revoke all on function public\.submit_error_report\(text, text\) from public, anon, authenticated;/.test(code) && /grant execute on function public\.submit_error_report\(text, text\) to authenticated;/.test(code) && [...code.matchAll(/grant execute on function/g)].length === 1);
ok('tope de 5 reportes por cuenta cada 24 horas, con bloqueo por cuenta para que no se pase', /c_max_per_day constant integer := 5;/.test(code) && /interval '24 hours'/.test(code) && /pg_advisory_xact_lock\(hashtextextended\('error_reports:'/.test(code));
ok('la función toma la cuenta de auth.uid(), nunca de un argumento', /v_uid uuid := auth\.uid\(\);/.test(code) && !/p_user/.test(code));
ok('la migración trae el bloque entero, tal cual (comentarios incluidos)', migration.includes(block), 'diferencias');
ok('la migración dice que se corre ANTES de publicar, que se puede repetir y que no modifica ni borra filas', /ANTES de publicar/.test(migration) && /más de una vez/.test(migration) && /NO modifica ni borra ninguna fila/.test(migration));
const outsideFns = migCode.replace(/create or replace function[\s\S]*?\n\$\$;/g, '');
ok('fuera de la función, la migración solo crea tabla e índice nuevos, activa RLS y quita permisos (ningún INSERT, UPDATE, DELETE, TRUNCATE ni DROP)', !/\b(insert\s+into|update\s+public|delete\s+from|truncate|drop\s+(table|column|function|index|policy|constraint|trigger))\b/i.test(outsideFns) && [...migCode.matchAll(/create table (if not exists )?public\.\w+/g)].every((m) => m[1]) && [...migCode.matchAll(/create index (if not exists )?\w+/g)].every((m) => m[1]));
ok('la migración termina con una verificación de 6 filas', (migration.match(/\n\s*union all\s*\n/g) ?? []).length === 5 && /select [\s\S]*;\s*$/.test(migration));

// ---- servidor
ok('POST /api/error-reports está montado después de requireAuth y del límite por persona', /router\.use\(requireAuth\);[\s\S]*router\.use\(limitPerUser\);[\s\S]*router\.use\('\/error-reports', errorReportsRouter\);/.test(index));
ok('la ruta solo tiene POST / y responde 201', /router\.post\('\/'/.test(route) && /status\(201\)/.test(route) && !/router\.(get|put|patch|delete)\(/.test(route));
ok('el servicio llama a submit_error_report con la sesión de la persona (req.db) y no usa la clave secreta', /rpcAction\(db, 'submit_error_report'/.test(service) && !/service_role|sb_secret/.test(service + route));
ok('los dos mensajes nuevos están en español y el tope es 409 (un 429 se traduciría a «espera unos segundos»)', /bad_message: \[400, /.test(online) && /too_many_reports: \[409, 'Ya enviaste 5 reportes hoy/.test(online));

// ---- menú Configuración
ok('el botón del menú dice «Configuración» con ⚙ en todas las pantallas (ya no hay etiqueta ni icono por pantalla)', /'⚙'\),\s*'Configuración'/.test(nav) && !/label: buttonLabel|icon = /.test(nav) && !/'Menú'/.test(nav));
ok('«Amigos» ya no está en las pantallas del menú; quedan Hoy, Todas mis tareas, Mi semana (fase 13), Perfil y (sin cuenta) Datos del dispositivo', !/label: 'Amigos'/.test(nav) && /label: 'Hoy'/.test(nav) && /label: 'Todas mis tareas'/.test(nav) && /label: 'Mi semana'/.test(nav) && /label: 'Perfil'/.test(nav) && /label: 'Datos del dispositivo'/.test(nav));
ok('con cuenta: Reportar a un amigo, Bloquear a un amigo, Personas bloqueadas, Reportar un error, Apariencia y Accesibilidad, en ese orden', /reportFriend[\s\S]*blockFriend[\s\S]*openBlocked[\s\S]*openErrorReport[\s\S]*openAppearance[\s\S]*openAccessibility/.test(nav.slice(nav.indexOf('SETTINGS_ITEMS'))));
ok('sin cuenta solo quedan Apariencia y Accesibilidad (amigos y reportar un error necesitan servidor)', /\.\.\.\(LOCAL_MODE\s*\? \[\]\s*: \[[\s\S]*?\]\),\s*\{ label: 'Apariencia', onclick: openAppearance \},\s*\{ label: 'Accesibilidad'/.test(nav));
ok('los ajustes van arriba, una línea separadora y debajo las pantallas y «Salir»', /\.\.\.extras,\s*h\('hr', \{ class: 'nav-sep'/.test(nav) && /\.\.\.links,\s*exitButton/.test(nav));
ok('la pantalla Amigos ya no tiene el menú «Configuración de amigos» ni las funciones movidas', !/Configuración de amigos|async function (reportFriend|blockFriend)|function openBlocked/.test(friends) && /import \{ blockText, FRIENDS_CHANGED \} from '\.\.\/friendTools\.js'/.test(friends));
ok('los textos de bloquear mandan a «Configuración», «Personas bloqueadas»', /Configuración», «Personas bloqueadas»/.test(tools) && /Configuración», «Personas bloqueadas»/.test(groups) && !/Configuración de amigos/.test(tools + groups));
ok('la pantalla Amigos recarga sus listas con el evento friends-changed y lo deja de escuchar al salir', /addEventListener\(FRIENDS_CHANGED/.test(friends) && /removeEventListener\(FRIENDS_CHANGED/.test(friends) && /FRIENDS_CHANGED = 'friends-changed'/.test(tools));
ok('cada herramienta de amigos pide primero el estado y, con el modo apagado o el aviso viejo, solo explica cómo activarlo', /async function ready\(\)/.test(tools) && /canUseSocial\(state\)/.test(tools) && (tools.match(/if \(!\(await ready\(\)\)\) return;/g) ?? []).length === 3 && /Ir a Amigos/.test(tools));
ok('bloquear conserva la confirmación y el botón «Desbloquear» sigue ahí', /confirm\(blockText\(friend\.nickname\)\)/.test(tools) && /'Desbloquear'/.test(tools) && /api\.delete\(`\/online\/blocks\//.test(tools));

// ---- Reportar un error
ok('el formulario dice qué se guarda (mensaje, pantalla y cuenta) y avisa que no se escriban contraseñas ni datos privados', /Se guarda tu mensaje, la pantalla donde estás y tu cuenta, para poder revisarlo\. No escribas contraseñas ni datos privados\./.test(report));
ok('manda el texto y la pantalla de donde se abrió, con tope de 1000 y «Enviar» desactivado sin texto', /api\.post\('\/error-reports', \{ message: area\.value, screen \}\)/.test(report) && /const screen = location\.hash/.test(report) && /ERROR_REPORT_MAX = 1000/.test(report) && /!area\.value\.trim\(\)/.test(report));
ok('si falla, el error sale en la ventana y el texto escrito se queda', /error\.textContent = userMessage\(err\)/.test(report) && !/area\.value = ''/.test(report));
ok('no manda navegador ni tamaño de pantalla (solo texto, pantalla y cuenta)', !/userAgent|innerWidth|screen\.width/.test(report));

// ---- Accesibilidad
// Fase 13 agregó «Reducir movimiento» y «Letra y espacio para leer más fácil»
ok('opciones elegidas: tamaño de texto, alto contraste, tema claro/oscuro/automático y (fase 13) reducir movimiento y letra fácil', /TEXT_SIZES/.test(a11y) && /contrast/.test(a11y) && /\['auto'[\s\S]*\['light'[\s\S]*\['dark'/.test(a11y) && /reduceMotion/.test(a11y) && /easyRead/.test(a11y));
ok('se guarda en el dispositivo (localStorage, con try/catch) y no en la base de datos ni en la API', /localStorage\.getItem\(KEY\)/.test(a11y) && /localStorage\.setItem\(KEY/.test(a11y) && (a11y.match(/\btry\b/g) ?? []).length >= 2 && !/api\.(get|post|patch|put|delete)|fetch\(/.test(a11y));
ok('un valor guardado inválido se ignora y se usan los de siempre', /TEXT_SIZES\.some\(\(\[value\]\) => value === saved\.text\)/.test(a11y) && /THEMES\.some\(\(\[value\]\) => value === saved\.theme\)/.test(a11y) && /saved\.contrast === true/.test(a11y));
ok('cada cambio se aplica y se guarda al momento', /Object\.assign\(settings, patch\);\s*save\(settings\);\s*applyAccessibility\(settings\);/.test(a11y));
ok('main.js lo aplica al arrancar, antes de dibujar', /applyAccessibility\(\);/.test(main) && main.indexOf('applyAccessibility();') < main.indexOf("document.getElementById('app')"));
ok('el CSS lee data-text, data-contrast y data-theme, y el texto base va en rem (si no, el tamaño no escalaría)', /:root\[data-text='large'\]/.test(css) && /:root\[data-text='xlarge'\]/.test(css) && /:root\[data-contrast='high'\]/.test(css) && /:root\[data-theme='dark'\]/.test(css) && /:root\[data-theme='light'\]/.test(css) && /font: 1rem\/1\.5 system-ui/.test(css) && !/font-size:\s*\d+(\.\d+)?px/.test(css));
ok('el tema oscuro por defecto sigue al dispositivo y el forzado repite los mismos colores', (() => {
  const vars = (t) => [...t.matchAll(/--[a-z-]+: [^;]+;/g)].map((m) => m[0]).join('|');
  const auto = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \{([^}]*)\}/)?.[1];
  const forced = css.match(/:root\[data-theme='dark'\] \{([^}]*)\}/)?.[1];
  return auto && forced && vars(auto) === vars(forced);
})());
ok('alto contraste: los mismos colores en el tema oscuro automático y en el forzado', (() => {
  const vars = (t) => [...t.matchAll(/--[a-z-]+: [^;]+;/g)].map((m) => m[0]).join('|');
  const auto = css.match(/:root\[data-contrast='high'\]:not\(\[data-theme='light'\]\) \{([^}]*)\}/)?.[1];
  const forced = css.match(/:root\[data-contrast='high'\]\[data-theme='dark'\] \{([^}]*)\}/)?.[1];
  return auto && forced && vars(auto) === vars(forced);
})());

// ---- Estilos (fase 4A: «Apariencia»)
const STYLE_IDS = ['pop', 'neon', 'pastel'];
const COLOR_VARS = ['accent', 'accent-strong', 'accent-soft', 'on-accent', 'bg', 'surface', 'text', 'muted', 'border', 'danger', 'on-danger'];
const blockOf = (selector) => { const i = css.indexOf(`${selector} {`); return i < 0 ? null : css.slice(i + selector.length + 3, css.indexOf('}', i)); };
const varsOf = (b) => Object.fromEntries([...(b ?? '').matchAll(/--([a-z-]+): ([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const PAIRS = [['text', 'bg', 7], ['text', 'surface', 7], ['muted', 'bg', 4.5], ['muted', 'surface', 4.5], ['accent', 'bg', 4.5], ['accent', 'surface', 4.5], ['on-accent', 'accent', 4.5],
  ['accent-strong', 'accent-soft', 4.5], ['accent', 'accent-soft', 4.5], ['text', 'accent-soft', 4.5], ['muted', 'accent-soft', 4.5], ['danger', 'bg', 4.5], ['danger', 'surface', 4.5], ['on-danger', 'danger', 4.5]];
const styleBlocks = (id) => ({
  claro: blockOf(`:root[data-style='${id}']`),
  'oscuro (dispositivo)': blockOf(`:root:not([data-theme='light'])[data-style='${id}']`),
  'oscuro (forzado)': blockOf(`:root[data-theme='dark'][data-style='${id}']`),
});
ok('hay 4 estilos (Clásico, Pop, Neón y Pastel), Clásico por defecto, y uno guardado inválido se ignora', /\['classic', 'Clásico'/.test(a11y) && /\['pop', 'Pop'/.test(a11y) && /\['neon', 'Neón'/.test(a11y) && /\['pastel', 'Pastel'/.test(a11y) && /STYLES\.some\(\(\[value\]\) => value === saved\.style\) \? saved\.style : 'classic'/.test(a11y));
ok('el estilo se aplica con data-style en <html> y main.js lo aplica al arrancar (ya probado arriba)', /root\.dataset\.style = /.test(a11y));
ok('«Apariencia» se guarda con lo demás en organizador:a11y (en el dispositivo), sin API ni base de datos', /group\('Estilo', 'look-style'/.test(a11y) && !/api\.(get|post|patch|put|delete)|fetch\(/.test(a11y));
ok('Clásico no tiene bloque propio (es el :root de siempre) y la forma tiene valores por defecto en :root', !/:root\[data-style='classic'\]/.test(css) && /--border-w: 1px;/.test(css) && /--radius-btn: 10px;/.test(css) && /--press: 1px;/.test(css));
for (const id of STYLE_IDS) {
  const b = styleBlocks(id);
  ok(`${id}: tiene su versión clara y sus dos oscuras (dispositivo y forzada)`, Object.values(b).every(Boolean), JSON.stringify(Object.keys(b).filter((k) => !b[k])));
  const [auto, forced] = [varsOf(b['oscuro (dispositivo)']), varsOf(b['oscuro (forzado)'])];
  ok(`${id}: las dos versiones oscuras tienen exactamente los mismos valores`, JSON.stringify(auto) === JSON.stringify(forced) && Object.keys(auto).length >= COLOR_VARS.length);
  for (const [label, text] of Object.entries(b)) {
    const v = varsOf(text);
    ok(`${id} ${label}: define los 11 colores (si faltara uno, se colaría el del Clásico oscuro)`, COLOR_VARS.every((n) => /^#[0-9a-f]{6}$/i.test(v[n] ?? '')), COLOR_VARS.filter((n) => !/^#[0-9a-f]{6}$/i.test(v[n] ?? '')).join());
    const bad = PAIRS.filter(([a, c, min]) => /^#[0-9a-f]{6}$/i.test(v[a] ?? '') && /^#[0-9a-f]{6}$/i.test(v[c] ?? '') && ratio(v[a], v[c]) < min).map(([a, c]) => `${a}/${c} ${ratio(v[a], v[c]).toFixed(2)}`);
    ok(`${id} ${label}: contraste suficiente (texto 7:1, secundario y acentos 4.5:1)`, bad.length === 0, bad.join('; '));
  }
}
ok('los bloques de estilo van ANTES que los de alto contraste (a igual especificidad gana el último: el alto contraste manda)', css.lastIndexOf("[data-style='pastel'] {") < css.indexOf(":root[data-contrast='high'] {"));
ok('el alto contraste no toca la forma: no redefine bordes, esquinas ni sombras de los estilos', !/data-contrast='high'\][^{]*\{[^}]*--(border-w|radius|shadow|press)/.test(css));
ok('no usa light-dark() ni tipografías de Google (la CSP solo deja font-src y style-src propios; light-dark falla en teléfonos viejos)', !/light-dark\(/.test(css) && !/fonts\.googleapis|@import url\(http/.test(css));
ok('la muestra de color no usa estilos en línea (la CSP los bloquea): usa clases y variables CSS', !/setAttribute\('style'|cssText|(?<!dataset)\.style[.\s]*=|\bstyle: ['"`][^'"`]*:/.test(a11y) && /\.swatch-pop/.test(css) && /--s1/.test(css));
ok('el inicio entra con «pop-in» solo en sus piezas directas (view-home > *), y «reducir movimiento» lo apaga', /class: 'view view-home'/.test(read('client/js/views/homeView.js')) && /\.view-home > \*/.test(css) && /@keyframes pop-in/.test(css) && /prefers-reduced-motion: reduce\) \{[\s\S]*?animation: none !important/.test(css));
ok('botones y filas reaccionan al toque (:active) con transiciones cortas', /\.btn:active:not\(:disabled\)/.test(css) && /\.task:active/.test(css) && /\.check:active/.test(css));

// ---- Estilos, paso 2 (fase 4B): sombras, fundido, barra de experiencia, vibración, confeti y barra del navegador
const uiJs = read('client/js/ui.js');
const confetti = read('client/js/confetti.js');
const homeJs = read('client/js/views/homeView.js');
const indexHtml = read('client/index.html');
ok('Clásico no lleva sombra en ventanas y avisos (--shadow-dialog: none en :root) y cada estilo usa su sombra flotante', /--shadow-dialog: none;/.test(css) && STYLE_IDS.every((id) => /--shadow-dialog: var\(--shadow-float\);/.test(blockOf(`:root[data-style='${id}']`) ?? '')));
ok('las versiones oscuras no redefinen --shadow-dialog (siguen a --shadow-float, que sí cambia)', STYLE_IDS.every((id) => !/--shadow-dialog/.test(blockOf(`:root:not([data-theme='light'])[data-style='${id}']`) ?? '') && !/--shadow-dialog/.test(blockOf(`:root[data-theme='dark'][data-style='${id}']`) ?? '')));
ok('la ventana y el aviso (toast) leen --shadow-dialog; la tarjeta de enfoque y el panel de guía leen --border-w', /\.ranks-dialog \{[^}]*box-shadow: var\(--shadow-dialog\)/.test(css) && /\.toast \{[^}]*box-shadow: var\(--shadow-dialog\)/.test(css) && /\.focus-card \{[^}]*border: var\(--border-w\) solid var\(--accent\)/.test(css) && /\.guide-panel \{[^}]*border-left: var\(--border-w\)/.test(css));
ok('el fundido entre pantallas es solo de opacidad (sin transform, que descoloca lo fijo) y no toca el inicio', /@keyframes view-in \{\s*from \{\s*opacity: 0;\s*\}\s*\}/.test(css) && /\.view:not\(\.view-home\) \{\s*animation: view-in/.test(css));
ok('la vibración es de 30 ms, va en celebrateCompletion (único lugar donde se completa) y no falla donde no existe', /globalThis\.navigator\?\.vibrate\?\.\(30\)/.test(uiJs) && (read('client/js/views/taskView.js').match(/vibrate/g) ?? []).length === 0 && (homeJs.match(/vibrate/g) ?? []).length === 0);
ok('el confeti tiene 8 colores por cada estilo y Clásico conserva los suyos', STYLE_IDS.every((id) => new RegExp(`${id}: \\[(?:'#[0-9a-f]{6}',? ?){8}\\]`, 'i').test(confetti)) && /const COLORS = \['#7c3aed'/.test(confetti) && /STYLE_COLORS\[document\.documentElement\.dataset\.style\] \?\? COLORS/.test(confetti));
ok('la barra del navegador de cada estilo es su acento claro (si cambias un acento, cambia BAR_COLORS) y la de index.html es la del Clásico', (() => {
  const bar = a11y.match(/const BAR_COLORS = \{([^}]*)\}/)?.[1] ?? '';
  const accent = { classic: varsOf(blockOf(':root'))['accent'], ...Object.fromEntries(STYLE_IDS.map((id) => [id, varsOf(blockOf(`:root[data-style='${id}']`))['accent']])) };
  return Object.entries(accent).every(([id, c]) => new RegExp(`${id}: '${c}'`, 'i').test(bar)) && new RegExp(`name="theme-color" content="${accent.classic}"`, 'i').test(indexHtml) && /setAttribute\('content', BAR_COLORS\[settings\.style\]\)/.test(a11y);
})());
ok('la barra de experiencia arranca de lo ya mostrado (0 si subes de rango) y el número que sube respeta «reducir movimiento»', /fill\.style\.width = `\$\{progress\.progress_pct >= shownPct \? shownPct : 0\}%`/.test(homeJs) && /shownPct = progress\.progress_pct;/.test(homeJs) && /function countUp[\s\S]*?prefersReducedMotion\(\)/.test(homeJs) && /prefers-reduced-motion: reduce/.test(readFileSync(`${ROOT}/client/js/motion.js`, 'utf8')));
ok('el estilo en línea de la barra se pone por CSSOM (fill.style.width), no con atributos ni innerHTML', !/innerHTML|setAttribute\('style'/.test(homeJs));

// ---- reglas de siempre
ok('los módulos nuevos no usan innerHTML (el texto de otras personas va siempre por h())', !/innerHTML|insertAdjacentHTML/.test(tools + report + a11y + nav));
ok('sw.js no cambió: no lista archivos, así que los módulos nuevos no necesitan registrarse', !/friendTools|errorReport|accessibility/.test(sw));

// ---- documentación
ok('el README explica la migración, la ruta, el menú, el reporte y la accesibilidad', /migracion-fase-3-reportar-error\.sql/.test(readme) && /POST \/api\/error-reports/.test(readme) && /SETTINGS_ITEMS/.test(readme) && /Reportar un error \(fase 3\)/.test(readme) && /organizador:a11y/.test(readme) && /Table Editor → `error_reports`/.test(readme));
ok('el README dice cuántas pruebas hay (32 archivos) y ya no habla del botón «Menú» ni de «Configuración de amigos» como algo vigente', /Corre las 32 pruebas de Node/.test(readme) && !/botón «Menú»/.test(readme) && !/«Configuración de amigos»\*\*/.test(readme));
ok('hay 32 archivos de prueba en server/test', readdirSync(`${ROOT}/server/test`).filter((f) => f.endsWith('.test.mjs')).length === 32);

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
