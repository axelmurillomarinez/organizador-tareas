// Pruebas del modo «sin cuenta»: reglas (comparadas con el servidor y con seed.sql), almacenamiento y adaptador de API.
import { readFileSync } from 'node:fs';

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- localStorage simulado (con tope opcional para probar «no hay espacio»)
class FakeStorage {
  constructor(limit = Infinity, style = 'chrome') { this.m = new Map(); this.limit = limit; this.style = style; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    v = String(v);
    let total = 0;
    for (const [kk, vv] of this.m) if (kk !== k) total += kk.length + vv.length;
    if (total + k.length + v.length > this.limit) {
      const e = new Error('quota');
      // Chrome y Safari: nombre y código 22. Firefox: otro nombre y código 1014. Algunos solo traen uno de los dos.
      if (this.style === 'chrome') { e.name = 'QuotaExceededError'; e.code = 22; }
      else if (this.style === 'name') e.name = 'QuotaExceededError';
      else if (this.style === 'code22') e.code = 22;
      else if (this.style === 'firefox') { e.name = 'NS_ERROR_DOM_QUOTA_REACHED'; e.code = 1014; }
      else if (this.style === 'firefox-name') e.name = 'NS_ERROR_DOM_QUOTA_REACHED';
      else if (this.style === 'firefox-code') e.code = 1014;
      throw e;
    }
    this.m.set(k, v);
  }
  removeItem(k) { this.m.delete(k); }
}
globalThis.localStorage = new FakeStorage();

const C = `${ROOT}/client/js`, S = `${ROOT}/server/src`;
const rules = await import(url(`${C}/local/rules.js`));
const catalog = await import(url(`${C}/local/catalog.js`));
const store = await import(url(`${C}/local/store.js`));
const { localRequest } = await import(url(`${C}/local/api.js`));
const avatars = await import(url(`${C}/avatars.js`));
const srvTasks = await import(url(`${S}/services/tasks.service.js`));
const srvPomodoro = await import(url(`${S}/services/pomodoro.service.js`));
const srvNotes = await import(url(`${S}/services/notes.service.js`));
const srvCards = await import(url(`${S}/services/cards.service.js`));
const srvPrefs = await import(url(`${S}/services/preferences.service.js`));
const srvProfile = await import(url(`${S}/services/profile.service.js`));

// ---------- 1. Catálogos = db/seed.sql ----------
{
  const seed = readFileSync(`${ROOT}/db/seed.sql`, 'utf8');
  const ranks = [...seed.matchAll(/\(\s*(\d+),\s*'([^']+)',\s*(\d+)\)/g)].map((m) => ({ id: +m[1], name: m[2], min_tasks: +m[3] }));
  ok('seed.sql: se leyeron 4 rangos', ranks.length === 4, JSON.stringify(ranks));
  ok('catálogo de rangos = seed.sql', same(ranks, catalog.RANKS));
  const techSection = seed.slice(seed.indexOf('insert into public.study_techniques'));
  const techs = [...techSection.matchAll(/\(\s*(\d+),\s*'([a-z0-9_]+)',\s*'([^']+)',\s*'((?:[^']|'')+)'\s*\)/g)]
    .map((m) => ({ id: +m[1], code: m[2], name: m[3], description: m[4].replace(/''/g, "'") }));
  ok('seed.sql: se leyeron 9 técnicas', techs.length === 9, JSON.stringify(techs));
  ok('catálogo de técnicas = seed.sql', same(techs, catalog.TECHNIQUES));
  ok('rangos ordenados por min_tasks', catalog.RANKS.every((r, i, a) => i === 0 || a[i - 1].min_tasks < r.min_tasks));
}

// ---------- 2. Reglas de tareas = servidor (comparación con muchos casos) ----------
let seedN = 12345;
const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const POOLS = {
  title: ['Tarea', '  x  ', '', '   ', 'a'.repeat(200), 'a'.repeat(201), ' ' + 'b'.repeat(200) + ' ', 5, null],
  description: [null, 'texto', 5, '', 'a'.repeat(5000), {}],
  due_date: [null, '2026-12-01', '2026-02-31', '2026-13-01', '12/01/2026', 20261201, '2026-1-1'],
  start_at: [null, '2026-12-01T08:00:00-06:00', '2026-12-01T08:00:00Z', '2026-12-01T08:00', '2026-02-31T08:00:00Z', 'x', '2026-12-01T08:00:00.123456Z', '2026-12-01 08:00:00Z', 5, '2026-12-01T25:00:00Z'],
  end_at: [null, '2026-12-01T09:00:00-06:00', '2026-12-01T07:00:00Z', '2026-12-01T14:00:00Z', '2026-12-01T08:00:00Z', 'x', '2026-12-02T08:00:00+01:00'],
  status: ['pending', 'in_progress', 'completed', 'done', null, 1],
  technique_id: [null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99, 1.5, '1', true],
  difficulty: [null, 1, 3, 5, 0, 6, 2.5, '3', -1],
  subject_id: [null, '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d', 'no-es-uuid', 5, '', {}],
};
const VALID = {
  title: ['Tarea', '  x  ', 'a'.repeat(200), ' ' + 'b'.repeat(198) + ' '],
  description: [null, 'texto', '', 'a'.repeat(5000)],
  due_date: [null, '2026-12-01', '2026-02-28'],
  start_at: [null, '2026-12-01T08:00:00-06:00', '2026-12-01T08:00:00Z', '2026-12-01T08:00:00.123456Z'],
  end_at: [null, '2026-12-01T09:00:00-06:00', '2026-12-01T14:00:00Z', '2026-12-02T08:00:00+01:00', '2026-12-01T07:00:00Z'],
  status: ['pending', 'in_progress', 'completed'],
  technique_id: [null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 99],
  difficulty: [null, 1, 3, 5],
  subject_id: [null, '0b9a6a9c-6b5e-4a3c-9a8e-1d2f3a4b5c6d'],
};
// Mezcla al azar valores buenos y malos: sin los buenos, casi todo sería error y no se probarían los aciertos
function randomBody(mostlyValid = false) {
  const body = {};
  for (const [k, pool] of Object.entries(POOLS)) {
    if (rnd() >= 0.55) continue;
    body[k] = mostlyValid && rnd() > 0.05 ? pick(VALID[k]) : pick(pool);
  }
  return body;
}
const outcome = async (fn) => { try { return { value: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } };

{
  const calls = { insert: null, update: null };
  const fakeDb = {
    from() {
      return {
        insert(row) { calls.insert = row; return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; },
        update(input) { calls.update = input; return { eq: () => ({ select: () => ({ single: async () => ({ data: input, error: null }) }) }) }; },
      };
    },
  };
  let diffs = 0, total = 0, errors = 0;
  for (const partial of [false, true]) {
    for (let i = 0; i < 24000; i++) {
      const body = randomBody(i % 2 === 0);
      calls.insert = calls.update = null;
      const server = await outcome(async () => (partial ? srvTasks.updateTask(fakeDb, 'id', body) : srvTasks.createTask(fakeDb, 'u', body)));
      const serverRes = server.status ? server : { input: partial ? calls.update : (({ user_id, ...rest }) => rest)(calls.insert) };
      const local = await outcome(() => rules.parseTaskInput(body, { partial }));
      const localRes = local.status ? local : { input: local.value };
      total++; if (server.status) errors++;
      if (!same(serverRes, localRes)) { diffs++; if (diffs <= 5) console.log('  diferencia', partial ? 'PATCH' : 'POST', JSON.stringify(body), JSON.stringify(serverRes), JSON.stringify(localRes)); }
    }
  }
  ok(`reglas de tareas iguales al servidor (${total} casos, ${errors} con error)`, diffs === 0, `${diffs} diferencias`);
  ok('el conjunto de casos incluye muchos errores y muchos aciertos', errors > 5000 && total - errors > 5000, `errores ${errors} de ${total}`);
}

// ---------- 3. Apodo y avatares = servidor ----------
{
  const alphabet = ['a', 'Z', '7', 'ñ', 'é', 'é', 'Ø', 'ſ', ' ', ' ', '.', '_', '-', '@', '/', '<', '😀', '​', '\n', 'x', 'c', 'o', 'm', 'ā', 'ÿ', 'Ā', 'ƀ', '́', '\t'];
  let diffs = 0, n = 0;
  for (let i = 0; i < 20000; i++) {
    const len = Math.floor(rnd() * 25);
    let s = ''; for (let j = 0; j < len; j++) s += pick(alphabet);
    const value = rnd() < 0.03 ? pick([null, 5, undefined, {}, [], true]) : s;
    const a = await outcome(() => srvProfile.cleanNickname(value));
    const b = await outcome(() => rules.cleanNickname(value));
    n++;
    if (!same(a, b)) { diffs++; if (diffs <= 5) console.log('  apodo distinto', JSON.stringify(value), JSON.stringify(a), JSON.stringify(b)); }
  }
  ok(`apodo: igual que el servidor (${n} casos)`, diffs === 0, `${diffs} diferencias`);
  ok('avatares: servidor = reglas locales = avatars.js', same(srvProfile.AVATAR_KEYS, rules.AVATAR_KEYS) && same(avatars.AVATARS.map((a) => a.key), rules.AVATAR_KEYS));
  ok('avatar por defecto igual', avatars.DEFAULT_AVATAR === srvProfile.DEFAULT_AVATAR);

  // filtro de apodos ofensivos: mismo resultado que el servidor, con los mismos mensajes
  const words = ['puto', 'Puta', 'PENDEJO', 'p.u.t.o', 'Cabrón', 'sh1t', 'mi mierda', 'xX_pendejo_Xx', 'pendejo69', 'Ana', 'Vergara', 'Computadora', 'Cabrera', 'Culebra', 'Ana María', 'Dr. Who', 'Ñandú', 'nazi', 'F.U.C.K'];
  let wd = 0;
  for (const w of words) {
    const a = await outcome(() => srvProfile.cleanNickname(w));
    const b = await outcome(() => rules.cleanNickname(w));
    if (!same(a, b)) { wd++; console.log('  filtro distinto', w, JSON.stringify(a), JSON.stringify(b)); }
  }
  ok(`filtro de apodos: igual que el servidor en ${words.length} apodos`, wd === 0);
  ok('filtro de apodos: rechaza con 400 y mensaje claro', (await outcome(() => rules.cleanNickname('Puto'))).status === 400 && /no está permitido/.test((await outcome(() => rules.cleanNickname('Puto'))).message));
  ok('filtro de apodos: filtered:false lo deja pasar (datos ya guardados)', rules.cleanNickname('Puto', { filtered: false }) === 'Puto');
}

// ---------- Datos de apoyo para el adaptador ----------
const reset = () => { globalThis.localStorage = new FakeStorage(); };
const call = (m, p, b) => localRequest(m, p, b);
const fail_ = async (m, p, b) => { try { await call(m, p, b); return null; } catch (e) { return e; } };
const err = async (m, p, b) => { const e = await fail_(m, p, b); return e ? { status: e.status, message: e.message } : { status: 200 }; };

// ---------- 4. Pomodoro, notas y tarjetas: validaciones = servidor ----------
{
  reset();
  const tasks = {};
  for (const [name, tech] of [['pomo', 1], ['cornell', 2], ['feynman', 3], ['recall', 4], ['none', null]]) {
    tasks[name] = await call('POST', '/tasks', { title: name, technique_id: tech });
  }
  // «servidor» simulado: la tarea y su técnica existen según lo que hay en el almacenamiento local
  const techById = Object.fromEntries(catalog.TECHNIQUES.map((t) => [t.id, t.code]));
  const rowTask = (id) => Object.values(tasks).find((t) => t.id === id);
  let captured = null;
  const fakeDb = {
    from(table) {
      const q = {
        select() { return q; }, eq(k, v) { q.v = v; return q; },
        single: async () => {
          if (table === 'tasks') { const t = rowTask(q.v); return t ? { data: t, error: null } : { data: null, error: { code: 'PGRST116' } }; }
          return { data: { code: techById[q.v] }, error: null };
        },
        insert(row) { captured = row; return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; },
        upsert(row) { captured = row; return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; },
      };
      return q;
    },
  };
  const taskNames = Object.keys(tasks);
  let diffs = 0, total = 0, successes = 0;
  const cmp = (label, a, b) => { total++; if (a.status === 200) successes++; if (!same(a, b)) { diffs++; if (diffs <= 6) console.log('  diferencia', label, JSON.stringify(a), JSON.stringify(b)); } };
  for (let i = 0; i < 3000; i++) {
    const name = pick(taskNames), id = tasks[name].id;
    // pomodoro
    const body = {};
    if (rnd() < 0.9) body.kind = pick(['focus', 'break', 'focus', 'break', 'x', 5, null]);
    if (rnd() < 0.9) body.duration_min = pick([25, 1, 180, 25, 5, 0, 181, 2.5, '25', null, -3]);
    if (rnd() < 0.5) body.started_at = pick(['2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z', 'ayer', 5, null, '2026-12-01']);
    if (rnd() < 0.5) body.finished_at = pick(['2026-12-01T08:25:00Z', '2026-12-01T08:25:00Z', 'x', null, '2026-12-01T07:00:00Z']);
    captured = null;
    const s = await outcome(() => srvPomodoro.createSession(fakeDb, 'u', id, body));
    const l = await err('POST', `/tasks/${id}/pomodoro`, body);
    // el servidor deja a la base los casos «finished < started» (400 Datos inválidos); aquí se simula igual
    let sRes = s.status ? s : { status: 200 };
    if (!s.status && captured.finished_at && captured.started_at && captured.finished_at < captured.started_at) sRes = { status: 400, message: 'Datos inválidos' };
    if (!s.status && captured.finished_at && !captured.started_at && captured.finished_at < new Date().toISOString()) sRes = { status: 400, message: 'Datos inválidos' };
    cmp(`pomodoro ${name} ${JSON.stringify(body)}`, sRes, l);
    // notas
    const content = pick([{ cues: 'a', notes: 'b', summary: 'c' }, { cues: 'a', notes: 'b', summary: 'c' }, { explanation: 'x' }, {}, null, 5, [], { cues: 5 }, { notes: null }, { gaps: 'g', simplified: 's', explanation: 'e' }, { gaps: 'g', simplified: 's', explanation: 'e' }, { notes: 'n'.repeat(4950) }, { notes: 'n'.repeat(5000) }, { explanation: 'é'.repeat(2490) }, { explanation: 'é'.repeat(2600) }, { cues: '\n'.repeat(2600) }, { cues: 'a'.repeat(2000), notes: 'b'.repeat(2000), summary: 'c'.repeat(1100) }]);
    const nb = rnd() < 0.9 ? { content } : {};
    captured = null;
    const sn = await outcome(() => srvNotes.saveNote(fakeDb, 'u', id, nb));
    const ln = await err('PUT', `/tasks/${id}/notes`, nb);
    cmp(`notas ${name} ${JSON.stringify(nb)}`, sn.status ? sn : { status: 200 }, ln);
    // tarjetas
    const cb = { question: pick(['¿Qué?', '  ', '', 'q'.repeat(2000), 'q'.repeat(2001), 5, null, undefined]), answer: pick(['Esto', ' ', 'a'.repeat(2001), null, 'ok']) };
    const sc = await outcome(() => srvCards.createCard(fakeDb, 'u', id, cb));
    const lc = await err('POST', `/tasks/${id}/cards`, cb);
    cmp(`tarjetas ${name} ${JSON.stringify(cb)}`, sc.status ? sc : { status: 200 }, lc);
    // lecturas: mismas condiciones de técnica
    const sl = await outcome(() => srvPomodoro.listSessions({ from: fakeDb.from }, id));
    cmp(`lista pomodoro ${name}`, sl.status ? sl : { status: 200 }, await err('GET', `/tasks/${id}/pomodoro`));
    const sg = await outcome(() => srvNotes.getNote(fakeDb, id));
    cmp(`get notas ${name}`, sg.status ? sg : { status: 200 }, await err('GET', `/tasks/${id}/notes`));
  }
  ok(`pomodoro / notas / tarjetas: mismos errores que el servidor (${total} comparaciones, ${successes} aciertos)`, diffs === 0, `${diffs} diferencias`);
  ok('hubo suficientes aciertos y errores', successes > 1500 && total - successes > 1500, `aciertos ${successes} de ${total}`);
  // la tarea no existe y el id es inválido
  ok('tarea que no existe: 404', same(await err('GET', '/tasks/3f2504e0-4f89-41d3-9a0c-0305e82c3301'), { status: 404, message: 'Recurso no encontrado' }));
  ok('id con formato inválido: 400', same(await err('GET', '/tasks/abc'), { status: 400, message: 'Identificador o dato con formato inválido' }));
}

// ---------- 5. Adaptador: comportamiento de la API (tareas, progreso, rangos) ----------
{
  reset();
  ok('sin datos: lista de tareas vacía', same(await call('GET', '/tasks'), []));
  const p0 = await call('GET', '/progress');
  ok('progreso inicial: Novato, 0 tareas, 0 %, siguiente Estudiante', p0.completed_tasks === 0 && p0.rank_name === 'Novato' && p0.progress_pct === 0 && p0.next_rank_name === 'Estudiante' && p0.next_rank_min_tasks === 10 && p0.rank_id === 1 && p0.next_rank_id === 2 && p0.user_id === 'local');
  ok('catálogos por la API', same(await call('GET', '/ranks'), catalog.RANKS) && same(await call('GET', '/techniques'), catalog.TECHNIQUES));

  const t = await call('POST', '/tasks', { title: '  Estudiar  ', technique_id: 1 });
  ok('crear: campos y valores por defecto', t.title === 'Estudiar' && t.status === 'pending' && t.completed_at === null && t.description === null && t.due_date === null && t.start_at === null && t.end_at === null && t.difficulty === null && t.technique_id === 1 && rules.isUuid(t.id) && !Number.isNaN(Date.parse(t.created_at)));
  ok('crear: exactamente los campos del servidor', same(Object.keys(t).sort(), ['completed_at', 'created_at', 'description', 'difficulty', 'due_date', 'end_at', 'id', 'start_at', 'status', 'subject_id', 'technique_id', 'title', 'verified_at']));
  ok('progreso: los 5 campos del servidor', same(Object.keys(p0).sort(), ['completed_tasks', 'next_rank_id', 'next_rank_min_tasks', 'next_rank_name', 'progress_pct', 'rank_id', 'rank_min_tasks', 'rank_name', 'user_id']));

  // completed_at
  const done = await call('POST', `/tasks/${t.id}/complete`);
  ok('completar: status y completed_at', done.task.status === 'completed' && !Number.isNaN(Date.parse(done.task.completed_at)) && done.progress.completed_tasks === 1);
  await new Promise((r) => setTimeout(r, 5));
  const again = await call('POST', `/tasks/${t.id}/complete`);
  ok('completar otra vez conserva completed_at', again.task.completed_at === done.task.completed_at);
  const patchedDone = await call('PATCH', `/tasks/${t.id}`, { title: 'Otro título' });
  ok('editar una completada conserva completed_at', patchedDone.completed_at === done.task.completed_at && patchedDone.status === 'completed');
  const reopened = await call('PATCH', `/tasks/${t.id}`, { status: 'pending' });
  ok('reabrir: completed_at vuelve a null', reopened.status === 'pending' && reopened.completed_at === null);
  const inprog = await call('PATCH', `/tasks/${t.id}`, { status: 'in_progress' });
  ok('en progreso: completed_at null', inprog.completed_at === null);
  const viaPatch = await call('PATCH', `/tasks/${t.id}`, { status: 'completed' });
  ok('completar por PATCH pone completed_at', viaPatch.completed_at !== null);
  ok('crear ya completada pone completed_at', (await call('POST', '/tasks', { title: 'x', status: 'completed' })).completed_at !== null);

  // rangos
  reset();
  const ids = [];
  for (let i = 0; i < 61; i++) ids.push((await call('POST', '/tasks', { title: `t${i}` })).id);
  const expect = [[0, 'Novato', 0], [1, 'Novato', 10], [5, 'Novato', 50], [9, 'Novato', 90], [10, 'Estudiante', 0], [11, 'Estudiante', 5], [29, 'Estudiante', 95], [30, 'Experto', 0], [44, 'Experto', 46], [59, 'Experto', 96], [60, 'Maestro', 100], [61, 'Maestro', 100]];
  let rankOk = true, detail = '';
  let completed = 0;
  for (const [n, name, pct] of expect) {
    while (completed < n) { await call('POST', `/tasks/${ids[completed]}/complete`); completed++; }
    const p = await call('GET', '/progress');
    if (p.rank_name !== name || p.progress_pct !== pct || p.completed_tasks !== n) { rankOk = false; detail += ` [${n}: ${p.rank_name} ${p.progress_pct}%]`; }
  }
  ok('rangos y porcentaje a lo largo de 0–61 tareas completadas', rankOk, detail);
  const maestro = await call('GET', '/progress');
  ok('rango máximo: sin siguiente rango', maestro.next_rank_id === null && maestro.next_rank_name === null && maestro.next_rank_min_tasks === null);
  const lastDone = await call('POST', `/tasks/${ids[0]}/complete`);
  ok('completar devuelve el progreso actualizado', lastDone.progress.completed_tasks === 61);
  await call('PATCH', `/tasks/${ids[0]}`, { status: 'pending' });
  ok('reabrir baja el progreso', (await call('GET', '/progress')).completed_tasks === 60);
  await call('DELETE', `/tasks/${ids[1]}`);
  ok('eliminar una completada baja el progreso', (await call('GET', '/progress')).completed_tasks === 59);
}

// ---------- 6. Adaptador: lista, filtros, orden, eliminación en cascada ----------
{
  reset();
  const a = await call('POST', '/tasks', { title: 'A' });
  const b = await call('POST', '/tasks', { title: 'B', technique_id: 4 });
  const c = await call('POST', '/tasks', { title: 'C', technique_id: 1 });
  ok('lista: la más nueva primero (aunque se creen en el mismo instante)', same((await call('GET', '/tasks')).map((x) => x.title), ['C', 'B', 'A']));
  await call('PATCH', `/tasks/${a.id}`, { status: 'in_progress' });
  await call('POST', `/tasks/${b.id}/complete`);
  ok('filtro por estado', same((await call('GET', '/tasks?status=pending')).map((x) => x.title), ['C']) && same((await call('GET', '/tasks?status=in_progress')).map((x) => x.title), ['A']) && same((await call('GET', '/tasks?status=completed')).map((x) => x.title), ['B']));
  ok('filtro inválido: 400 con el mismo mensaje', same(await err('GET', '/tasks?status=otra'), { status: 400, message: 'status debe ser uno de: pending, in_progress, completed' }));
  ok('filtro vacío: 400 (como el servidor)', (await err('GET', '/tasks?status=')).status === 400);

  const s1 = await call('POST', `/tasks/${c.id}/pomodoro`, { kind: 'focus', duration_min: 25, started_at: '2026-12-01T08:00:00Z', finished_at: '2026-12-01T08:25:00Z' });
  const s2 = await call('POST', `/tasks/${c.id}/pomodoro`, { kind: 'break', duration_min: 5, started_at: '2026-12-01T09:00:00Z' });
  ok('pomodoro: campos de la sesión como el servidor', same(Object.keys(s1).sort(), ['duration_min', 'finished_at', 'id', 'kind', 'started_at', 'task_id']) && s2.finished_at === null);
  ok('pomodoro: la más reciente primero', same((await call('GET', `/tasks/${c.id}/pomodoro`)).map((x) => x.id), [s2.id, s1.id]));
  const s3 = await call('POST', `/tasks/${c.id}/pomodoro`, { kind: 'focus', duration_min: 10 });
  ok('pomodoro: started_at por defecto es ahora', Math.abs(Date.parse(s3.started_at) - Date.now()) < 5000);
  const card1 = await call('POST', `/tasks/${b.id}/cards`, { question: '  ¿Uno?  ', answer: 'Sí' });
  const card2 = await call('POST', `/tasks/${b.id}/cards`, { question: '¿Dos?', answer: 'No' });
  ok('tarjetas: campos y recorte de espacios', card1.question === '¿Uno?' && same(Object.keys(card1).sort(), ['answer', 'box', 'created_at', 'id', 'last_reviewed_at', 'next_review', 'question', 'task_id']));
  ok('tarjetas: la más antigua primero', same((await call('GET', `/tasks/${b.id}/cards`)).map((x) => x.id), [card1.id, card2.id]));
  await call('DELETE', `/cards/${card1.id}`);
  ok('tarjeta eliminada', same((await call('GET', `/tasks/${b.id}/cards`)).map((x) => x.id), [card2.id]));
  ok('eliminar tarjeta que no existe: 404', same(await err('DELETE', `/cards/${card1.id}`), { status: 404, message: 'Recurso no encontrado' }));
  ok('eliminar tarjeta con id inválido: 400', (await err('DELETE', '/cards/xyz')).status === 400);
  ok('DELETE devuelve null (204)', (await call('DELETE', `/cards/${card2.id}`)) === null);

  // notas
  const cor = await call('POST', '/tasks', { title: 'Cornell', technique_id: 2 });
  const empty = await call('GET', `/tasks/${cor.id}/notes`);
  ok('notas: plantilla vacía si no hay notas', same(empty, { task_id: cor.id, technique_id: 2, content: { cues: '', notes: '', summary: '' } }));
  const saved = await call('PUT', `/tasks/${cor.id}/notes`, { content: { cues: 'c', notes: 'n', summary: 's', extra: 'no' } });
  ok('notas: guarda y descarta campos que no son de la plantilla', same(saved.content, { cues: 'c', notes: 'n', summary: 's' }) && same(Object.keys(saved).sort(), ['content', 'task_id', 'technique_id', 'updated_at']));
  const saved2 = await call('PUT', `/tasks/${cor.id}/notes`, { content: { cues: 'otra' } });
  ok('notas: segunda vez reemplaza (no duplica)', same(saved2.content, { cues: 'otra', notes: '', summary: '' }) && same((await call('GET', `/tasks/${cor.id}/notes`)).content, saved2.content) && store.readData().study_notes.length === 1);
  // cambiar de técnica oculta lo guardado y al volver reaparece
  await call('PATCH', `/tasks/${cor.id}`, { technique_id: 3 });
  ok('notas: con otra técnica se ve la plantilla de esa técnica', same((await call('GET', `/tasks/${cor.id}/notes`)).content, { explanation: '', gaps: '', simplified: '' }));
  await call('PATCH', `/tasks/${cor.id}`, { technique_id: 2 });
  ok('notas: al volver a la técnica reaparecen', (await call('GET', `/tasks/${cor.id}/notes`)).content.cues === 'otra');

  // eliminar en cascada
  await call('DELETE', `/tasks/${cor.id}`);
  ok('eliminar tarea: se van sus notas', store.readData().study_notes.length === 0);
  await call('DELETE', `/tasks/${c.id}`);
  ok('eliminar tarea: se van sus sesiones', store.readData().pomodoro_sessions.length === 0);
  const cb = await call('POST', '/tasks', { title: 'cb', technique_id: 4 });
  await call('POST', `/tasks/${cb.id}/cards`, { question: 'q', answer: 'a' });
  await call('DELETE', `/tasks/${cb.id}`);
  ok('eliminar tarea: se van sus tarjetas', store.readData().recall_cards.length === 0);
  ok('tras eliminar: 404 al pedirla', same(await err('GET', `/tasks/${cb.id}`), { status: 404, message: 'Recurso no encontrado' }));
  ok('eliminar una que no existe: 404', (await err('DELETE', `/tasks/${cb.id}`)).status === 404);
  ok('editar una que no existe: 404', (await err('PATCH', `/tasks/${cb.id}`, { title: 'x' })).status === 404);
  ok('completar una que no existe: 404', (await err('POST', `/tasks/${cb.id}/complete`)).status === 404);
  ok('ruta desconocida: 404', (await err('GET', '/nada')).status === 404 && (await err('POST', '/ranks')).status === 404);
}

// ---------- 7. Horario y reglas que en la nube vigila la base de datos ----------
{
  reset();
  const t = await call('POST', '/tasks', { title: 'H', technique_id: null });
  ok('horario: «Desde» sin «Hasta» en PATCH → Datos inválidos', same(await err('PATCH', `/tasks/${t.id}`, { due_date: '2026-12-01', start_at: '2026-12-01T08:00:00Z' }), { status: 400, message: 'Datos inválidos' }));
  ok('horario: «Hasta» sin fecha límite en PATCH → Datos inválidos (lo vigila la base)', same(await err('PATCH', `/tasks/${t.id}`, { end_at: '2026-12-01T08:00:00Z' }), { status: 400, message: 'Datos inválidos' }));
  ok('horario: end_at sin due_date (mensaje del servidor)', same(await err('PATCH', `/tasks/${t.id}`, { end_at: '2026-12-01T08:00:00Z', due_date: null }), { status: 400, message: 'end_at requiere due_date (la hora límite necesita una fecha límite)' }));
  ok('horario: nada se guardó tras los rechazos', same((await call('GET', `/tasks/${t.id}`)), t));
  const good = await call('PATCH', `/tasks/${t.id}`, { due_date: '2026-12-01', start_at: '2026-12-01T08:00:00Z', end_at: '2026-12-01T09:00:00Z' });
  ok('horario válido se guarda en UTC', good.start_at === '2026-12-01T08:00:00.000Z' && good.end_at === '2026-12-01T09:00:00.000Z');
  ok('quitar solo la fecha límite con «Hasta» puesto: Datos inválidos (lo vigila la base)', same(await err('PATCH', `/tasks/${t.id}`, { due_date: null }), { status: 400, message: 'Datos inválidos' }));
  ok('quitar «Hasta» dejando «Desde»: Datos inválidos', same(await err('PATCH', `/tasks/${t.id}`, { end_at: null }), { status: 400, message: 'Datos inválidos' }));
  ok('quitar horario completo funciona', (await call('PATCH', `/tasks/${t.id}`, { start_at: null, end_at: null })).start_at === null);
  ok('fecha que no existe: Datos inválidos', same(await err('PATCH', `/tasks/${t.id}`, { due_date: '2026-02-31' }), { status: 400, message: 'Datos inválidos' }));
  ok('técnica que no existe: Referencia inválida', same(await err('PATCH', `/tasks/${t.id}`, { technique_id: 99 }), { status: 400, message: 'Referencia inválida' }));
  ok('técnica que no existe al crear', same(await err('POST', '/tasks', { title: 'x', technique_id: 99 }), { status: 400, message: 'Referencia inválida' }));
  ok('pomodoro: terminar antes de empezar → Datos inválidos', same(await err('POST', `/tasks/${(await call('POST', '/tasks', { title: 'p', technique_id: 1 })).id}/pomodoro`, { kind: 'focus', duration_min: 5, started_at: '2026-12-01T08:00:00Z', finished_at: '2026-12-01T07:00:00Z' }), { status: 400, message: 'Datos inválidos' }));
  ok('un rechazo no deja basura guardada', store.readData().pomodoro_sessions.length === 0 && store.readData().tasks.length === 2);
}

// ---------- 8. Preferencias y perfil ----------
{
  reset();
  ok('preferencias por defecto', same(await call('GET', '/preferences'), { task_view: 'list', difficulty_order: 'desc' }));
  ok('preferencias: parcial', same(await call('PATCH', '/preferences', { task_view: 'difficulty' }), { task_view: 'difficulty', difficulty_order: 'desc' }) && same(await call('PATCH', '/preferences', { difficulty_order: 'asc' }), { task_view: 'difficulty', difficulty_order: 'asc' }));
  ok('preferencias: acepta la vista kanban y el mensaje la nombra', same(await call('PATCH', '/preferences', { task_view: 'kanban' }), { task_view: 'kanban', difficulty_order: 'asc' }) && same(await err('PATCH', '/preferences', { task_view: 'x' }), { status: 400, message: 'task_view debe ser uno de: list, difficulty, kanban' }));
  ok('preferencias: inválidas y vacías', (await err('PATCH', '/preferences', { task_view: 'x' })).status === 400 && same(await err('PATCH', '/preferences', {}), { status: 400, message: 'No se envió ningún campo para actualizar' }));
  ok('preferencias: mismos errores que el servidor', same(await err('PATCH', '/preferences', { difficulty_order: 'x' }), { status: 400, message: 'difficulty_order debe ser uno de: desc, asc' }));
  ok('perfil por defecto', same(await call('GET', '/profile'), { nickname: null, avatar: 'estrella' }));
  ok('perfil: guarda apodo y avatar', same(await call('PATCH', '/profile', { nickname: '  Ana  María ', avatar: 'koala' }), { nickname: 'Ana María', avatar: 'koala' }));
  ok('perfil: parcial conserva lo otro', same(await call('PATCH', '/profile', { avatar: 'libro' }), { nickname: 'Ana María', avatar: 'libro' }));
  ok('perfil: apodo vacío lo quita', same(await call('PATCH', '/profile', { nickname: '   ' }), { nickname: null, avatar: 'libro' }));
  ok('perfil: avatar que no existe', same(await err('PATCH', '/profile', { avatar: 'dragon' }), { status: 400, message: 'Ese avatar no existe' }));
  ok('perfil: apodo con enlace', (await err('PATCH', '/profile', { nickname: 'sitio.com' })).status === 400);
  ok('perfil: apodo ofensivo → 400 y no se guarda', (await err('PATCH', '/profile', { nickname: 'Pendejo' })).status === 400);
  ok('perfil: cuerpo vacío', same(await err('PATCH', '/profile', {}), { status: 400, message: 'No se envió ningún campo para actualizar' }));
  ok('perfil: no se guarda nada tras un rechazo', same(await call('GET', '/profile'), { nickname: null, avatar: 'libro' }));
}

// ---------- 9. Copias, aislamiento y datos del dispositivo ----------
{
  reset();
  const t = await call('POST', '/tasks', { title: 'Mutar' });
  t.title = 'cambiado por fuera';
  ok('lo que devuelve la API es una copia (no cambia lo guardado)', (await call('GET', `/tasks/${t.id}`)).title === 'Mutar');
  const list = await call('GET', '/techniques'); list[0].name = 'x';
  ok('los catálogos devueltos son copias', catalog.TECHNIQUES[0].name === 'Pomodoro' && (await call('GET', '/techniques'))[0].name === 'Pomodoro');
  ok('el modo sin cuenta no toca otras claves de localStorage', [...globalThis.localStorage.m.keys()].every((k) => k.startsWith('organizador:')));
}

// ---------- 10. Copia de seguridad: exportar, importar y rechazar ----------
async function sampleData() {
  reset();
  const a = await call('POST', '/tasks', { title: 'Con todo', technique_id: 1, due_date: '2026-12-05', start_at: '2026-12-05T08:00:00Z', end_at: '2026-12-05T09:00:00Z', difficulty: 3, description: 'desc' });
  const b = await call('POST', '/tasks', { title: 'Cornell', technique_id: 2 });
  const c = await call('POST', '/tasks', { title: 'Cards', technique_id: 4 });
  await call('POST', `/tasks/${a.id}/pomodoro`, { kind: 'focus', duration_min: 25, started_at: '2026-12-01T08:00:00Z', finished_at: '2026-12-01T08:25:00Z' });
  await call('PUT', `/tasks/${b.id}/notes`, { content: { cues: 'x', notes: 'y', summary: 'z' } });
  await call('POST', `/tasks/${c.id}/cards`, { question: 'q', answer: 'a' });
  await call('POST', `/tasks/${c.id}/complete`);
  await call('PATCH', '/profile', { nickname: 'Beto', avatar: 'zorro' });
  await call('PATCH', '/preferences', { task_view: 'difficulty', difficulty_order: 'asc' });
  return { a, b, c };
}
{
  await sampleData();
  const before = store.readData();
  const text = store.exportBackup();
  const parsed = JSON.parse(text);
  ok('exportar: trae app, fecha y todas las listas', parsed.app === 'organizador-tareas' && !Number.isNaN(Date.parse(parsed.exported_at)) && parsed.version === 1 && parsed.tasks.length === 3 && parsed.pomodoro_sessions.length === 1 && parsed.study_notes.length === 1 && parsed.recall_cards.length === 1 && parsed.profile.nickname === 'Beto' && parsed.preferences.task_view === 'difficulty');
  ok('exportar: no incluye cosas del modo enfoque ni del navegador', !text.includes('organizador:focus'));
  const imported = store.parseBackup(text);
  ok('exportar → importar da exactamente lo mismo', same(imported, before));
  reset();
  store.replaceData(imported);
  ok('importar en un dispositivo vacío y usar la app', (await call('GET', '/tasks')).length === 3 && (await call('GET', '/progress')).completed_tasks === 1 && same(await call('GET', '/profile'), { nickname: 'Beto', avatar: 'zorro' }));
  const p = await call('POST', '/tasks', { title: 'Nueva tras importar' });
  ok('después de importar se puede seguir creando', rules.isUuid(p.id) && (await call('GET', '/tasks')).length === 4);
  store.wipeData();
  ok('borrar datos: vuelve a vacío', same(await call('GET', '/tasks'), []) && same(await call('GET', '/profile'), { nickname: null, avatar: 'estrella' }) && (await call('GET', '/progress')).completed_tasks === 0);
}
{
  // rechazos: cada uno debe lanzar error y dejar lo guardado exactamente igual
  const { a, b, c } = await sampleData();
  const good = JSON.parse(store.exportBackup());
  const before = globalThis.localStorage.getItem(store.DATA_KEY);
  const mutate = (fn) => { const d = JSON.parse(JSON.stringify(good)); fn(d); return JSON.stringify(d); };
  const U1 = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const bad = {
    'no es JSON': 'esto no es json',
    'JSON de otra cosa': '[1,2,3]',
    'otra app': mutate((d) => { d.app = 'otra'; }),
    'sin app': mutate((d) => { delete d.app; }),
    'versión más nueva': mutate((d) => { d.version = 2; }),
    'sin versión': mutate((d) => { delete d.version; }),
    'tasks no es lista': mutate((d) => { d.tasks = {}; }),
    'tarea repetida (mismo id dos veces)': mutate((d) => { d.tasks.push({ ...d.tasks[0] }); }),
    'sesión repetida': mutate((d) => { d.pomodoro_sessions.push({ ...d.pomodoro_sessions[0] }); }),
    'tarjeta repetida': mutate((d) => { d.recall_cards.push({ ...d.recall_cards[0] }); }),
    'tarea sin título': mutate((d) => { d.tasks[0].title = '  '; }),
    'título de 201': mutate((d) => { d.tasks[0].title = 'x'.repeat(201); }),
    'id inválido': mutate((d) => { d.tasks[0].id = 'abc'; }),
    'ids repetidos': mutate((d) => { d.tasks[1].id = d.tasks[0].id; }),
    'estado inválido': mutate((d) => { d.tasks[0].status = 'hecha'; }),
    'completada sin fecha': mutate((d) => { d.tasks.find((x) => x.status === 'completed').completed_at = null; }),
    'pendiente con fecha de término': mutate((d) => { d.tasks.find((x) => x.status === 'pending').completed_at = '2026-12-01T00:00:00Z'; }),
    'fecha de creación rota': mutate((d) => { d.tasks[0].created_at = 'ayer'; }),
    'dificultad 9': mutate((d) => { d.tasks[0].difficulty = 9; }),
    'técnica 77': mutate((d) => { d.tasks[0].technique_id = 77; }),
    'horario inválido': mutate((d) => { d.tasks[0].start_at = d.tasks[0].end_at; }),
    'desde sin hasta': mutate((d) => { d.tasks[0].end_at = null; }),
    'fecha límite inexistente': mutate((d) => { d.tasks[0].due_date = '2026-02-31'; }),
    'descripción no texto': mutate((d) => { d.tasks[0].description = 5; }),
    'sesión huérfana': mutate((d) => { d.pomodoro_sessions[0].task_id = U1; }),
    'sesión con tipo raro': mutate((d) => { d.pomodoro_sessions[0].kind = 'x'; }),
    'sesión de 0 min': mutate((d) => { d.pomodoro_sessions[0].duration_min = 0; }),
    'sesión que termina antes': mutate((d) => { d.pomodoro_sessions[0].finished_at = '2020-01-01T00:00:00Z'; }),
    'nota huérfana': mutate((d) => { d.study_notes[0].task_id = U1; }),
    'nota de técnica sin notas': mutate((d) => { d.study_notes[0].technique_id = 1; }),
    'nota con campo no texto': mutate((d) => { d.study_notes[0].content.cues = 5; }),
    'nota repetida': mutate((d) => { d.study_notes.push({ ...d.study_notes[0] }); }),
    'tarjeta huérfana': mutate((d) => { d.recall_cards[0].task_id = U1; }),
    'tarjeta sin pregunta': mutate((d) => { d.recall_cards[0].question = ' '; }),
    'tarjeta con respuesta enorme': mutate((d) => { d.recall_cards[0].answer = 'a'.repeat(2001); }),
    'preferencias raras': mutate((d) => { d.preferences.task_view = 'x'; }),
    'apodo inválido': mutate((d) => { d.profile.nickname = 'a@b.com'; }),
    'apodo sin limpiar': mutate((d) => { d.profile.nickname = ' Beto'; }),
    'avatar con formato raro': mutate((d) => { d.profile.avatar = '<script>'; }),
  };
  let allRejected = true, untouched = true;
  for (const [name, text] of Object.entries(bad)) {
    let threw = null;
    try { store.parseBackup(text); } catch (e) { threw = e; }
    if (!threw || !threw.message.startsWith('Esa copia no se puede importar') || !threw.message.endsWith('No se cambió nada.')) { allRejected = false; console.log('  no rechazó bien:', name, threw?.message); }
    if (globalThis.localStorage.getItem(store.DATA_KEY) !== before) { untouched = false; console.log('  cambió lo guardado:', name); }
  }
  ok(`importar: se rechazan ${Object.keys(bad).length} copias malas con mensaje claro`, allRejected);
  ok('importar: rechazar no toca lo guardado', untouched);
  // un apodo guardado ANTES del filtro no hace que los datos del dispositivo se vean dañados
  const legacy = store.parseBackup(mutate((d) => { d.profile.nickname = 'Puto'; }));
  ok('importar: un apodo anterior al filtro no se rechaza', legacy.profile.nickname === 'Puto');

  // ids de tareas distintos con la misma técnica etc. no se confunden; campos desconocidos se descartan
  const extra = mutate((d) => { d.tasks[0].admin = true; d.tasks[0].__proto__x = 1; d.extra = { a: 1 }; d.profile.rol = 'x'; });
  const clean = store.parseBackup(extra);
  ok('importar: se descartan campos desconocidos', !('admin' in clean.tasks[0]) && !('extra' in clean) && !('rol' in clean.profile));
  const everywhere = mutate((d) => { for (const key of ['tasks', 'pomodoro_sessions', 'study_notes', 'recall_cards']) for (const item of d[key]) item.zz = 1; d.preferences.zz = 1; d.study_notes[0].content.zz = 'x'; });
  ok('importar: se descartan campos desconocidos en todas las listas', !JSON.stringify(store.parseBackup(everywhere)).includes('zz'));
  // contaminación de prototipos
  const poisoned = '{"app":"organizador-tareas","version":1,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}},"tasks":[{"id":"' + U1 + '","title":"t","status":"pending","created_at":"2026-12-01T00:00:00Z","__proto__":{"polluted3":true}}],"profile":{"__proto__":{"polluted4":true}}}';
  const pr = store.parseBackup(poisoned);
  ok('importar: no contamina Object.prototype', !({}).polluted && !({}).polluted2 && !({}).polluted3 && !({}).polluted4 && pr.tasks.length === 1 && !pr.tasks[0].polluted3);
}

// ---------- 11. Datos dañados, sin espacio, sin almacenamiento ----------
{
  await sampleData();
  const good = globalThis.localStorage.getItem(store.DATA_KEY);
  // dañados
  for (const [name, raw] of [['JSON roto', '{"version":1,'], ['versión nueva', JSON.stringify({ ...JSON.parse(good), version: 9 })], ['tarea mala', JSON.stringify({ ...JSON.parse(good), tasks: [{ id: 'x' }] })]]) {
    globalThis.localStorage.setItem(store.DATA_KEY, raw);
    const e1 = await fail_('GET', '/tasks');
    const e2 = await fail_('POST', '/tasks', { title: 'x' });
    ok(`datos dañados (${name}): lectura y escritura fallan con mensaje claro`, e1 && e2 && /no se pueden leer/.test(e1.message) && /No se modificó nada/.test(e1.message) && e1.status === 500);
    ok(`datos dañados (${name}): no se sobrescriben`, globalThis.localStorage.getItem(store.DATA_KEY) === raw);
    ok(`datos dañados (${name}): se puede descargar lo guardado y borrarlo`, store.readRaw() === raw && (store.wipeData(), globalThis.localStorage.getItem(store.DATA_KEY) === null));
  }
  // sin espacio (con los distintos errores que dan los navegadores)
  for (const style of ['chrome', 'name', 'code22', 'firefox', 'firefox-name', 'firefox-code']) {
    globalThis.localStorage = new FakeStorage(60000, style);
    for (let i = 0; i < 20; i++) await call('POST', '/tasks', { title: `t${i}`, description: 'd'.repeat(500) });
    const snapshot = globalThis.localStorage.getItem(store.DATA_KEY);
    let full = null;
    for (let i = 0; i < 100 && !full; i++) full = await fail_('POST', '/tasks', { title: `llena${i}`, description: 'x'.repeat(2000) });
    ok(`sin espacio (${style}): se avisa con mensaje claro y código 413`, full && full.status === 413 && /No hay espacio/.test(full.message), full?.message);
    const after = globalThis.localStorage.getItem(store.DATA_KEY);
    ok(`sin espacio (${style}): lo anterior queda intacto y legible`, JSON.parse(after).tasks.length >= 20 && store.readData().tasks.length === JSON.parse(after).tasks.length && after.length >= snapshot.length);
    ok(`sin espacio (${style}): el intento fallido no dejó la tarea a medias`, !store.readData().tasks.some((t) => t.title.startsWith('llena') && t.title === full?.title));
    const t0 = store.readData().tasks[0];
    ok(`sin espacio (${style}): eliminar sí cabe y libera lugar`, (await call('DELETE', `/tasks/${t0.id}`)) === null);
  }
  // almacenamiento no disponible
  const broken = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); }, removeItem() { throw new Error('bloqueado'); } };
  globalThis.localStorage = broken;
  const nb = await fail_('GET', '/tasks');
  ok('almacenamiento bloqueado: mensaje claro', nb && /no deja guardar datos/.test(nb.message));
  const nw = await fail_('POST', '/tasks', { title: 'x' });
  ok('almacenamiento bloqueado al guardar: mensaje claro', nw && /no deja guardar datos/.test(nw.message));
  reset();
}

// ---------- 11b. update(): todo o nada ----------
{
  await sampleData();
  const before = globalThis.localStorage.getItem(store.DATA_KEY);
  let threw = false;
  try { store.update((data) => { data.tasks.length = 0; data.profile.nickname = 'Roto'; throw new Error('falló a la mitad'); }); } catch { threw = true; }
  ok('update: si el cambio falla a la mitad, no se guarda nada', threw && globalThis.localStorage.getItem(store.DATA_KEY) === before);
  store.update((data) => { data.profile.nickname = 'Nuevo'; });
  ok('update: si todo sale bien, se guarda', store.readData().profile.nickname === 'Nuevo');
  reset();
}

// ---------- 12. Identificadores ----------
{
  const ids = new Set();
  for (let i = 0; i < 2000; i++) ids.add(store.newId());
  ok('newId: 2000 identificadores distintos con formato UUID', ids.size === 2000 && [...ids].every(rules.isUuid));
  const orig = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(crypto), 'randomUUID');
  Object.defineProperty(Object.getPrototypeOf(crypto), 'randomUUID', { value: undefined, configurable: true, writable: true });
  const fb = new Set();
  for (let i = 0; i < 500; i++) fb.add(store.newId());
  Object.defineProperty(Object.getPrototypeOf(crypto), 'randomUUID', orig);
  ok('newId sin randomUUID (página no segura): sigue dando UUID v4 válidos y distintos', fb.size === 500 && [...fb].every((x) => rules.isUuid(x) && x[14] === '4' && '89ab'.includes(x[19])));
}

console.log(`\n${pass} bien, ${fail} fallas`);
process.exit(fail ? 1 : 0);
