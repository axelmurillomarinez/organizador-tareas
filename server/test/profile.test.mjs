import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const { getProfile, updateProfile, cleanNickname, AVATAR_KEYS, DEFAULT_AVATAR } = await import(url(`${ROOT}/server/src/services/profile.service.js`));
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function status(fn) { try { await fn(); return { status: 200 }; } catch (e) { return { status: e.status, message: e.message }; } }

// --- base de datos simulada: public_profiles con una fila opcional, registra las llamadas
function mockDb({ row = null, updateError = null, insertError = null, selectError = null, insertThenRow = null } = {}) {
  const calls = [];
  const state = { row };
  const db = {
    calls,
    from(table) {
      calls.push(['from', table]);
      return {
        select(cols) {
          calls.push(['select', cols]);
          const c = { eq(k, v) { calls.push(['eq', k, v]); return c; }, maybeSingle: async () => (selectError ? { data: null, error: selectError } : { data: state.row, error: null }) };
          return c;
        },
        update(input) {
          calls.push(['update', input]);
          const c = {
            eq(k, v) { calls.push(['eq', k, v]); return c; },
            select(cols) { calls.push(['select', cols]); return c; },
            maybeSingle: async () => {
              if (updateError) return { data: null, error: updateError };
              if (!state.row) return { data: null, error: null };
              state.row = { ...state.row, ...input };
              return { data: { nickname: state.row.nickname ?? null, avatar: state.row.avatar ?? null }, error: null };
            },
          };
          return c;
        },
        insert(input) {
          calls.push(['insert', input]);
          const c = {
            select(cols) { calls.push(['select', cols]); return c; },
            single: async () => {
              if (insertError) { if (insertThenRow) state.row = insertThenRow; return { data: null, error: insertError }; }
              state.row = { nickname: null, avatar: null, ...input };
              return { data: { nickname: state.row.nickname, avatar: state.row.avatar }, error: null };
            },
          };
          return c;
        },
      };
    },
  };
  return db;
}
const U = 'user-1';

// --- GET
{
  const r = await getProfile(mockDb(), U);
  ok('GET sin fila: apodo null y avatar por defecto', r.nickname === null && r.avatar === DEFAULT_AVATAR, JSON.stringify(r));
  const r2 = await getProfile(mockDb({ row: { nickname: 'Ana', avatar: 'panda' } }), U);
  ok('GET con fila: devuelve lo guardado', r2.nickname === 'Ana' && r2.avatar === 'panda');
  const r3 = await getProfile(mockDb({ row: { nickname: null, avatar: null } }), U);
  ok('GET con fila vacía: valores por defecto', r3.nickname === null && r3.avatar === DEFAULT_AVATAR);
  const db = mockDb();
  await getProfile(db, U);
  ok('GET lee solo nickname, avatar y photo_id de public_profiles del usuario', JSON.stringify(db.calls) === JSON.stringify([['from', 'public_profiles'], ['select', 'nickname, avatar, photo_id'], ['eq', 'user_id', U]]), JSON.stringify(db.calls));
  const e = await status(() => getProfile(mockDb({ selectError: { code: '42501', message: 'x' } }), U));
  ok('GET con error de permisos → 403', e.status === 403, JSON.stringify(e));
  const e2 = await status(() => getProfile(mockDb({ selectError: { code: 'XX000', message: 'boom' } }), U));
  ok('GET con error raro → 500', e2.status === 500, JSON.stringify(e2));
}

// --- PATCH: validación
const bad = async (label, body, part) => {
  const db = mockDb();
  const r = await status(() => updateProfile(db, U, body));
  ok(label, r.status === 400 && (!part || r.message.includes(part)) && db.calls.length === 0, JSON.stringify(r) + ' llamadas:' + db.calls.length);
};
await bad('cuerpo vacío → 400', {}, 'ningún campo');
await bad('campos desconocidos → 400', { display_name: 'x', email: 'a@b.c' }, 'ningún campo');
await bad('apodo número → 400', { nickname: 5 }, 'texto');
await bad('apodo objeto → 400', { nickname: { a: 1 } }, 'texto');
await bad('apodo array → 400', { nickname: ['Ana'] }, 'texto');
await bad('apodo undefined explícito → 400', { nickname: undefined }, 'texto');
await bad('apodo 1 letra', { nickname: 'a' }, 'al menos 2');
await bad('apodo 21 letras', { nickname: 'x'.repeat(21) }, 'hasta 20');
await bad('apodo con correo', { nickname: 'a@b.com' }, 'letras, números');
await bad('apodo con enlace', { nickname: 'sitio.com' }, 'enlace');
await bad('apodo www.x.es', { nickname: 'www.x.es' }, 'enlace');
await bad('apodo con emoji', { nickname: 'Ana😀' }, 'letras, números');
await bad('apodo solo signos', { nickname: '___' }, 'una letra o un número');
await bad('apodo con ancho cero', { nickname: 'Ana​X' }, 'letras, números');
await bad('apodo con bidi', { nickname: 'Ana‮XY' }, 'letras, números');
await bad('apodo con tabulador interno', { nickname: 'Ana\tLuis' }, 'letras, números');
await bad('apodo con salto de línea interno', { nickname: 'Ana\nLuis' }, 'letras, números');
await bad('apodo con espacio duro', { nickname: 'Ana Luis' }, 'letras, números');
await bad('apodo cirílico', { nickname: 'Иван' }, 'letras, números');
await bad('apodo con <', { nickname: '<b>' }, 'letras, números');
await bad('apodo con comilla', { nickname: "O'Neil" }, 'letras, números');
await bad('avatar desconocido', { avatar: 'dragon' }, 'no existe');
await bad('avatar con emoji en vez de clave', { avatar: '🦊' }, 'no existe');
await bad('avatar null', { avatar: null }, 'no existe');
await bad('avatar número', { avatar: 3 }, 'no existe');
await bad('avatar mayúsculas', { avatar: 'Zorro' }, 'no existe');
await bad('avatar válido + apodo inválido: no guarda nada', { avatar: 'panda', nickname: 'a' }, 'al menos 2');

// --- limpieza del apodo
ok('trim', cleanNickname('  Ana  ') === 'Ana');
ok('espacios dobles → uno', cleanNickname('Ana    María') === 'Ana María');
ok('NFC: tilde en dos partes', cleanNickname('Aná') === 'Aná'.normalize('NFC') && cleanNickname('José') === 'José');
ok('vacío → null', cleanNickname('') === null && cleanNickname('   ') === null && cleanNickname('\t\n ') === null);
ok('null → null', cleanNickname(null) === null);
for (const n of ['Ana', 'Ana María', 'José_21', 'Ñandú', 'A.M', 'Ana-Li', 'Zoë', 'ab', 'x'.repeat(20), 'Łukasz', 'a1', '9 9', 'Dr.W', 'Ana_', '_a_']) {
  ok(`apodo válido ${JSON.stringify(n)}`, cleanNickname(n) === n);
}
ok('20 con acentos cuenta caracteres, no bytes', cleanNickname('ñ'.repeat(20)) === 'ñ'.repeat(20));
ok('21 con acentos se rechaza', (await status(() => cleanNickname('ñ'.repeat(21)))).status === 400);

// --- PATCH: guardado
{
  // primera vez: no hay fila → update no encuentra → insert
  const db = mockDb();
  const r = await updateProfile(db, U, { nickname: '  Ana  ', avatar: 'panda' });
  ok('primera vez crea la fila', r.nickname === 'Ana' && r.avatar === 'panda', JSON.stringify(r));
  const kinds = db.calls.filter((c) => ['update', 'insert'].includes(c[0]));
  ok('primero intenta update y luego insert', kinds.map((c) => c[0]).join() === 'update,insert', JSON.stringify(kinds));
  ok('insert lleva user_id del token y solo nickname+avatar', JSON.stringify(kinds[1][1]) === JSON.stringify({ user_id: U, nickname: 'Ana', avatar: 'panda' }), JSON.stringify(kinds[1]));
  ok('update filtra por user_id', db.calls.some((c) => c[0] === 'eq' && c[1] === 'user_id' && c[2] === U));
}
{
  // ya existe → solo update, sin tocar user_id
  const db = mockDb({ row: { nickname: 'Ana', avatar: 'panda' } });
  const r = await updateProfile(db, U, { avatar: 'zorro' });
  ok('con fila: solo update y respeta el apodo', r.nickname === 'Ana' && r.avatar === 'zorro', JSON.stringify(r));
  ok('no hay insert', !db.calls.some((c) => c[0] === 'insert'));
  const upd = db.calls.find((c) => c[0] === 'update');
  ok('update parcial: solo manda lo recibido (sin user_id)', JSON.stringify(upd[1]) === JSON.stringify({ avatar: 'zorro' }), JSON.stringify(upd));
}
{
  const db = mockDb({ row: { nickname: 'Ana', avatar: 'panda' } });
  const r = await updateProfile(db, U, { nickname: '' });
  ok('apodo vacío borra el apodo (null) y mantiene avatar', r.nickname === null && r.avatar === 'panda', JSON.stringify(r));
  ok('manda null a la base', JSON.stringify(db.calls.find((c) => c[0] === 'update')[1]) === JSON.stringify({ nickname: null }));
  const r2 = await updateProfile(mockDb({ row: { nickname: 'Ana', avatar: 'panda' } }), U, { nickname: null });
  ok('apodo null también lo borra', r2.nickname === null);
}
{
  // primera vez solo con apodo → avatar queda por defecto
  const db = mockDb();
  const r = await updateProfile(db, U, { nickname: 'Ana' });
  ok('primera vez solo apodo: avatar por defecto', r.nickname === 'Ana' && r.avatar === DEFAULT_AVATAR, JSON.stringify(r));
  ok('el insert no manda avatar', JSON.stringify(db.calls.find((c) => c[0] === 'insert')[1]) === JSON.stringify({ user_id: U, nickname: 'Ana' }));
}
{
  // el cuerpo no puede colar user_id / created_at / otros campos
  const db = mockDb();
  await updateProfile(db, U, { nickname: 'Ana', user_id: 'otro', created_at: 'x', display_name: 'zz', email: 'a@b.c' });
  const ins = db.calls.find((c) => c[0] === 'insert')[1];
  ok('ignora campos que no son apodo/avatar (no cuela user_id ajeno)', JSON.stringify(ins) === JSON.stringify({ user_id: U, nickname: 'Ana' }), JSON.stringify(ins));
}
{
  // carrera: el insert choca (23505) porque otra petición creó la fila → reintenta update
  const db = mockDb({ insertError: { code: '23505', message: 'dup' }, insertThenRow: { nickname: null, avatar: 'perro' } });
  const r = await updateProfile(db, U, { nickname: 'Ana' });
  ok('carrera de primer guardado: reintenta con update y funciona', r.nickname === 'Ana' && r.avatar === 'perro', JSON.stringify(r));
  ok('hizo update, insert, update', db.calls.filter((c) => ['update', 'insert'].includes(c[0])).map((c) => c[0]).join() === 'update,insert,update');
}
{
  const e = await status(() => updateProfile(mockDb({ updateError: { code: '42501', message: 'x' } }), U, { nickname: 'Ana' }));
  ok('permiso denegado en update → 403', e.status === 403, JSON.stringify(e));
  const e2 = await status(() => updateProfile(mockDb({ insertError: { code: '42501', message: 'x' } }), U, { nickname: 'Ana' }));
  ok('permiso denegado en insert → 403', e2.status === 403, JSON.stringify(e2));
  const e3 = await status(() => updateProfile(mockDb({ updateError: { code: '23514', message: 'x' } }), U, { nickname: 'Ana' }));
  ok('restricción de la base (CHECK) → 400', e3.status === 400, JSON.stringify(e3));
  const e4 = await status(() => updateProfile(mockDb({ insertError: { code: '23503', message: 'x' } }), U, { nickname: 'Ana' }));
  ok('sin fila en profiles (FK) → 400', e4.status === 400, JSON.stringify(e4));
}

// --- filtro de apodos ofensivos
{
  for (const bad of ['puto', 'Puta', 'PENDEJO', 'p.u.t.o', 'Cabrón', 'sh1t', 'mi mierda', 'xX_pendejo_Xx']) {
    const r = await status(() => updateProfile(mockDb(), U, { nickname: bad }));
    ok(`apodo ofensivo ${JSON.stringify(bad)} → 400 «no está permitido»`, r.status === 400 && /no está permitido/.test(r.message), JSON.stringify(r));
  }
  for (const good of ['Ana', 'Vergara', 'Computadora', 'Cabrera', 'Culebra', 'Ñandú', 'Dr. Who', 'Chingón']) {
    ok(`apodo normal ${JSON.stringify(good)} pasa el filtro`, cleanNickname(good) === good);
  }
  const db = mockDb();
  await status(() => updateProfile(db, U, { nickname: 'puto' }));
  ok('un apodo ofensivo ni siquiera llega a la base', db.calls.length === 0, JSON.stringify(db.calls));
  const old = await status(() => updateProfile(mockDb({ updateError: { code: '23514', message: 'new row for relation "public_profiles" violates check constraint "public_profiles_nickname_clean_check"' } }), U, { avatar: 'gato' }));
  ok('apodo antiguo que no pasa el filtro (la base rechaza el cambio) → 400 con explicación', old.status === 400 && /apodo actual no está permitido/.test(old.message), JSON.stringify(old));
  const other = await status(() => updateProfile(mockDb({ updateError: { code: '23514', message: 'violates check constraint "public_profiles_avatar_check"' } }), U, { avatar: 'gato' }));
  ok('otra restricción CHECK sigue con el mensaje genérico', other.status === 400 && other.message === 'Datos inválidos', JSON.stringify(other));
  const old2 = await status(() => updateProfile(mockDb({ insertError: { code: '23514', message: 'violates check constraint "public_profiles_nickname_clean_check"' } }), U, { avatar: 'gato' }));
  ok('lo mismo al crear la fila', old2.status === 400 && /apodo actual no está permitido/.test(old2.message), JSON.stringify(old2));
}

// --- lista de avatares: servidor = cliente (se activa cuando exista client/js/avatars.js)
ok('12 avatares, claves únicas y con formato válido', AVATAR_KEYS.length === 12 && new Set(AVATAR_KEYS).size === 12 && AVATAR_KEYS.every((k) => /^[a-z0-9_]{1,24}$/.test(k)));
ok('el avatar por defecto está en la lista', AVATAR_KEYS.includes(DEFAULT_AVATAR));
try {
  const src = readFileSync(`${ROOT}/client/js/avatars.js`, 'utf8');
  const { AVATARS, DEFAULT_AVATAR: CDEF } = await import(url(`${ROOT}/client/js/avatars.js`));
  ok('cliente y servidor tienen las mismas claves en el mismo orden', JSON.stringify(AVATARS.map((a) => a.key)) === JSON.stringify(AVATAR_KEYS), JSON.stringify(AVATARS.map((a) => a.key)));
  ok('cliente y servidor tienen el mismo avatar por defecto', CDEF === DEFAULT_AVATAR);
  ok('cada avatar tiene emoji y nombre', AVATARS.every((a) => a.emoji && a.label && a.label.length <= 20), '');
  void src;
} catch (e) { console.log('(pendiente) avatars.js del cliente aún no existe:', e.code ?? e.message); }

console.log(`\n${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
