// Pruebas de la fase 5 (verificador): reglas del servidor = reglas del modo sin cuenta, lectura de evidencia,
// veredicto al completar, mini-prueba (quiz.js) y datos guardados con verified_at.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = (p) => pathToFileURL(p).href;
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; if (process.env.VERBOSE) console.log('ok   ', label); } else { fail++; console.log('FALLA', label, extra); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class FakeStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
globalThis.localStorage = new FakeStorage();

const C = `${ROOT}/client/js`, S = `${ROOT}/server/src`;
const rules = await import(url(`${C}/local/rules.js`));
const catalog = await import(url(`${C}/local/catalog.js`));
const store = await import(url(`${C}/local/store.js`));
const { localRequest } = await import(url(`${C}/local/api.js`));
const quiz = await import(url(`${C}/quiz.js`));
const srv = await import(url(`${S}/services/verifier.service.js`));
const srvTasks = await import(url(`${S}/services/tasks.service.js`));

let seedN = 987654;
const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------- 1. Constantes iguales ----------
for (const k of ['MIN_FOCUS_BLOCKS', 'MIN_CARDS', 'QUIZ_QUESTIONS', 'QUIZ_PASS']) ok(`constante ${k} igual en servidor y modo sin cuenta`, srv[k] === rules[k] && Number.isInteger(srv[k]), `${srv[k]} vs ${rules[k]}`);
ok('QUIZ_CLAIMS iguales', same(srv.QUIZ_CLAIMS, rules.QUIZ_CLAIMS));
ok('valores acordados: 1 bloque, 4 tarjetas, 3 preguntas, pasa con 2', srv.MIN_FOCUS_BLOCKS === 1 && srv.MIN_CARDS === 4 && srv.QUIZ_QUESTIONS === 3 && srv.QUIZ_PASS === 2);

// ---------- 2. evaluateEvidence: casos concretos ----------
{
  const e = srv.evaluateEvidence;
  ok('sin técnica: no aplica, lista', same(e(null), { applies: false, technique: null, ready: true, checks: [], quiz: null }));
  ok('técnica desconocida: no aplica', e('xyz').applies === false && e('xyz').technique === 'xyz');
  ok('técnica "constructor" (nombre heredado) no aplica', e('constructor').applies === false && e('toString').applies === false && e('__proto__').applies === false);
  ok('pomodoro 0 bloques: no lista', e('pomodoro', { focusBlocks: 0 }).ready === false);
  ok('pomodoro sin datos: no lista', e('pomodoro', {}).ready === false);
  ok('pomodoro 1 bloque: lista', e('pomodoro', { focusBlocks: 1 }).ready === true);
  ok('pomodoro etiqueta muestra cuántos tiene', e('pomodoro', { focusBlocks: 0 }).checks[0].label === 'Al menos 1 bloque de enfoque guardado (tienes 0)');
  ok('cornell vacío: no lista (2 pruebas falsas)', e('cornell', { note: { cues: '', notes: '', summary: '' } }).checks.every((c) => !c.ok));
  ok('cornell sin nota: no lista', e('cornell', { note: null }).ready === false);
  ok('cornell solo apuntes: no lista', e('cornell', { note: { notes: 'x', summary: '' } }).ready === false);
  ok('cornell apuntes y resumen: lista (las pistas son opcionales)', e('cornell', { note: { cues: '', notes: 'x', summary: 'y' } }).ready === true);
  ok('cornell solo espacios no cuenta', e('cornell', { note: { notes: '   \n ', summary: 'y' } }).ready === false);
  ok('cornell texto no string no cuenta', e('cornell', { note: { notes: 5, summary: 'y' } }).ready === false);
  ok('feynman explicación y simplificada: lista (lagunas opcionales)', e('feynman', { note: { explanation: 'a', gaps: '', simplified: 'b' } }).ready === true);
  ok('feynman sin simplificada: no lista', e('feynman', { note: { explanation: 'a', simplified: '' } }).ready === false);
  ok('active_recall 3 tarjetas: no lista', e('active_recall', { cards: 3 }).ready === false);
  ok('active_recall 4 tarjetas: lista', e('active_recall', { cards: 4 }).ready === true);
  ok('active_recall trae la mini-prueba', same(e('active_recall', { cards: 4 }).quiz, { questions: 3, pass: 2, min_cards: 4 }));
  ok('las demás técnicas no traen mini-prueba', ['pomodoro', 'cornell', 'feynman'].every((c) => e(c, {}).quiz === null));
  ok('cada check tiene key, label y ok', ['pomodoro', 'cornell', 'feynman', 'active_recall'].every((c) => e(c, {}).checks.every((k) => typeof k.key === 'string' && typeof k.label === 'string' && typeof k.ok === 'boolean')));
}

// ---------- 3. isVerified y parseQuizClaim ----------
{
  const V = (code, evidence) => srv.evaluateEvidence(code, evidence);
  ok('no aplica → no verificada', srv.isVerified(V(null), 'passed') === false);
  ok('pomodoro listo → verificada (sin quiz)', srv.isVerified(V('pomodoro', { focusBlocks: 1 }), null) === true);
  ok('pomodoro listo ignora quiz "failed"', srv.isVerified(V('pomodoro', { focusBlocks: 1 }), 'failed') === true);
  ok('pomodoro no listo → no verificada, aunque diga passed', srv.isVerified(V('pomodoro', {}), 'passed') === false);
  ok('active_recall listo sin quiz → no', srv.isVerified(V('active_recall', { cards: 4 }), null) === false);
  ok('active_recall listo + failed → no', srv.isVerified(V('active_recall', { cards: 4 }), 'failed') === false);
  ok('active_recall listo + passed → sí', srv.isVerified(V('active_recall', { cards: 4 }), 'passed') === true);
  ok('active_recall listo + none → sí (solo contar tarjetas)', srv.isVerified(V('active_recall', { cards: 4 }), 'none') === true);
  ok('active_recall NO listo + passed → no (la evidencia manda)', srv.isVerified(V('active_recall', { cards: 3 }), 'passed') === false);
  ok('parseQuizClaim: ausente → null', srv.parseQuizClaim({}) === null && srv.parseQuizClaim(undefined) === null && srv.parseQuizClaim(null) === null && srv.parseQuizClaim({ quiz: null }) === null);
  ok('parseQuizClaim: válidos', ['passed', 'none', 'failed'].every((q) => srv.parseQuizClaim({ quiz: q }) === q));
  for (const bad of ['x', '', 'PASSED', 5, true, [], {}, 'passed ']) {
    let status = null; try { srv.parseQuizClaim({ quiz: bad }); } catch (e) { status = e.status; }
    ok(`parseQuizClaim rechaza ${JSON.stringify(bad)} con 400`, status === 400);
  }
  ok('parseQuizClaim ignora cuerpos raros', srv.parseQuizClaim([]) === null && srv.parseQuizClaim('quiz') === null && srv.parseQuizClaim(7) === null);
}

// ---------- 4. Servidor con base simulada = modo sin cuenta (muchos casos) ----------
function fakeDb(state) {
  return {
    from(table) {
      const q = { filters: [], op: 'select', payload: null, one: null };
      const b = {
        select() { return b; },
        update(payload) { q.op = 'update'; q.payload = payload; return b; },
        eq(col, val) { q.filters.push([col, val]); return b; },
        single() { q.one = 'single'; return b; },
        maybeSingle() { q.one = 'maybe'; return b; },
        then(res, rej) { return Promise.resolve(run()).then(res, rej); },
      };
      function run() {
        let rows = (state[table] ?? []).filter((r) => q.filters.every(([c, v]) => r[c] === v));
        if (q.op === 'update') { rows.forEach((r) => Object.assign(r, q.payload)); state.updates.push({ table, payload: q.payload }); }
        rows = rows.map((r) => ({ ...r }));
        if (q.one === 'single') return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
        if (q.one === 'maybe') return { data: rows[0] ?? null, error: null };
        return { data: rows, error: null };
      }
      return b;
    },
  };
}

const TEXTS = ['', '   ', 'algo', ' x ', '\n', 'texto largo de apuntes'];
function scenario() {
  const techId = pick([null, 1, 2, 3, 4]);
  const taskId = UUID(1);
  const sessions = [], cards = [];
  const nSessions = Math.floor(rnd() * 4);
  for (let i = 0; i < nSessions; i++) sessions.push({ id: UUID(100 + i), task_id: taskId, kind: pick(['focus', 'break']), duration_min: 25, started_at: '2026-12-01T10:00:00.000Z', finished_at: null });
  const nCards = Math.floor(rnd() * 8);
  for (let i = 0; i < nCards; i++) cards.push({ id: UUID(200 + i), task_id: taskId, question: `p${i}`, answer: `r${i}`, created_at: '2026-12-01T10:00:00.000Z' });
  const noteShape = techId === 2 ? ['cues', 'notes', 'summary'] : techId === 3 ? ['explanation', 'gaps', 'simplified'] : null;
  const notes = [];
  if (noteShape && rnd() < 0.85) notes.push({ task_id: taskId, technique_id: techId, content: Object.fromEntries(noteShape.map((k) => [k, pick(TEXTS)])), updated_at: '2026-12-01T10:00:00.000Z' });
  // notas de otra técnica (deben ignorarse)
  if (rnd() < 0.2) notes.push({ task_id: taskId, technique_id: techId === 2 ? 3 : 2, content: { cues: 'a', notes: 'a', summary: 'a', explanation: 'a', gaps: 'a', simplified: 'a' }, updated_at: '2026-12-01T10:00:00.000Z' });
  const status = pick(['pending', 'in_progress', 'completed']);
  const task = { id: taskId, title: 'T', description: null, due_date: null, start_at: null, end_at: null, status, technique_id: techId, difficulty: null, completed_at: status === 'completed' ? '2026-12-01T11:00:00.000Z' : null, verified_at: status === 'completed' && rnd() < 0.5 ? '2026-12-01T11:00:00.000Z' : null, created_at: '2026-12-01T09:00:00.000Z' };
  return { task, sessions, cards, notes };
}
const toLocalDoc = (s) => ({ version: 1, tasks: [s.task], pomodoro_sessions: s.sessions, study_notes: s.notes, recall_cards: s.cards, preferences: { task_view: null, difficulty_order: null }, profile: { nickname: null, avatar: null } });
const toServerState = (s) => ({
  tasks: [{ ...s.task }],
  study_techniques: catalog.TECHNIQUES.map(({ id, code }) => ({ id, code })),
  pomodoro_sessions: s.sessions.map((x) => ({ ...x })),
  study_notes: s.notes.map((x) => ({ ...x })),
  recall_cards: s.cards.map((x) => ({ ...x })),
  updates: [],
});
const outcome = async (fn) => { try { return { ok: await fn() }; } catch (e) { return { status: e.status, message: e.message }; } };

let compared = 0, verifiedSeen = 0, unverifiedSeen = 0, appliesSeen = 0;
const CLAIMS = [undefined, null, 'passed', 'none', 'failed', 'x', 5];
for (let n = 0; n < 1500; n++) {
  const s = scenario();
  const claim = pick(CLAIMS);
  const body = claim === undefined ? {} : { quiz: claim };

  // GET verification
  localStorage.setItem(store.DATA_KEY ?? 'organizador:local:data', JSON.stringify(toLocalDoc(s)));
  const state = toServerState(s);
  const srvV = await srv.getVerification(fakeDb(state), s.task.id);
  const locV = await localRequest('GET', `/tasks/${s.task.id}/verification`);
  if (!same(srvV, locV)) { ok(`verificación igual (caso ${n})`, false, JSON.stringify({ srvV, locV, s })); break; }
  compared++;
  if (srvV.applies) appliesSeen++;

  // POST complete con el aviso de la mini-prueba
  const srvR = await outcome(async () => {
    const verified = await srv.verdictForComplete(fakeDb(state), s.task.id, body);
    await srvTasks.completeTask(fakeDb(state), s.task.id, { verified });
    return verified;
  });
  const locR = await outcome(async () => {
    const r = await localRequest('POST', `/tasks/${s.task.id}/complete`, body);
    return r.task.verified_at != null;
  });
  // en el servidor la base decide si se conserva el verified_at anterior; aquí se compara el pedido "verificada"
  if (srvR.status !== undefined || locR.status !== undefined) {
    if (!(srvR.status === locR.status && srvR.message === locR.message)) { ok(`error igual al completar (caso ${n})`, false, JSON.stringify({ srvR, locR, body })); break; }
  } else {
    const alreadyDone = s.task.status === 'completed';
    const locTask = await localRequest('GET', `/tasks/${s.task.id}`);
    // Tarea que ya estaba completada: se conserva lo anterior (como el disparador); si no, local == lo que pidió el servidor
    const expected = alreadyDone ? s.task.verified_at != null : srvR.ok;
    if (locTask.verified_at != null !== expected) { ok(`verified_at igual al completar (caso ${n})`, false, JSON.stringify({ srvR, locTask, s, body })); break; }
    if (!alreadyDone) { if (srvR.ok) verifiedSeen++; else unverifiedSeen++; }
    const upd = state.updates.at(-1).payload;
    if (!(upd.status === 'completed' && (srvR.ok ? typeof upd.verified_at === 'string' : upd.verified_at === null))) { ok(`servidor pide verified_at correcto (caso ${n})`, false, JSON.stringify(upd)); break; }
  }
}
ok(`servidor = modo sin cuenta en ${compared} casos al azar`, compared === 1500, `solo ${compared}`);
ok('el corpus incluyó casos verificados, sin verificar y con técnica', verifiedSeen > 100 && unverifiedSeen > 100 && appliesSeen > 500, JSON.stringify({ verifiedSeen, unverifiedSeen, appliesSeen }));

{
  const state = toServerState(scenario());
  state.tasks = [];
  let st = null; try { await srv.verdictForComplete(fakeDb(state), UUID(999), { quiz: 'zzz' }); } catch (e) { st = e.status; }
  ok('servidor: quiz inválido en una tarea que no existe → 400 (se valida primero)', st === 400, String(st));
  st = null; try { await srv.verdictForComplete(fakeDb(state), UUID(999), { quiz: 'passed' }); } catch (e) { st = e.status; }
  ok('servidor: quiz válido en una tarea que no existe → 404', st === 404, String(st));
}

// ---------- 5. Reglas de verified_at al cambiar de estado (copia del disparador) ----------
{
  const NOW = '2030-01-01T00:00:00.000Z', OLD = '2026-01-01T00:00:00.000Z';
  const f = rules.nextVerifiedAt;
  ok('pendiente/en progreso → null siempre', f({ status: 'pending', verified_at: null }, 'pending', true, NOW) === null && f({ status: 'completed', verified_at: OLD }, 'in_progress', true, NOW) === null);
  ok('reabrir limpia', f({ status: 'completed', verified_at: OLD }, 'pending', false, NOW) === null);
  ok('crear ya completada → null aunque pidan verificar', f(null, 'completed', true, NOW) === null);
  ok('completar cumpliendo → ahora', f({ status: 'pending', verified_at: null }, 'completed', true, NOW) === NOW);
  ok('completar sin cumplir → null', f({ status: 'pending', verified_at: null }, 'completed', false, NOW) === null);
  ok('ya completada verificada: se conserva', f({ status: 'completed', verified_at: OLD }, 'completed', false, NOW) === OLD && f({ status: 'completed', verified_at: OLD }, 'completed', true, NOW) === OLD);
  ok('ya completada sin verificar: no se puede verificar después', f({ status: 'completed', verified_at: null }, 'completed', true, NOW) === null);
  ok('ya completada de una copia antigua (sin campo): null', f({ status: 'completed' }, 'completed', true, NOW) === null);
  ok('taskRowProblem: verified_at en tarea pendiente es inválido', rules.taskRowProblem({ status: 'pending', verified_at: OLD, technique_id: null }) === 'Datos inválidos');
  ok('taskRowProblem: verified_at en completada es válido', rules.taskRowProblem({ status: 'completed', verified_at: OLD, technique_id: null }) === null);
  ok('taskRowProblem: sin verified_at sigue válido', rules.taskRowProblem({ status: 'pending', technique_id: null }) === null);
}

// ---------- 6. Flujo completo en el modo sin cuenta ----------
{
  localStorage.removeItem('organizador:local:data');
  const t = await localRequest('POST', '/tasks', { title: 'Estudiar', technique_id: 4 });
  ok('tarea nueva trae verified_at null', t.verified_at === null && 'verified_at' in t);
  let v = await localRequest('GET', `/tasks/${t.id}/verification`);
  ok('Active Recall sin tarjetas: no lista', v.applies && !v.ready && v.checks[0].label === 'Al menos 4 tarjetas (tienes 0)');
  for (let i = 0; i < 3; i++) await localRequest('POST', `/tasks/${t.id}/cards`, { question: `p${i}`, answer: `r${i}` });
  v = await localRequest('GET', `/tasks/${t.id}/verification`);
  ok('3 tarjetas: sigue sin estar lista (tienes 3)', !v.ready && v.checks[0].label.endsWith('(tienes 3)'));
  await localRequest('POST', `/tasks/${t.id}/cards`, { question: 'p3', answer: 'r3' });
  v = await localRequest('GET', `/tasks/${t.id}/verification`);
  ok('4 tarjetas: lista y con mini-prueba', v.ready && v.quiz.questions === 3);
  const sinQuiz = await localRequest('POST', `/tasks/${t.id}/complete`, {});
  ok('completar sin avisar de la mini-prueba: queda sin verificar', sinQuiz.task.status === 'completed' && sinQuiz.task.verified_at === null);
  const again = await localRequest('POST', `/tasks/${t.id}/complete`, { quiz: 'passed' });
  ok('completar otra vez con passed NO la verifica después (ya estaba completada)', again.task.verified_at === null);
  await localRequest('PATCH', `/tasks/${t.id}`, { status: 'pending' });
  const ver = await localRequest('POST', `/tasks/${t.id}/complete`, { quiz: 'passed' });
  ok('reabierta y completada con passed: verificada', typeof ver.task.verified_at === 'string' && ver.task.completed_at === ver.task.verified_at);
  ok('el rango cuenta igual tareas verificadas y no verificadas', ver.progress.completed_tasks === 1);
  const reopened = await localRequest('PATCH', `/tasks/${t.id}`, { status: 'in_progress' });
  ok('reabrir limpia verified_at y completed_at', reopened.verified_at === null && reopened.completed_at === null);
  const patchTry = await localRequest('PATCH', `/tasks/${t.id}`, { verified_at: '2026-12-01T00:00:00.000Z', title: 'Nuevo título' }).catch((e) => e);
  ok('PATCH no puede fijar verified_at', patchTry.verified_at === null && patchTry.title === 'Nuevo título');
  const patchDone = await localRequest('PATCH', `/tasks/${t.id}`, { status: 'completed' });
  ok('PATCH status completed no verifica', patchDone.status === 'completed' && patchDone.verified_at === null);
  const bad = await localRequest('POST', `/tasks/${t.id}/complete`, { quiz: 'zzz' }).catch((e) => e);
  ok('quiz inválido → 400 con mensaje', bad.status === 400 && bad.message === 'quiz debe ser uno de: passed, none, failed', bad.message);
  const ghostBad = await localRequest('POST', `/tasks/${UUID(999)}/complete`, { quiz: 'zzz' }).catch((e) => e);
  ok('quiz inválido en una tarea que no existe: gana el 400 (se valida primero)', ghostBad.status === 400, JSON.stringify(ghostBad));
  const ghostOk = await localRequest('POST', `/tasks/${UUID(999)}/complete`, { quiz: 'passed' }).catch((e) => e);
  ok('quiz válido en una tarea que no existe: 404', ghostOk.status === 404, JSON.stringify(ghostOk));
  const bornDone = await localRequest('POST', '/tasks', { title: 'Nace completada', technique_id: 1, status: 'completed' });
  ok('crear una tarea ya completada: verified_at queda en null', bornDone.status === 'completed' && bornDone.verified_at === null, JSON.stringify(bornDone));
  const nf = await localRequest('GET', `/tasks/${UUID(999)}/verification`).catch((e) => e);
  ok('verification de una tarea que no existe → 404', nf.status === 404);
  const bid = await localRequest('GET', '/tasks/abc/verification').catch((e) => e);
  ok('verification con id malformado → 400', bid.status === 400);
  const noTech = await localRequest('POST', '/tasks', { title: 'Sin técnica' });
  const nv = await localRequest('GET', `/tasks/${noTech.id}/verification`);
  ok('sin técnica: no aplica', nv.applies === false && nv.ready === true);
  const nc = await localRequest('POST', `/tasks/${noTech.id}/complete`, { quiz: 'passed' });
  ok('sin técnica se completa y queda sin verificar', nc.task.status === 'completed' && nc.task.verified_at === null);
  const pom = await localRequest('POST', '/tasks', { title: 'Pomodoro', technique_id: 1 });
  await localRequest('POST', `/tasks/${pom.id}/pomodoro`, { kind: 'break', duration_min: 5 });
  ok('un descanso no cuenta como bloque de enfoque', (await localRequest('GET', `/tasks/${pom.id}/verification`)).ready === false);
  await localRequest('POST', `/tasks/${pom.id}/pomodoro`, { kind: 'focus', duration_min: 25 });
  ok('un bloque de enfoque basta', (await localRequest('GET', `/tasks/${pom.id}/verification`)).ready === true);
  const pc = await localRequest('POST', `/tasks/${pom.id}/complete`);
  ok('Pomodoro con evidencia: verificada sin pedir mini-prueba', typeof pc.task.verified_at === 'string');
  const cor = await localRequest('POST', '/tasks', { title: 'Cornell', technique_id: 2 });
  await localRequest('PUT', `/tasks/${cor.id}/notes`, { content: { cues: '', notes: 'algo', summary: '' } });
  ok('Cornell sin resumen: no lista', (await localRequest('GET', `/tasks/${cor.id}/verification`)).ready === false);
  await localRequest('PUT', `/tasks/${cor.id}/notes`, { content: { cues: '', notes: 'algo', summary: 'resumen' } });
  ok('Cornell con apuntes y resumen: lista', (await localRequest('GET', `/tasks/${cor.id}/verification`)).ready === true);
  const delT = await localRequest('DELETE', `/tasks/${cor.id}`);
  ok('borrar la tarea sigue funcionando', delT === null);
}

// ---------- 7. Datos guardados: copias antiguas y verified_at ----------
{
  const base = { version: 1, tasks: [], pomodoro_sessions: [], study_notes: [], recall_cards: [], preferences: { task_view: null, difficulty_order: null }, profile: { nickname: null, avatar: null } };
  const task = (extra = {}) => ({ id: UUID(5), title: 'x', description: null, due_date: null, start_at: null, end_at: null, status: 'completed', technique_id: null, difficulty: null, completed_at: '2026-12-01T11:00:00.000Z', created_at: '2026-12-01T09:00:00.000Z', ...extra });
  const parse = (doc) => { try { return { data: store.parseBackup(JSON.stringify({ app: 'organizador-tareas', exported_at: '2026-12-05T00:00:00.000Z', ...doc })) }; } catch (e) { return { error: e.message }; } };
  const old = parse({ ...base, tasks: [task()] });
  ok('copia antigua (sin verified_at) se lee y queda en null', old.data?.tasks[0].verified_at === null, old.error);
  const v = parse({ ...base, tasks: [task({ verified_at: '2026-12-01T11:00:00.000Z' })] });
  ok('completada y verificada se lee', v.data?.tasks[0].verified_at === '2026-12-01T11:00:00.000Z', v.error);
  const pend = parse({ ...base, tasks: [task({ status: 'pending', completed_at: null, verified_at: '2026-12-01T11:00:00.000Z' })] });
  ok('pendiente con verified_at se rechaza', pend.error && /verificada pero no completada/.test(pend.error), pend.error);
  const badDate = parse({ ...base, tasks: [task({ verified_at: 'ayer' })] });
  ok('verified_at con fecha inválida se rechaza', !!badDate.error, JSON.stringify(badDate));
  const badType = parse({ ...base, tasks: [task({ verified_at: 5 })] });
  ok('verified_at numérico se rechaza', !!badType.error);
  const nul = parse({ ...base, tasks: [task({ verified_at: null })] });
  ok('verified_at null explícito se lee', nul.data?.tasks[0].verified_at === null);
  const extra = parse({ ...base, tasks: [task({ verified_at: null, zz: 1 })] });
  ok('campos desconocidos se siguen descartando', extra.data && !('zz' in extra.data.tasks[0]));
  // Ida y vuelta por la copia de seguridad
  localStorage.setItem('organizador:local:data', JSON.stringify({ ...base, tasks: [task({ verified_at: '2026-12-01T11:00:00.000Z' })] }));
  const file = store.exportBackup();
  const back = store.parseBackup(typeof file === 'string' ? file : JSON.stringify(file));
  ok('la copia de seguridad conserva verified_at', back.tasks[0].verified_at === '2026-12-01T11:00:00.000Z');
}

// ---------- 8. Mini-prueba (quiz.js) ----------
{
  const mk = (pairs) => pairs.map(([q, a], i) => ({ id: UUID(300 + i), question: q, answer: a }));
  const cards = mk([['p1', 'uno'], ['p2', 'dos'], ['p3', 'tres'], ['p4', 'cuatro'], ['p5', 'cinco']]);
  let allGood = true, runs = 0;
  for (let i = 0; i < 400; i++) {
    const quizzes = quiz.buildChoiceQuiz(cards, 3, rnd);
    runs++;
    const okShape = quizzes && quizzes.length === 3
      && new Set(quizzes.map((x) => x.card_id)).size === 3
      && quizzes.every((x) => x.options.length === 4 && new Set(x.options).size === 4 && x.options[x.correct] === cards.find((c) => c.id === x.card_id).answer
        && x.question === cards.find((c) => c.id === x.card_id).question
        && x.options.every((o) => cards.some((c) => c.answer === o)));
    if (!okShape) { allGood = false; break; }
  }
  ok(`opción múltiple: 3 preguntas distintas, 4 opciones distintas y la correcta en su lugar (${runs} sorteos)`, allGood);
  ok('menos de 4 respuestas distintas → null', quiz.buildChoiceQuiz(cards.slice(0, 3), 3, rnd) === null);
  ok('4 tarjetas con la misma respuesta → null', quiz.buildChoiceQuiz(mk([['a', 'x'], ['b', 'x'], ['c', 'x'], ['d', 'x']]), 3, rnd) === null);
  ok('respuestas iguales salvo espacios y mayúsculas cuentan como una', quiz.buildChoiceQuiz(mk([['a', 'Hola'], ['b', ' hola '], ['c', 'HOLA'], ['d', 'adiós'], ['e', 'otra']]), 3, rnd) === null);
  const dup = quiz.buildChoiceQuiz(mk([['a', 'x'], ['b', 'x'], ['c', 'y'], ['d', 'z'], ['e', 'w'], ['f', 'v']]), 3, rnd);
  ok('con respuestas repetidas aun así 4 opciones distintas y preguntas con correctas distintas', dup && dup.every((x) => new Set(x.options.map((o) => o.trim().toLowerCase())).size === 4) && new Set(dup.map((x) => x.options[x.correct])).size === 3);
  const posSeen = new Set(); for (let i = 0; i < 300; i++) for (const x of quiz.buildChoiceQuiz(cards, 3, rnd)) posSeen.add(x.correct);
  ok('la respuesta correcta cae en las 4 posiciones (se mezclan las opciones)', posSeen.size === 4, [...posSeen].join(','));
  let dupBad = 0; const dupCards = mk([['a', 'x'], ['b', 'x'], ['c', 'y'], ['d', 'z'], ['e', 'w'], ['f', 'v']]);
  for (let i = 0; i < 300; i++) { const q = quiz.buildChoiceQuiz(dupCards, 3, rnd); if (new Set(q.map((x) => x.options[x.correct])).size !== 3) dupBad++; }
  ok('300 sorteos con respuestas repetidas: nunca dos preguntas con la misma correcta', dupBad === 0, String(dupBad));
  ok('pedir más preguntas que respuestas distintas → null', quiz.buildChoiceQuiz(mk([['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']]), 5, rnd) === null);
  ok('con 4 respuestas distintas y 4 preguntas sí se arma', quiz.buildChoiceQuiz(mk([['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']]), 4, rnd)?.length === 4);
  const nonMutating = [...cards]; quiz.buildChoiceQuiz(cards, 3, rnd); quiz.pickCards(cards, 3, rnd);
  ok('no modifica la lista de tarjetas', same(nonMutating, cards));
  const picked = quiz.pickCards(cards, 3, rnd);
  ok('pickCards: 3 tarjetas distintas de la lista', picked.length === 3 && new Set(picked.map((c) => c.id)).size === 3 && picked.every((c) => cards.includes(c)));
  ok('pickCards con menos tarjetas que preguntas devuelve las que hay', quiz.pickCards(cards.slice(0, 2), 3, rnd).length === 2);
  ok('shuffle conserva los elementos', same([...quiz.shuffle([1, 2, 3, 4, 5], rnd)].sort(), [1, 2, 3, 4, 5]));
  ok('rng fijo da resultado fijo', same(quiz.buildChoiceQuiz(cards, 3, () => 0.3), quiz.buildChoiceQuiz(cards, 3, () => 0.3)));
  const fixed0 = quiz.buildChoiceQuiz(cards, 3, () => 0), fixed99 = quiz.buildChoiceQuiz(cards, 3, () => 0.999999);
  ok('rng extremos (0 y casi 1) no rompen', fixed0 && fixed99 && fixed0.every((x) => x.options.length === 4) && fixed99.every((x) => x.options.length === 4));
  ok('passedQuiz: pasa con 2 de 3, no con 1', quiz.passedQuiz(2, 2) && quiz.passedQuiz(3, 2) && !quiz.passedQuiz(1, 2) && !quiz.passedQuiz(0, 2));
  ok('textos con HTML se devuelven tal cual (se pintan con h(), nunca innerHTML)', quiz.buildChoiceQuiz(mk([['<b>q</b>', '<img src=x>'], ['b', 'b'], ['c', 'c'], ['d', 'd']]), 3, rnd).every((x) => x.options.every((o) => typeof o === 'string')));
}

console.log(`\n${pass} bien, ${fail} fallas`);
process.exit(fail ? 1 : 0);
