import { buildSchedule, scheduleFormValues, formatDeadline, isOverdue } from '../../client/js/ui.js';
const tz = process.env.TZ;
let pass = 0, fail = 0;
const eq = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log(ok ? 'ok   ' : 'FALLA', `[${tz}]`, label, ok ? '' : `\n   obtuvo ${JSON.stringify(got)}\n   quería ${JSON.stringify(want)}`); };

// --- buildSchedule: lo que se escribe → lo que se manda
const w = buildSchedule('2026-12-01', '', '2026-12-01T18:00').value;
eq('hora límite → end_at es instante ISO de las 18:00 locales', new Date(w.end_at).getTime(), new Date(2026, 11, 1, 18, 0).getTime());
eq('hora límite → due_date intacta y start_at null', [w.due_date, w.start_at], ['2026-12-01', null]);
const w2 = buildSchedule('2026-12-03', '2026-12-01T09:00', '2026-12-03T18:30').value;
eq('varios días', [new Date(w2.start_at).getTime(), new Date(w2.end_at).getTime()], [new Date(2026,11,1,9,0).getTime(), new Date(2026,11,3,18,30).getTime()]);
eq('solo fecha → sin horario', buildSchedule('2026-12-01', '', ''), { value: { due_date: '2026-12-01', start_at: null, end_at: null } });
eq('sin fecha → todo null', buildSchedule('', '', ''), { value: { due_date: null, start_at: null, end_at: null } });
eq('sin fecha con restos → todo null', buildSchedule('', '2026-12-01T09:00', '2026-12-01T18:00'), { value: { due_date: null, start_at: null, end_at: null } });
eq('Desde sin Hasta → error', Object.keys(buildSchedule('2026-12-01', '2026-12-01T09:00', '')), ['error']);
eq('Desde después de Hasta → error', Object.keys(buildSchedule('2026-12-01', '2026-12-01T19:00', '2026-12-01T18:00')), ['error']);
eq('Desde = Hasta → error', Object.keys(buildSchedule('2026-12-01', '2026-12-01T18:00', '2026-12-01T18:00')), ['error']);
eq('Desde con segundos no rompe', Object.keys(buildSchedule('2026-12-01', '2026-12-01T09:00:30', '2026-12-01T18:00')), ['value']);

// --- «Hasta» con día y hora: su día es la fecha límite (nunca se contradicen)
const w3 = buildSchedule('2026-12-01', '', '2026-12-05T20:15').value;
eq('«Hasta» de otro día → due_date es el día de «Hasta»', [w3.due_date, new Date(w3.end_at).getTime()], ['2026-12-05', new Date(2026, 11, 5, 20, 15).getTime()]);
const w4 = buildSchedule('2026-12-01', '2026-11-30T08:00', '2026-12-05T20:15').value;
eq('«Desde» y «Hasta» de días distintos a la fecha límite', [w4.due_date, new Date(w4.start_at).getTime()], ['2026-12-05', new Date(2026, 10, 30, 8, 0).getTime()]);
eq('«Hasta» de un día antes que «Desde» → error', Object.keys(buildSchedule('2026-12-01', '2026-12-03T09:00', '2026-12-02T18:00')), ['error']);

// --- ida y vuelta: lo guardado se vuelve a mostrar igual (clave para el autoguardado)
const saved = { due_date: '2026-12-03', start_at: w2.start_at.replace('Z', '+00:00'), end_at: w2.end_at.replace('Z', '+00:00') }; // PostgREST devuelve +00:00
eq('ida y vuelta', scheduleFormValues(saved), { date: '2026-12-03', from: '2026-12-01T09:00', to: '2026-12-03T18:30' });
eq('tarea vieja (solo fecha)', scheduleFormValues({ due_date: '2026-12-01', start_at: null, end_at: null }), { date: '2026-12-01', from: '', to: '' });
eq('tarea sin fecha', scheduleFormValues({ due_date: null, start_at: null, end_at: null }), { date: '', from: '', to: '' });
eq('ida y vuelta sin cambios → buildSchedule da lo mismo que se guardó',
   (() => { const f = scheduleFormValues(saved); return buildSchedule(f.date, f.from, f.to).value; })(),
   { due_date: '2026-12-03', start_at: w2.start_at, end_at: w2.end_at });

// --- vencida por hora
const task = (over) => ({ due_date: '2026-12-01', start_at: null, end_at: null, ...over });
const at = (h, m = 0, d = 1) => new Date(2026, 11, d, h, m);
const withEnd = task({ end_at: at(18).toISOString() });
eq('con hora límite: 17:59 no vencida', isOverdue(withEnd, at(17, 59)), false);
eq('con hora límite: justo a las 18:00 no vencida', isOverdue(withEnd, at(18, 0)), false);
eq('con hora límite: 18:01 vencida (mismo día)', isOverdue(withEnd, at(18, 1)), true);
const sched = task({ start_at: at(16).toISOString(), end_at: at(18).toISOString() });
eq('horario: antes de empezar no vencida', isOverdue(sched, at(15)), false);
eq('horario: durante no vencida', isOverdue(sched, at(17)), false);
eq('horario: después del fin vencida', isOverdue(sched, at(18, 1)), true);
const multi = task({ due_date: '2026-12-03', start_at: at(9, 0, 1).toISOString(), end_at: at(18, 0, 3).toISOString() });
eq('varios días: día 2 no vencida', isOverdue(multi, at(12, 0, 2)), false);
eq('varios días: día 3 después del fin vencida', isOverdue(multi, at(19, 0, 3)), true);
eq('solo fecha: el mismo día a las 23:59 no vencida', isOverdue(task(), at(23, 59)), false);
eq('solo fecha: al día siguiente 00:00 vencida', isOverdue(task(), at(0, 0, 2)), true);
eq('sin fecha: nunca vencida', isOverdue({ due_date: null, end_at: null }, at(12, 0, 20)), false);

// --- texto en la lista
const show = (t) => formatDeadline(t);
console.log('   ·', show(task()), '|', show(withEnd), '|', show(sched), '|', show(multi));
eq('solo fecha igual que antes', show(task()), new Date(2026, 11, 1).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }));
eq('sin fecha → vacío', show({ due_date: null }), '');
eq('horario del mismo día muestra el día una sola vez', (show(sched).match(/2026/g) ?? []).length, 1);
eq('varios días muestra los dos días', (show(multi).match(/2026/g) ?? []).length, 2);
console.log(`[${tz}] ${pass} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
