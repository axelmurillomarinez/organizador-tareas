// Barra de «agregar rápido» (fase 13): de una frase como «Estudiar mate el viernes» saca el título y la fecha límite.
// Entiende: hoy, mañana, pasado mañana, días de la semana, «15 de enero», «15/01» (con año opcional) y «en 3 días»
// o «en 2 semanas». Sin dependencias ni pantalla, para poder probarlo solo.
// shortcut: no entiende horas ni materias («a las 5», «de mate»), solo el día; si hace falta, agregar un patrón más en PATTERNS.

const MONTHS = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
  noviembre: 11, diciembre: 12, ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sept: 9, sep: 9, oct: 10,
  nov: 11, dic: 12,
};
const WEEKDAYS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const noAccents = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Fecha real (31 de febrero no existe): devuelve Date o null
function realDate(year, month, day) {
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null;
}

// Sin año: la próxima vez que cae esa fecha (este año, o el que viene si ya pasó; el 29 de febrero espera al bisiesto)
function yearless(today, month, day) {
  for (let k = 0; k <= 4; k += 1) {
    const d = realDate(today.getFullYear() + k, month, day);
    if (d && d >= today) return d;
  }
  return null;
}

const fullYear = (text) => (text.length === 2 ? 2000 + Number(text) : Number(text));

// Cada patrón: regex (global) y qué fecha da una coincidencia (m) respecto de hoy (Date a medianoche)
const PATTERNS = [
  [/pasado\s+ma[ñn]ana/giu, (m, today) => addDays(today, 2)],
  [/ma[ñn]ana/giu, (m, today) => addDays(today, 1)],
  [/hoy/giu, (m, today) => today],
  [/(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)/giu, (m, today) => {
    const target = WEEKDAYS[noAccents(m[1])];
    return addDays(today, ((target - today.getDay() + 6) % 7) + 1); // el próximo, nunca hoy
  }],
  [/en\s+(\d{1,3})\s+(d[ií]as?|semanas?)/giu, (m, today) => {
    const n = Number(m[1]) * (noAccents(m[2]).startsWith('semana') ? 7 : 1);
    return n >= 1 && n <= 365 ? addDays(today, n) : null;
  }],
  [new RegExp(`(\\d{1,2})\\s+(?:de\\s+)?(${MONTH_RE})(?:\\s+(?:de\\s+)?(\\d{4}))?`, 'giu'), (m, today) =>
    m[3] ? realDate(Number(m[3]), MONTHS[noAccents(m[2])], Number(m[1])) : yearless(today, MONTHS[noAccents(m[2])], Number(m[1]))],
  [/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?/g, (m, today) =>
    m[3] ? realDate(fullYear(m[3]), Number(m[2]), Number(m[1])) : yearless(today, Number(m[2]), Number(m[1]))],
];

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

const isWord = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// Palabras que, justo antes de la fecha, son parte de la frase («para el viernes», «antes del lunes») y no del título
const LEAD = /(?:^|\s+)(?:(?:para|hasta|antes\s+de|antes\s+del)\s+)?(?:(?:el|la|este|esta|pr[oó]ximo|siguiente)\s+)*$/iu;

// text: lo que escribió la persona. now: ahora (para pruebas). Devuelve { title, due_date: 'AAAA-MM-DD' | null, matched }.
// matched es el pedazo de la frase que se tomó como fecha (para mostrarlo en la vista previa), o null.
export function parseQuick(text, now = new Date()) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const found = [];
  for (const [regex, toDate] of PATTERNS) {
    for (const m of raw.matchAll(regex)) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWord(raw[start - 1]) || isWord(raw[end])) continue;
      // «por la mañana» es un momento del día, no «mañana»
      if (/^ma[ñn]ana$/iu.test(m[0]) && /(?:^|\s)(?:la|las|de la|en la|por la)\s+$/iu.test(raw.slice(0, start))) continue;
      const date = toDate(m, today);
      if (date) found.push({ start, end, date });
    }
  }
  // Una coincidencia dentro de otra más larga («mañana» en «pasado mañana») no cuenta; entre las demás gana la última
  const best = found.filter((a) => !found.some((b) => b !== a && b.start <= a.start && b.end >= a.end && b.end - b.start > a.end - a.start)).sort((a, b) => b.start - a.start)[0];
  if (!best) return { title: raw, due_date: null, matched: null };
  const before = raw.slice(0, best.start).replace(LEAD, '');
  const title = `${before} ${raw.slice(best.end)}`.replace(/\s+/g, ' ').replace(/^[\s,;:.\-–]+|[\s,;:\-–]+$/gu, '').trim();
  return { title, due_date: iso(best.date), matched: raw.slice(best.start, best.end) };
}
