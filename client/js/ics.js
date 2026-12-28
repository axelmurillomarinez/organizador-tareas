// Archivo de calendario .ics (fase 13): una tarea o todas las pendientes, para abrirlo en Google Calendar, el calendario
// del celular o Outlook. Se arma en el dispositivo (sirve también sin cuenta). Sin pantalla ni dependencias.
// shortcut: es un archivo suelto, no una suscripción: si cambias la tarea después, el calendario no se entera
// (hay que bajar el archivo otra vez). Google Calendar ignora los recordatorios (VALARM) del archivo.

const pad = (n) => String(n).padStart(2, '0');
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const ymd = (iso) => iso.replaceAll('-', '');

function nextDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`;
}

// Texto de un campo: sin caracteres de control y con \ ; , y saltos de línea escapados (RFC 5545)
const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

// Cada línea mide como máximo 75 bytes; si es más larga se parte y la continuación empieza con un espacio.
// Se parte por letras enteras (nunca a la mitad de un carácter de varios bytes).
const encoder = new TextEncoder();
export function fold(line) {
  const parts = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74; // el espacio de continuación también cuenta
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function eventLines(task, stamp) {
  const lines = ['BEGIN:VEVENT', `UID:${task.id}@organizador-tareas`, `DTSTAMP:${stamp}`];
  let alarm;
  if (task.end_at) {
    const end = new Date(task.end_at);
    lines.push(`DTSTART:${utc(task.start_at ? new Date(task.start_at) : end)}`);
    if (task.start_at) lines.push(`DTEND:${utc(end)}`);
    alarm = '-PT1H';
  } else {
    lines.push(`DTSTART;VALUE=DATE:${ymd(task.due_date)}`, `DTEND;VALUE=DATE:${nextDay(task.due_date)}`);
    alarm = '-PT6H'; // un evento de día completo empieza a las 00:00: así avisa a las 18:00 del día anterior
  }
  lines.push(`SUMMARY:${esc(task.title)}`);
  if (task.description) lines.push(`DESCRIPTION:${esc(task.description)}`);
  lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(task.title)}`, `TRIGGER:${alarm}`, 'END:VALARM', 'END:VEVENT');
  return lines;
}

// tasks: tareas con fecha límite (due_date) y, si la tienen, start_at / end_at. Las que no tienen fecha se saltan.
// Devuelve { text, count } (text lleva CRLF entre líneas, como pide el formato).
export function buildIcs(tasks, now = new Date()) {
  const stamp = utc(now);
  const dated = tasks.filter((t) => t.due_date);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Organizador de tareas estudiantil//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Mis tareas'];
  for (const task of dated) lines.push(...eventLines(task, stamp));
  lines.push('END:VCALENDAR');
  return { text: `${lines.map(fold).join('\r\n')}\r\n`, count: dated.length };
}

// Nombre de archivo seguro a partir del título de una tarea
export const icsFileName = (title) => `${(String(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tarea').toLowerCase()}.ics`;
