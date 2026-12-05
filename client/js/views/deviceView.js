import { h, toast } from '../ui.js';
import { FriendlyError, userMessage } from '../errors.js';
import { createNavMenu } from '../nav.js';
import { stopFocus } from '../focus.js';
import { isStoragePersisted } from '../local/mode.js';
import { MAX_BACKUP_BYTES, countsOf, exportBackup, parseBackup, readData, readRaw, replaceData, wipeData } from '../local/store.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const describe = (c) =>
  `${plural(c.tasks, 'tarea', 'tareas')}, ${plural(c.notes, 'nota', 'notas')}, ${plural(c.cards, 'tarjeta', 'tarjetas')} y ${plural(c.sessions, 'sesión de Pomodoro', 'sesiones de Pomodoro')}`;

const pad = (n) => String(n).padStart(2, '0');
function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Descarga un texto como archivo
function download(text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = h('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Pantalla de datos del modo sin cuenta: qué se guarda y dónde, copia de seguridad (exportar e
// importar) y borrar todo. Funciona aunque los datos guardados estén dañados (para poder borrarlos).
export async function buildDevice() {
  const persisted = await isStoragePersisted();
  const nav = createNavMenu();
  const content = h('div', { class: 'stack' });
  const el = h(
    'div',
    { class: 'view' },
    h('header', { class: 'topbar' }, h('h1', {}, 'Datos del dispositivo'), nav.el),
    content,
  );
  let importError = null; // mensaje de la última importación rechazada

  function protection() {
    if (persisted === true) return 'El navegador marcó estos datos como protegidos: no los borrará por falta de espacio.';
    if (persisted === false) {
      return 'El navegador podría borrar estos datos si necesita espacio o si pasan varios días sin abrir la app. Haz copias de seguridad.';
    }
    return null;
  }

  // ---------- Acciones ----------
  function onExport() {
    try {
      download(exportBackup(), `organizador-copia-${todayStamp()}.json`);
      toast('Copia descargada', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    }
  }

  // Descarga lo guardado sin interpretarlo (cuando está dañado y no se puede exportar de forma normal)
  function onExportRaw() {
    try {
      const raw = readRaw();
      if (raw === null) return;
      download(raw, `organizador-datos-sin-revisar-${todayStamp()}.json`);
    } catch (error) {
      toast(userMessage(error), 'error');
    }
  }

  async function onFile(event) {
    const input = event.currentTarget;
    const file = input.files[0];
    input.value = ''; // así se puede elegir el mismo archivo otra vez
    if (!file) return;
    importError = null;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new FriendlyError('Esa copia no se puede importar: el archivo es demasiado grande. No se cambió nada.');
      const incoming = parseBackup(await file.text());
      let now = 'nada';
      try {
        now = describe(countsOf(readData()));
      } catch {
        now = 'datos que no se pueden leer';
      }
      const ok = confirm(
        `Se reemplazarán los datos de este dispositivo (${now}) por los de la copia (${describe(countsOf(incoming))}). Lo que tienes ahora se perderá. ¿Continuar?`,
      );
      if (!ok) return;
      replaceData(incoming);
      stopFocus();
      toast('Copia importada', 'success');
    } catch (error) {
      importError = userMessage(error);
    }
    render();
  }

  function onWipe(counts) {
    const what = counts ? `Se eliminan tus ${describe(counts)}, tu perfil y tus preferencias.` : 'Se elimina todo lo guardado.';
    if (!confirm(`¿Borrar todos los datos de este dispositivo? ${what} Esta acción no se puede deshacer.`)) return;
    try {
      wipeData();
      stopFocus();
      importError = null;
      toast('Datos borrados de este dispositivo', 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    render();
  }

  // ---------- Pantalla ----------
  function render() {
    let counts = null;
    let unreadable = null;
    try {
      counts = countsOf(readData());
    } catch (error) {
      if (!(error instanceof FriendlyError)) throw error;
      unreadable = error.message;
    }

    const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: onFile });
    const protectionText = protection();

    content.replaceChildren(
      h(
        'section',
        { class: 'card stack', 'aria-label': 'Tus datos' },
        h('h2', {}, 'Estás usando la app sin cuenta'),
        h(
          'p',
          {},
          'Tus tareas, notas, tarjetas y sesiones de Pomodoro se guardan solo en este navegador de este dispositivo. No se suben a internet ni se sincronizan con otros aparatos.',
        ),
        h(
          'p',
          { class: 'muted' },
          'Si borras los datos del navegador, desinstalas la app o cambias de teléfono, se pierden. Si más adelante inicias sesión o creas una cuenta, estos datos se quedan aquí y no pasan a la cuenta.',
        ),
        unreadable
          ? h('p', { class: 'form-error', role: 'alert' }, unreadable)
          : h('p', { class: 'muted' }, `Ahora tienes ${describe(counts)}.`),
        protectionText && h('p', { class: 'muted small' }, protectionText),
      ),
      h(
        'section',
        { class: 'card stack', 'aria-label': 'Copia de seguridad' },
        h('h2', {}, 'Copia de seguridad'),
        h(
          'p',
          {},
          'Descarga un archivo con todo lo que tienes aquí y guárdalo en un lugar seguro: sirve para recuperar tus datos o pasarlos a otro dispositivo.',
        ),
        h(
          'div',
          { class: 'row' },
          unreadable
            ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: onExportRaw }, 'Descargar lo guardado sin revisar')
            : h('button', { type: 'button', class: 'btn btn-primary', onclick: onExport }, 'Exportar copia'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => fileInput.click() }, 'Importar copia'),
          fileInput,
        ),
        h('p', { class: 'muted small' }, 'Al importar, los datos actuales de este dispositivo se reemplazan por los del archivo.'),
        importError && h('p', { class: 'form-error', role: 'alert' }, importError),
      ),
      h(
        'section',
        { class: 'card stack', 'aria-label': 'Borrar datos' },
        h('h2', {}, 'Borrar datos'),
        h(
          'p',
          {},
          'Elimina todo lo guardado en este dispositivo: tareas, notas, tarjetas, sesiones, tu perfil y tus preferencias. No se puede deshacer; descarga antes una copia si la necesitas.',
        ),
        h('button', { type: 'button', class: 'btn btn-danger', onclick: () => onWipe(counts) }, 'Borrar los datos de este dispositivo'),
      ),
    );
  }

  render();
  return { el, cleanup: () => nav.destroy() };
}
