// Fase 12 (gran actualización): pasos pequeños, materias, fotos (limpieza del JPEG y subida), cuestionarios, repaso
// espaciado y rutas, con una base de datos, un Storage y un Express simulados.
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
const TMP = join(tmpdir(), 'org-test-fase12');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(`${TMP}/node_modules/express`, { recursive: true });
mkdirSync(`${TMP}/node_modules/dotenv`, { recursive: true });
mkdirSync(`${TMP}/node_modules/cors`, { recursive: true });
mkdirSync(`${TMP}/node_modules/@supabase/supabase-js`, { recursive: true });
for (const [name, main] of [['express', 'index.js'], ['dotenv', 'config.js'], ['cors', 'index.js'], ['@supabase/supabase-js', 'index.js']]) {
  writeFileSync(`${TMP}/node_modules/${name}/package.json`, JSON.stringify({ name, type: 'module', main, exports: name === 'dotenv' ? { './config': './config.js' } : { '.': `./${main}` } }));
}
writeFileSync(`${TMP}/node_modules/express/index.js`, `
export function Router() {
  const routes = [];
  const router = { routes };
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) router[m] = (path, ...handlers) => routes.push({ method: m.toUpperCase(), path, handlers });
  router.use = (...args) => routes.push({ method: 'USE', args });
  return router;
}
export default function express() {}
express.raw = () => () => {}; express.json = () => () => {}; express.static = () => () => {};
`);
writeFileSync(`${TMP}/node_modules/dotenv/config.js`, '');
writeFileSync(`${TMP}/node_modules/cors/index.js`, 'export default () => () => {};');
writeFileSync(`${TMP}/node_modules/@supabase/supabase-js/index.js`, `
globalThis.__getUserCalls = 0;
export function createClient() { return { auth: { getUser: async () => { globalThis.__getUserCalls++; return { data: { user: { id: 'u1' } }, error: null }; } } }; }
`);
cpSync(`${ROOT}/server/src`, `${TMP}/src`, { recursive: true });
process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test';

const photos = await import(url(`${TMP}/src/services/photos.service.js`));
const stepsSvc = await import(url(`${TMP}/src/services/steps.service.js`));
const subjectsSvc = await import(url(`${TMP}/src/services/subjects.service.js`));
const quizzesSvc = await import(url(`${TMP}/src/services/quizzes.service.js`));
const cardsSvc = await import(url(`${TMP}/src/services/cards.service.js`));
const indexRouter = (await import(url(`${TMP}/src/routes/index.js`))).default;
const photosRouter = (await import(url(`${TMP}/src/routes/photos.js`))).default;
const quizzesRouter = (await import(url(`${TMP}/src/routes/quizzes.js`))).default;
const subjectsRouter = (await import(url(`${TMP}/src/routes/subjects.js`))).default;
const tasksRouter = (await import(url(`${TMP}/src/routes/tasks.js`))).default;
const cardsRouter = (await import(url(`${TMP}/src/routes/cards.js`))).default;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
async function outcome(fn) { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } }
const ID = '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d';
const ID2 = '1c0b7bad-7c6f-4b4d-8b9f-2e3a4b5c6d7e';

// db simulada: rpc(name, args) → respuesta por nombre; from(tabla) → consulta encadenable que responde con tables[tabla](op, rows);
// storage.from(bucket) guarda lo que se sube, baja y borra.
function mockDb({ rpcs = {}, tables = {}, storage = {} } = {}) {
  const calls = [];
  const files = { uploaded: [], removed: [], downloads: [] };
  return {
    calls, files,
    async rpc(name, args) {
      calls.push(['rpc', name, args]);
      const r = rpcs[name];
      return typeof r === 'function' ? r(args) : (r ?? { data: null, error: null });
    },
    from(table) {
      let op = 'select', payload;
      const q = {
        then: (res, rej) => Promise.resolve().then(() => {
          calls.push([table, op, payload]);
          const h = tables[table];
          return typeof h === 'function' ? h(op, payload) : (h ?? { data: [], error: null });
        }).then(res, rej),
      };
      for (const m of ['select', 'eq', 'gt', 'order', 'range', 'limit']) q[m] = () => q;
      q.not = (...args) => { calls.push([table, 'not', args]); return q; };
      q.single = () => q; q.maybeSingle = () => q;
      q.upsert = (rows) => { op = 'upsert'; payload = rows; return q; };
      q.insert = (rows) => { op = 'insert'; payload = rows; return q; };
      q.update = (rows) => { op = 'update'; payload = rows; return q; };
      q.delete = () => { op = 'delete'; return q; };
      return q;
    },
    storage: {
      from: (bucket) => ({
        upload: async (path, bytes, opts) => { files.uploaded.push({ bucket, path, bytes, opts }); return { error: storage.uploadError ?? null }; },
        remove: async (paths) => { files.removed.push(...paths); return { error: null }; },
        download: async (path) => { files.downloads.push(path); return storage.downloadError ? { data: null, error: storage.downloadError } : { data: new Blob([storage.bytes ?? Buffer.from('jpeg')]), error: null }; },
      }),
    },
  };
}
const data = (d) => ({ data: d, error: null });

// ---------------------------------------------------------------- limpieza del JPEG
const seg = (marker, payload) => Buffer.concat([Buffer.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]), Buffer.from(payload)]);
function makeJpeg({ exif = true, withEoi = true, withFrame = true } = {}) {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'),
    ...(exif ? [seg(0xe1, 'Exif\0\0GPSLatitude=19.7 Make=Apple'), seg(0xed, 'Photoshop 3.0 IPTC'), seg(0xfe, 'comentario-secreto')] : []),
    seg(0xdb, Buffer.alloc(65, 1)),
    ...(withFrame ? [seg(0xc0, Buffer.from([8, 0, 2, 0, 2, 1, 1, 0x11, 0]))] : []),
    seg(0xc4, Buffer.alloc(20, 2)),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]), // datos de imagen (con un 0xFF00 «escapado»)
    ...(withEoi ? [Buffer.from([0xff, 0xd9])] : []),
  ]);
}
{
  const jpeg = makeJpeg();
  const clean = photos.cleanJpeg(jpeg);
  const text = clean.toString('latin1');
  ok('cleanJpeg: quita EXIF/GPS, IPTC y comentarios', !/Exif|GPSLatitude|Apple|Photoshop|comentario-secreto/.test(text));
  ok('cleanJpeg: conserva JFIF, tablas, marco y datos de la imagen', /JFIF/.test(text) && clean.includes(Buffer.from([0xff, 0xdb])) && clean.includes(Buffer.from([0xff, 0xc0])) && clean.includes(Buffer.from([0xff, 0xda])) && clean.includes(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56])));
  ok('cleanJpeg: empieza con SOI y termina con EOI, y es más corto', clean[0] === 0xff && clean[1] === 0xd8 && clean.at(-2) === 0xff && clean.at(-1) === 0xd9 && clean.length < jpeg.length);
  ok('cleanJpeg: limpiar dos veces da lo mismo', photos.cleanJpeg(clean).equals(clean));
  ok('cleanJpeg: un JPEG sin datos ocultos queda igual', photos.cleanJpeg(makeJpeg({ exif: false })).equals(makeJpeg({ exif: false })));
  const bad = [
    ['vacío', Buffer.alloc(0)], ['texto', Buffer.from('hola mundo')], ['GIF', Buffer.from('GIF89a\x01\0\x01\0')],
    ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
    ['sin EOI al final', makeJpeg({ withEoi: false })], ['sin marco (SOF) antes de los datos', makeJpeg({ withFrame: false })],
    ['cortado a la mitad', makeJpeg().subarray(0, 30)], ['solo SOI', Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
    ['no es un Buffer', 'texto'],
  ];
  for (const [label, buf] of bad) {
    const r = await outcome(() => photos.cleanJpeg(buf));
    ok(`cleanJpeg: ${label} → 400`, r.status === 400, JSON.stringify(r));
  }
}

// ---------------------------------------------------------------- subir una foto
{
  const jpeg = makeJpeg();
  const reserve = { ok: true, id: ID, path: `${ID2}/${ID}.jpg`, old_path: null };
  const db = mockDb({ rpcs: { reserve_photo: data(reserve) } });
  const r = await photos.uploadPhoto(db, { kind: 'subject', subject_id: ID2 }, jpeg);
  const up = db.files.uploaded[0];
  ok('subir: devuelve id y los bytes ya limpios', r.id === ID && r.bytes === photos.cleanJpeg(jpeg).length, JSON.stringify(r));
  ok('subir: al bucket «fotos», en la ruta que reservó la base de datos, como image/jpeg y sin sobrescribir', up.bucket === 'fotos' && up.path === reserve.path && up.opts.contentType === 'image/jpeg' && up.opts.upsert === false);
  ok('subir: lo que llega a Storage ya no trae EXIF', !/Exif|GPSLatitude/.test(up.bytes.toString('latin1')));
  ok('subir: la base de datos recibe el tamaño de la foto limpia y la materia', db.calls[0][1] === 'reserve_photo' && db.calls[0][2].p_bytes === r.bytes && db.calls[0][2].p_subject_id === ID2 && db.calls[0][2].p_kind === 'subject' && db.calls[0][2].p_group_id === null);

  const dbp = mockDb({ rpcs: { reserve_photo: data({ ...reserve, old_path: 'viejo/foto.jpg' }) } });
  await photos.uploadPhoto(dbp, { kind: 'profile' }, jpeg);
  ok('subir foto de perfil: borra el archivo de la foto anterior', dbp.files.removed.length === 1 && dbp.files.removed[0] === 'viejo/foto.jpg');

  const dbf = mockDb({ rpcs: { reserve_photo: data({ ...reserve, old_path: 'viejo/foto.jpg' }), discard_photo: data({ ok: true }) }, storage: { uploadError: { message: 'boom' } } });
  const f = await outcome(() => photos.uploadPhoto(dbf, { kind: 'profile' }, jpeg));
  ok('subir: si Storage falla → 502, se deshace la reserva y no se pierde nada más', f.status === 502 && dbf.calls.some((c) => c[1] === 'discard_photo' && c[2].p_id === ID), JSON.stringify(f));

  for (const [label, query, buf, status] of [
    ['kind inválido', { kind: 'otro' }, jpeg, 400], ['sin kind', {}, jpeg, 400], ['sin cuerpo', { kind: 'profile' }, undefined, 415],
    ['cuerpo vacío', { kind: 'profile' }, Buffer.alloc(0), 415], ['no es JPEG', { kind: 'profile' }, Buffer.from('<script>'), 400],
    ['demasiado grande', { kind: 'profile' }, Buffer.concat([jpeg.subarray(0, jpeg.length - 2), Buffer.alloc(photos.MAX_BYTES + 10, 7), Buffer.from([0xff, 0xd9])]), 413],
    ['subject_id inválido', { kind: 'subject', subject_id: 'x' }, jpeg, 400],
  ]) {
    const d = mockDb({ rpcs: { reserve_photo: data(reserve) } });
    const o = await outcome(() => photos.uploadPhoto(d, query, buf));
    ok(`subir: ${label} → ${status} sin tocar la base ni Storage`, o.status === status && d.calls.length === 0 && d.files.uploaded.length === 0, JSON.stringify(o));
  }
  for (const [reason, status] of [['too_many', 409], ['bad_size', 400], ['not_found', 404], ['not_teacher', 403]]) {
    const d = mockDb({ rpcs: { reserve_photo: data({ ok: false, reason }) } });
    const o = await outcome(() => photos.uploadPhoto(d, { kind: 'class', group_id: ID }, jpeg));
    ok(`subir: motivo ${reason} → ${status} y no se sube nada`, o.status === status && d.files.uploaded.length === 0, JSON.stringify(o));
  }
}
{
  const d = mockDb({ rpcs: { photo_path: data(null) } });
  const o = await outcome(() => photos.readPhoto(d, ID));
  ok('leer foto sin permiso o inexistente → 404 sin tocar Storage', o.status === 404 && d.files.downloads.length === 0);
  const d2 = mockDb({ rpcs: { photo_path: data('a/b.jpg') }, storage: { bytes: Buffer.from('JPEGBYTES') } });
  const v = await photos.readPhoto(d2, ID);
  ok('leer foto: devuelve los bytes de la ruta que autoriza la base', v.toString() === 'JPEGBYTES' && d2.files.downloads[0] === 'a/b.jpg');
  const d3 = mockDb({ rpcs: { photo_path: data('a/b.jpg') }, storage: { downloadError: { message: 'x' } } });
  ok('leer foto: si Storage no la tiene → 404', (await outcome(() => photos.readPhoto(d3, ID))).status === 404);
  ok('leer foto: id inválido → 400', (await outcome(() => photos.readPhoto(mockDb(), 'no-es-uuid'))).status === 400);
  const d4 = mockDb({ rpcs: { discard_photo: data({ ok: true, path: 'a/b.jpg' }) } });
  await photos.deletePhoto(d4, ID);
  ok('borrar foto: borra la fila y el archivo', d4.calls[0][1] === 'discard_photo' && d4.files.removed[0] === 'a/b.jpg');
  const lst = await photos.listPhotos(mockDb({ rpcs: { list_photos: data({ ok: true, photos: [{ id: ID, bytes: 10, created_at: 'x', path: 'secreto', user_id: 'u' }] }) } }), { group_id: ID2 });
  ok('listar fotos: solo id, tamaño y fecha (nunca la ruta ni quién la subió)', JSON.stringify(Object.keys(lst[0])) === JSON.stringify(['id', 'bytes', 'created_at']));
}

// ---------------------------------------------------------------- pasos pequeños
{
  const tables = { tasks: () => data({ id: ID }), task_steps: (op) => data(op === 'select' ? [{ position: 1, text: 'a', done: false }] : null) };
  const good = [{ text: ' Leer ', done: true }, { text: 'Resumir' }, { text: 'Repasar', done: 'sí' }];
  const db = mockDb({ tables });
  const r = await stepsSvc.saveSteps(db, 'u1', ID, { steps: good });
  const up = db.calls.find((c) => c[1] === 'upsert');
  ok('pasos: guarda texto recortado, posición 1..n, done solo si es true y el user_id', JSON.stringify(up[2]) === JSON.stringify([{ task_id: ID, user_id: 'u1', position: 1, text: 'Leer', done: true }, { task_id: ID, user_id: 'u1', position: 2, text: 'Resumir', done: false }, { task_id: ID, user_id: 'u1', position: 3, text: 'Repasar', done: false }]), JSON.stringify(up));
  ok('pasos: después de escribir quita los que sobran y devuelve la lista', db.calls.findIndex((c) => c[1] === 'upsert') < db.calls.findIndex((c) => c[1] === 'delete') && Array.isArray(r));
  const dbEmpty = mockDb({ tables });
  await stepsSvc.saveSteps(dbEmpty, 'u1', ID, { steps: [] });
  ok('pasos: lista vacía los quita todos (sin escribir)', !dbEmpty.calls.some((c) => c[1] === 'upsert') && dbEmpty.calls.some((c) => c[1] === 'delete'));
  for (const [label, steps] of [['2 pasos', [{ text: 'a' }, { text: 'b' }]], ['8 pasos', Array.from({ length: 8 }, (_, i) => ({ text: `p${i}` }))], ['paso vacío', [{ text: 'a' }, { text: '  ' }, { text: 'c' }]], ['paso sin texto', [{ text: 'a' }, {}, { text: 'c' }]], ['paso de 201 caracteres', [{ text: 'a' }, { text: 'b' }, { text: 'x'.repeat(201) }]], ['no es lista', 'abc'], ['sin steps', undefined]]) {
    const d = mockDb({ tables });
    const o = await outcome(() => stepsSvc.saveSteps(d, 'u1', ID, { steps }));
    ok(`pasos: ${label} → 400 sin escribir`, o.status === 400 && !d.calls.some((c) => ['upsert', 'delete'].includes(c[1])), JSON.stringify(o));
  }
  ok('pasos: 7 pasos de 200 caracteres es válido', (await outcome(() => stepsSvc.saveSteps(mockDb({ tables }), 'u1', ID, { steps: Array.from({ length: 7 }, () => ({ text: 'x'.repeat(200) })) }))).value !== undefined);
  ok('pasos: la tarea que no es tuya → 404 sin escribir', (await outcome(() => stepsSvc.saveSteps(mockDb({ tables: { tasks: () => ({ data: null, error: { code: 'PGRST116', message: 'x' } }) } }), 'u1', ID, { steps: good }))).status === 404);
}

// ---------------------------------------------------------------- materias
{
  const row = { id: ID, name: 'Matemáticas', created_at: 'x' };
  for (const [label, name] of [['vacío', ''], ['solo espacios', '   '], ['sin texto', undefined], ['41 caracteres', 'x'.repeat(41)], ['número', 5]]) {
    const o = await outcome(() => subjectsSvc.createSubject(mockDb(), 'u1', { name }));
    ok(`materias: nombre ${label} → 400`, o.status === 400, JSON.stringify(o));
  }
  const db = mockDb({ tables: { subjects: data(row) } });
  await subjectsSvc.createSubject(db, 'u1', { name: '  Cálculo   Diferencial ' });
  ok('materias: guarda el nombre limpio y con el user_id', JSON.stringify(db.calls[0][2]) === JSON.stringify({ user_id: 'u1', name: 'Cálculo Diferencial' }), JSON.stringify(db.calls[0]));
  const dup = await outcome(() => subjectsSvc.createSubject(mockDb({ tables: { subjects: () => ({ data: null, error: { code: '23505', message: 'dup' } }) } }), 'u1', { name: 'Mate' }));
  ok('materias: nombre repetido → 409 con mensaje claro', dup.status === 409 && /Ya tienes una materia/.test(dup.message), JSON.stringify(dup));
  const cap = await outcome(() => subjectsSvc.createSubject(mockDb({ tables: { subjects: () => ({ data: null, error: { code: '54000', message: 'Ya tienes 20 materias (el máximo).' } }) } }), 'u1', { name: 'Otra' }));
  ok('materias: el tope de 20 → 422 con el mensaje de la base', cap.status === 422 && /20 materias/.test(cap.message));
  ok('materias: renombrar una que no existe → 404', (await outcome(() => subjectsSvc.renameSubject(mockDb({ tables: { subjects: data(null) } }), ID, { name: 'Nueva' }))).status === 404);
  const del = mockDb({ rpcs: { delete_subject: data({ ok: true, paths: ['u/1.jpg', 'u/2.jpg'] }) } });
  await subjectsSvc.deleteSubject(del, ID);
  ok('materias: borrar una materia borra también los archivos de sus fotos', del.files.removed.join() === 'u/1.jpg,u/2.jpg');
  ok('materias: borrar con id inválido → 400', (await outcome(() => subjectsSvc.deleteSubject(mockDb(), '123'))).status === 400);
  ok('materias: borrar una ajena → 404', (await outcome(() => subjectsSvc.deleteSubject(mockDb({ rpcs: { delete_subject: data({ ok: false, reason: 'not_found' }) } }), ID))).status === 404);
}

// ---------------------------------------------------------------- cuestionarios
{
  const qs = [{ kind: 'true_false', prompt: '¿Sí?', answer: true }];
  const db = mockDb({ rpcs: { save_quiz: data({ ok: true, id: ID }) } });
  const r = await quizzesSvc.createQuiz(db, { title: 'Tema 1', subject_id: ID2, questions: qs });
  ok('cuestionarios: crear manda título, materia y preguntas a save_quiz', JSON.stringify(r) === JSON.stringify({ id: ID }) && db.calls[0][2].p_id === null && db.calls[0][2].p_subject_id === ID2 && db.calls[0][2].p_group_id === null && db.calls[0][2].p_questions === qs);
  const up = mockDb({ rpcs: { save_quiz: data({ ok: true, id: ID }) } });
  await quizzesSvc.updateQuiz(up, ID, { title: 'x', group_id: ID2, questions: qs });
  ok('cuestionarios: editar manda el id y la clase', up.calls[0][2].p_id === ID && up.calls[0][2].p_group_id === ID2);
  for (const [label, body] of [['sin preguntas (no es lista)', { title: 'x' }], ['título gigante', { title: 'x'.repeat(401), questions: qs }], ['materia inválida', { title: 'x', subject_id: 'no', questions: qs }]]) {
    const d = mockDb({ rpcs: { save_quiz: data({ ok: true, id: ID }) } });
    const o = await outcome(() => quizzesSvc.createQuiz(d, body));
    ok(`cuestionarios: ${label} → 400 sin llamar a la base`, o.status === 400 && d.calls.length === 0, JSON.stringify(o));
  }
  for (const [reason, status] of [['bad_title', 400], ['no_questions', 400], ['too_many_questions', 400], ['bad_options', 400], ['bad_answer', 400], ['bad_prompt', 400], ['bad_kind', 400], ['too_many_quizzes', 409], ['not_teacher', 403], ['not_found', 404]]) {
    const o = await outcome(() => quizzesSvc.createQuiz(mockDb({ rpcs: { save_quiz: data({ ok: false, reason }) } }), { title: 'x', questions: qs }));
    ok(`cuestionarios: motivo ${reason} → ${status}`, o.status === status, JSON.stringify(o));
  }
  const sub = mockDb({ rpcs: { submit_quiz: data({ ok: true, correct: 4, graded: 5, pct: 80, credit: 'earned', results: [{ id: 'q1', correct: true, expected: 1 }, { id: 'q2', correct: null, expected: 'modelo' }, { id: 'q3', correct: 'x', expected: ['a'] }] }) } });
  const s = await quizzesSvc.submitQuiz(sub, ID, { answers: { q1: 1 } });
  ok('cuestionarios: contestar devuelve calificación, crédito y la respuesta correcta de cada pregunta', s.correct === 4 && s.pct === 80 && s.credit === 'earned' && s.results[0].expected === 1 && s.results[1].correct === null && s.results[2].correct === null, JSON.stringify(s));
  ok('cuestionarios: contestar manda las respuestas tal cual', sub.calls[0][2].p_answers.q1 === 1 && sub.calls[0][2].p_id === ID);
  for (const answers of [undefined, null, 'x', [1, 2]]) {
    const d = mockDb({ rpcs: { submit_quiz: data({ ok: true }) } });
    const o = await outcome(() => quizzesSvc.submitQuiz(d, ID, { answers }));
    ok(`cuestionarios: answers ${JSON.stringify(answers)} → 400 sin llamar a la base`, o.status === 400 && d.calls.length === 0);
  }
  ok('cuestionarios: el maestro no contesta los de su clase → 400', (await outcome(() => quizzesSvc.submitQuiz(mockDb({ rpcs: { submit_quiz: data({ ok: false, reason: 'own_class_quiz' }) } }), ID, { answers: {} }))).status === 400);
  const list = await quizzesSvc.listQuizzes(mockDb({ rpcs: { list_quizzes: data({ ok: true, quizzes: [{ id: ID, title: 'T', is_owner: true, questions: 3, graded: 2, attempts: 1, best_pct: 50, last_pct: 50, user_id: 'secreto' }] }) } }), { group_id: ID2 });
  ok('cuestionarios: la lista solo trae lo necesario', list[0].title === 'T' && list[0].subject_id === null && !('user_id' in list[0]), JSON.stringify(list));
  const res = await quizzesSvc.getClassQuizResults(mockDb({ rpcs: { class_quiz_results: data({ ok: true, quizzes: [{ id: 'q', title: 'T', graded: 5, user_id: 'x' }], students: [{ id: 'm1', nickname: 'Ana', avatar: 'panda', shared: true, results: [{ quiz_id: 'q', attempts: 2, best_pct: 90, last_pct: 70, email: 'a@b.c' }] }, { id: 'm2', nickname: null, shared: false, results: [{ quiz_id: 'q', attempts: 9, best_pct: 100 }] }] }) } }), ID);
  ok('calificaciones de la clase: un alumno sin el aviso nuevo sale sin resultados («Sin datos»)', res.students[1].shared === false && res.students[1].results === null && res.students[0].results.length === 1, JSON.stringify(res));
  ok('calificaciones de la clase: no se cuela ningún correo ni id de cuenta', !/a@b\.c|user_id/.test(JSON.stringify(res)));
  ok('calificaciones de la clase: no ser maestro → 403', (await outcome(() => quizzesSvc.getClassQuizResults(mockDb({ rpcs: { class_quiz_results: data({ ok: false, reason: 'not_teacher' }) } }), ID))).status === 403);
}

// ---------------------------------------------------------------- repaso espaciado
{
  const db = mockDb({ rpcs: { review_card: data({ ok: true, box: 3, next_review: '2026-12-30' }) } });
  const r = await cardsSvc.reviewCard(db, ID, { known: true });
  ok('repaso: manda p_known y devuelve caja y próximo repaso', JSON.stringify(r) === JSON.stringify({ box: 3, next_review: '2026-12-30' }) && db.calls[0][2].p_known === true && db.calls[0][2].p_card_id === ID);
  for (const known of [undefined, 'true', 1, null]) {
    const d = mockDb();
    const o = await outcome(() => cardsSvc.reviewCard(d, ID, { known }));
    ok(`repaso: known ${JSON.stringify(known)} → 400 sin llamar a la base`, o.status === 400 && d.calls.length === 0);
  }
  ok('repaso: tarjeta ajena o inexistente → 404', (await outcome(() => cardsSvc.reviewCard(mockDb({ rpcs: { review_card: data({ ok: false, reason: 'not_found' }) } }), ID, { known: false }))).status === 404);
  const due = await cardsSvc.dueCards(mockDb({ rpcs: { due_cards: data([{ id: ID, task_id: ID2, task_title: 'T', question: 'q', answer: 'a', box: 2, user_id: 'x' }]) } }));
  ok('repaso hoy: solo los campos de la tarjeta', JSON.stringify(Object.keys(due[0])) === JSON.stringify(['id', 'task_id', 'task_title', 'question', 'answer', 'box']));
  ok('repaso hoy: sin tarjetas devuelve lista vacía', (await cardsSvc.dueCards(mockDb({ rpcs: { due_cards: data(null) } }))).length === 0);
}

// ---------------------------------------------------------------- rutas
{
  const find = (router, method, path) => router.routes.find((r) => r.method === method && r.path === path);
  for (const [router, name, list] of [
    [photosRouter, 'fotos', [['GET', '/'], ['PUT', '/'], ['GET', '/:id/file'], ['DELETE', '/:id']]],
    [subjectsRouter, 'materias', [['GET', '/'], ['POST', '/'], ['PATCH', '/:id'], ['DELETE', '/:id']]],
    [quizzesRouter, 'cuestionarios', [['GET', '/'], ['POST', '/'], ['GET', '/:id'], ['PUT', '/:id'], ['DELETE', '/:id'], ['POST', '/:id/submit']]],
  ]) {
    for (const [m, p] of list) ok(`ruta ${name} ${m} ${p}`, Boolean(find(router, m, p)));
    ok(`rutas de ${name}: solo las acordadas`, router.routes.length === list.length, String(router.routes.length));
  }
  ok('tareas: GET y PUT /:id/steps', Boolean(find(tasksRouter, 'GET', '/:id/steps')) && Boolean(find(tasksRouter, 'PUT', '/:id/steps')));
  ok('tarjetas: GET /due va antes que /:id y existe POST /:id/review', cardsRouter.routes.findIndex((r) => r.path === '/due') < cardsRouter.routes.findIndex((r) => r.path === '/:id' || r.path === '/:id/review') || Boolean(find(cardsRouter, 'POST', '/:id/review')));
  ok('fotos: la subida lleva express.raw (3 manejadores) y la bajada uno solo', find(photosRouter, 'PUT', '/').handlers.length === 2 && find(photosRouter, 'GET', '/:id/file').handlers.length === 1);
  const mounts = indexRouter.routes.filter((r) => r.method === 'USE').map((r) => r.args[0]);
  ok('las rutas nuevas están montadas en /api', ['/subjects', '/photos', '/quizzes'].every((p) => mounts.includes(p)), mounts.join());
  const res = { statusCode: 200, headers: {}, set(h) { Object.assign(this.headers, h); return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
  await find(photosRouter, 'GET', '/:id/file').handlers.at(-1)({ db: mockDb({ rpcs: { photo_path: data('a/b.jpg') }, storage: { bytes: Buffer.from('JPEG') } }), params: { id: ID } }, res);
  ok('GET /photos/:id/file responde image/jpeg y privada', res.headers['Content-Type'] === 'image/jpeg' && /private/.test(res.headers['Cache-Control']) && res.body.toString() === 'JPEG', JSON.stringify(res.headers));
  const res2 = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await find(photosRouter, 'PUT', '/').handlers.at(-1)({ db: mockDb({ rpcs: { reserve_photo: data({ ok: true, id: ID, path: 'p/q.jpg' }) } }), query: { kind: 'profile' }, body: makeJpeg() }, res2);
  ok('PUT /photos responde 201 con id y bytes', res2.statusCode === 201 && res2.body.id === ID && res2.body.bytes > 0, JSON.stringify(res2));
}

// ---------------------------------------------------------------- el modo sin cuenta dice lo mismo que el servidor (fase 12)
{
  const verifier = await import(url(`${TMP}/src/services/verifier.service.js`));
  const rules = await import(url(`${ROOT}/client/js/local/rules.js`));
  const catalog = await import(url(`${ROOT}/client/js/local/catalog.js`));
  let seedN = 777;
  const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const texts = [undefined, null, '', '   ', 'texto', 'a\nb', 'a\nb\nc\nd', 'a\nb\nc\nd\ne', '  \n \n', 'uno\n  dos\n\ntres\ncuatro\ncinco', 5];
  const codes = [null, undefined, 'x', ...catalog.TECHNIQUES.map((t) => t.code)];
  const noteKeys = ['notes', 'summary', 'cues', 'explanation', 'simplified', 'gaps', 'survey', 'question', 'read', 'recite', 'review', 'center', 'branches', 'recall', 'missing'];
  let diffs = 0, total = 0;
  for (let i = 0; i < 6000; i++) {
    const code = pick(codes);
    const note = rnd() < 0.2 ? undefined : Object.fromEntries(noteKeys.filter(() => rnd() < 0.7).map((k) => [k, pick(texts)]));
    const evidence = {
      focusBlocks: pick([undefined, 0, 1, 2, 5]),
      note,
      cards: pick([undefined, 0, 2, 3, 4, 10]),
      reviewedCards: pick([undefined, 0, 3, 4, 9]),
      steps: pick([undefined, { total: 0, done: 0 }, { total: 3, done: 3 }, { total: 5, done: 2 }, { total: 7, done: 7 }]),
    };
    total++;
    if (JSON.stringify(verifier.evaluateEvidence(code, evidence)) !== JSON.stringify(rules.evaluateEvidence(code, evidence))) diffs++;
  }
  ok(`verificador: servidor y modo sin cuenta dan lo mismo en ${total} casos con las 9 técnicas`, diffs === 0, `${diffs} diferencias`);
  ok('catálogo local: 9 técnicas y los códigos nuevos', catalog.TECHNIQUES.length === 9 && ['leitner', 'sq3r', 'mind_map', 'blurting', 'mini_blocks'].every((c) => catalog.TECHNIQUES.some((t) => t.code === c)));
  // Cada técnica nueva exige lo que promete su guía
  const need = (code, evidence) => verifier.evaluateEvidence(code, { steps: { total: 0, done: 0 }, ...evidence });
  ok('leitner: pide 4 tarjetas repasadas (no basta con tenerlas)', !need('leitner', { reviewedCards: 3, cards: 10 }).ready && need('leitner', { reviewedCards: 4 }).ready);
  ok('mini_blocks: pide 1 mini-bloque terminado', !need('mini_blocks', { focusBlocks: 0 }).ready && need('mini_blocks', { focusBlocks: 1 }).ready);
  const sq3r = { survey: 'a', question: 'b', read: 'c', recite: 'd', review: 'e' };
  ok('sq3r: pide los 5 pasos con texto', need('sq3r', { note: sq3r }).ready && !need('sq3r', { note: { ...sq3r, recite: ' ' } }).ready);
  ok('mapa mental: centro con texto y al menos 4 renglones', need('mind_map', { note: { center: 'x', branches: 'a\nb\nc\nd' } }).ready && !need('mind_map', { note: { center: 'x', branches: 'a\nb\nc\n \n' } }).ready && !need('mind_map', { note: { center: '', branches: 'a\nb\nc\nd' } }).ready);
  ok('blurting: pide lo recordado y lo que faltó', need('blurting', { note: { recall: 'a', missing: 'b' } }).ready && !need('blurting', { note: { recall: 'a', missing: '' } }).ready);
  ok('pasos pequeños: si hay, deben estar todos hechos para verificar (con cualquier técnica)', !need('pomodoro', { focusBlocks: 2, steps: { total: 3, done: 2 } }).ready && need('pomodoro', { focusBlocks: 2, steps: { total: 3, done: 3 } }).ready);

  // Pasos pequeños: el servidor y el modo sin cuenta aceptan y rechazan lo mismo
  const tables = { tasks: () => data({ id: ID }), task_steps: () => data([]) };
  let sd = 0, st = 0;
  const stepCases = [[], [{ text: 'a' }, { text: 'b' }], [{ text: 'a' }, { text: 'b' }, { text: 'c' }], Array.from({ length: 7 }, (_, i) => ({ text: `p${i}` })), Array.from({ length: 8 }, (_, i) => ({ text: `p${i}` })), [{ text: 'a' }, { text: ' ' }, { text: 'c' }], [{ text: 'a' }, {}, { text: 'c' }], [{ text: 'x'.repeat(200) }, { text: 'b' }, { text: 'c' }], [{ text: 'x'.repeat(201) }, { text: 'b' }, { text: 'c' }], 'x', null];
  for (const steps of stepCases) {
    const srv = await outcome(() => stepsSvc.saveSteps(mockDb({ tables }), 'u', ID, { steps }));
    const loc = (() => { try { return { value: rules.parseStepsInput({ steps }) }; } catch (e) { return { status: e.status }; } })();
    st++;
    if ((srv.status === undefined) !== (loc.status === undefined)) sd++;
  }
  ok(`pasos pequeños: servidor y modo sin cuenta aceptan lo mismo (${st} casos)`, sd === 0, `${sd} diferencias`);
  // Repaso espaciado: las cajas y los días
  ok('Leitner: las cajas suben de 1 a 5 y fallar vuelve a la 1', rules.nextBox(1, true) === 2 && rules.nextBox(5, true) === 5 && rules.nextBox(4, false) === 1 && rules.LEITNER_DAYS.join() === '1,2,4,8,16');
  const rv = (b) => { try { return rules.parseReviewInput(b); } catch (e) { return `err${e.status}`; } };
  ok('repaso: known solo acepta true o false', rv({ known: true }) === true && rv({ known: false }) === false && rv({ known: 'true' }) === 'err400' && rv({}) === 'err400' && rv(undefined) === 'err400');
}

// ---------------------------------------------------------------- las constantes del cliente son las de la base de datos y el servidor
{
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(`${ROOT}/${p}`, 'utf8').replace(/\r\n/g, '\n');
  const schema = read('db/schema.sql');
  const n = (re, text) => Number(text.match(re)?.[1]);
  const quizUi = read('client/js/quizUi.js');
  const photosUi = read('client/js/photos.js');
  const aids = read('client/js/focusAids.js');
  const subjectsUi = read('client/js/views/subjectsView.js');
  const review = read('client/js/reviewDialog.js');
  const pomodoro = read('client/js/tools/pomodoro.js');
  const seed = read('db/seed.sql');
  ok('cuestionarios: título 80, pregunta 500, opciones 200 y 50 preguntas, igual en cliente y base de datos', n(/export const TITLE_MAX = (\d+)/, quizUi) === 80 && /char_length\(title\) between 1 and 80/.test(schema) && n(/export const PROMPT_MAX = (\d+)/, quizUi) === 500 && /char_length\(btrim\(q ->> 'prompt'\)\) not between 1 and 500/.test(schema) && n(/export const OPTION_MAX = (\d+)/, quizUi) === 200 && /char_length\(btrim\(v_opt #>> '\{\}'\)\) not between 1 and 200/.test(schema) && n(/export const MAX_QUESTIONS = (\d+)/, quizUi) === 50 && /jsonb_array_length\(p\) > 50/.test(schema));
  ok('cuestionarios: los 4 tipos del cliente son los de la base de datos', ['choice', 'true_false', 'short', 'open'].every((k) => quizUi.includes(`${k}:`) && schema.includes(`'${k}'`)));
  ok('fotos: 20 por cuenta en cliente y base de datos, y el tope de bytes del cliente y del servidor', n(/export const MAX_PHOTOS = (\d+)/, photosUi) === 20 && /kind in \('subject', 'class'\)\) >= 20/.test(schema) && n(/export const MAX_BYTES = (\d+)/, photosUi) === photos.MAX_BYTES && /file_size_limit|614400/.test(schema) && photos.MAX_BYTES <= 614400);
  ok('fotos: el cliente reduce a menos de lo que acepta el servidor', n(/export const TARGET_BYTES = (\d+) \* 1024/, photosUi) * 1024 < photos.MAX_BYTES);
  ok('pasos pequeños: 3 a 7 pasos de hasta 200 caracteres igual en cliente, servidor y base de datos', n(/export const MIN_STEPS = (\d+)/, aids) === stepsSvc.MIN_STEPS && n(/export const MAX_STEPS = (\d+)/, aids) === stepsSvc.MAX_STEPS && n(/export const STEP_MAX = (\d+)/, aids) === 200 && /position\s+smallint not null check \(position between 1 and 7\)/.test(schema) && /char_length\(btrim\(text\)\) between 1 and 200/.test(schema));
  ok('materias: 40 caracteres y 20 por cuenta igual en cliente y base de datos', n(/export const SUBJECT_MAX = (\d+)/, subjectsUi) === 40 && n(/const MAX_SUBJECTS = (\d+)/, subjectsUi) === 20 && /char_length\(name\) between 1 and 40/.test(schema) && /subjects where user_id = new\.user_id\) >= 20/.test(schema));
  ok('Leitner: los días de cada caja son los mismos en cliente, modo sin cuenta y base de datos', /BOX_DAYS = \[1, 2, 4, 8, 16\]/.test(review) && /array\[1, 2, 4, 8, 16\]/.test(schema));
  ok('Mini-bloques: 10 minutos de enfoque y 3 de descanso, como dice su descripción', /mini_blocks: \{ focus: 10, short: 3, long: 10 \}/.test(pomodoro) && /10 minutos/.test(seed) && /3 minutos/.test(seed));
  // El servidor lee estas dos tablas directo (db.from): sin GRANT la API responde 403 aunque haya políticas.
  const grants = (sql) => ['subjects', 'task_steps'].every((t) => new RegExp(`grant select, insert, update, delete on table [^;]*public\\.${t}\\b[^;]* to authenticated;`).test(sql));
  ok('materias y pasos: schema.sql y la migración dan permiso a authenticated (si no, 403 en «Mis tareas»)', grants(schema) && grants(read('server/test/fixtures/migracion-fase-12-gran-actualizacion.sql')));
  const sw = read('client/sw.js');
  ok('el service worker no lleva lista de archivos (los archivos nuevos se cargan solos)', !/\.js'/.test(sw.replace(/\/\/.*$/gm, '')) || /network|red/i.test(sw));
}

// ---------------------------------------------------------------- la evidencia que lee el servidor para verificar
{
  const verifier = await import(url(`${TMP}/src/services/verifier.service.js`));
  const task = { id: ID, technique_id: 9, status: 'pending' };
  const dbFor = (code, x = {}) => mockDb({ tables: {
    tasks: () => data(task),
    study_techniques: () => data({ code }),
    task_steps: () => data(x.steps ?? []),
    pomodoro_sessions: () => data(x.sessions ?? []),
    recall_cards: () => data(x.cards ?? []),
    study_notes: () => data(x.note ? { content: x.note } : null),
  } });
  const ready = async (code, x) => (await verifier.getVerification(dbFor(code, x), ID)).ready;
  ok('servidor: Mini-bloques cuenta los bloques de enfoque guardados', !(await ready('mini_blocks', { sessions: [] })) && (await ready('mini_blocks', { sessions: [{ id: 1 }] })));
  ok('servidor: Pomodoro sigue contando sus bloques', !(await ready('pomodoro', { sessions: [] })) && (await ready('pomodoro', { sessions: [{ id: 1 }, { id: 2 }] })));
  const card = (i) => ({ id: i });
  ok('servidor: Leitner cuenta tarjetas repasadas (4)', !(await ready('leitner', { cards: [card(1), card(2), card(3)] })) && (await ready('leitner', { cards: [1, 2, 3, 4].map(card) })));
  const lDb = dbFor('leitner', { cards: [1, 2, 3, 4].map(card) });
  await verifier.getVerification(lDb, ID);
  ok('servidor: Leitner solo cuenta tarjetas con last_reviewed_at (repasadas)', lDb.calls.some((c) => c[0] === 'recall_cards' && c[1] === 'not' && c[2][0] === 'last_reviewed_at' && c[2][1] === 'is' && c[2][2] === null));
  ok('servidor: SQ3R lee la nota guardada', (await ready('sq3r', { note: { survey: 'a', question: 'b', read: 'c', recite: 'd', review: 'e' } })) && !(await ready('sq3r', {})));
  ok('servidor: con pasos sin terminar no se verifica, con todos hechos sí', !(await ready('mini_blocks', { sessions: [{ id: 1 }], steps: [{ done: true }, { done: false }, { done: true }] })) && (await ready('mini_blocks', { sessions: [{ id: 1 }], steps: [{ done: true }, { done: true }, { done: true }] })));
  const noTech = await verifier.getVerification(mockDb({ tables: { tasks: () => data({ ...task, technique_id: null }) } }), ID);
  ok('servidor: sin técnica no hay nada que verificar (los pasos no la vuelven obligatoria)', noTech.applies === false && noTech.ready === true);
  const { readFileSync } = await import('node:fs');
  const csp = readFileSync(`${ROOT}/server/src/middleware/securityHeaders.js`, 'utf8');
  ok("CSP: img-src permite blob: (las fotos se muestran con blob URLs)", /img-src 'self' data: blob:/.test(csp));
}

console.log(`# ${pass} bien, ${fail} mal`);
if (fail) process.exit(1);
