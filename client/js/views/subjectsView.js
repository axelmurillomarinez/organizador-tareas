import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast, STATUS_LABELS } from '../ui.js';
import { createNavMenu, homeHref, homeLabel } from '../nav.js';
import { openDialog } from '../onlineDialogs.js';
import { buildPhotoGallery, MAX_PHOTOS } from '../photos.js';
import { buildQuizSection } from '../quizUi.js';

// «Mis materias» (fase 12, solo con cuenta): materias personales a las que ligas tareas, cuestionarios y fotos de apuntes
// y temarios. Nadie más las ve. Las clases de un maestro se muestran aparte («Mis clases») y viven en Grupos.
export const SUBJECT_MAX = 40; // mismo tope que db/schema.sql (subjects.name)
const MAX_SUBJECTS = 20;

// Pide un nombre de materia. onSave(nombre) guarda y devuelve algo, o lanza un error (se muestra y la ventana sigue abierta).
function askSubjectName({ title, initial = '', action, onSave }) {
  return openDialog({
    title,
    build: (close) => {
      const input = h('input', { type: 'text', maxlength: SUBJECT_MAX, value: initial, autocomplete: 'off', placeholder: 'Ej. Matemáticas', 'aria-label': 'Nombre de la materia' });
      const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
      const save = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, action);
      async function submit(event) {
        event.preventDefault();
        if (!input.value.trim()) return;
        save.disabled = true;
        error.hidden = true;
        try {
          close(await onSave(input.value));
        } catch (err) {
          error.textContent = userMessage(err);
          error.hidden = false;
          save.disabled = false;
        }
      }
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        input,
        error,
        save,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}

const topbar = (nav, back, label) => h('header', { class: 'topbar' }, h('a', { class: 'back', href: back }, label), nav.el);

// ---------- Lista ----------
export async function buildSubjects() {
  const [subjects0, tasks, groups] = await Promise.all([api.get('/subjects'), api.get('/tasks'), api.get('/groups').catch(() => [])]);
  let subjects = subjects0;
  const count = (id) => tasks.filter((t) => t.subject_id === id).length;
  const list = h('div', { class: 'stack' });

  function draw() {
    list.replaceChildren(
      subjects.length === 0
        ? h('p', { class: 'muted' }, 'Aún no tienes materias. Crea la primera.')
        : h(
            'ul',
            { class: 'people' },
            subjects.map((s) =>
              h(
                'li',
                { class: 'person-item' },
                h('div', { class: 'stack' }, h('strong', {}, s.name), h('span', { class: 'muted small' }, `${count(s.id)} ${count(s.id) === 1 ? 'tarea' : 'tareas'}`)),
                h('div', { class: 'person-actions' }, h('a', { class: 'btn btn-primary', href: `#/subjects/${s.id}`, 'aria-label': `Abrir ${s.name}` }, 'Abrir')),
              ),
            ),
          ),
    );
  }

  const add = h('button', { type: 'button', class: 'btn btn-primary', onclick: onAdd }, 'Nueva materia');
  async function onAdd() {
    if (subjects.length >= MAX_SUBJECTS) {
      toast(`Puedes tener hasta ${MAX_SUBJECTS} materias.`, 'error');
      return;
    }
    const created = await askSubjectName({ title: 'Nueva materia', action: 'Crear materia', onSave: (name) => api.post('/subjects', { name }) });
    if (!created) return;
    subjects = await api.get('/subjects');
    toast('Materia creada', 'success');
    draw();
  }

  const classes = groups.filter((g) => g.is_class);
  const nav = createNavMenu();
  draw();
  return {
    el: h(
      'div',
      { class: 'view' },
      topbar(nav, homeHref(), homeLabel()),
      h('h1', {}, 'Mis materias'),
      h('section', { class: 'card stack', 'aria-label': 'Mis materias' }, h('p', { class: 'muted small' }, 'Tus materias son solo tuyas. Liga tareas, cuestionarios y fotos de apuntes a cada una.'), h('div', { class: 'row' }, add), list),
      h(
        'section',
        { class: 'card stack', 'aria-label': 'Mis clases' },
        h('h2', {}, 'Mis clases'),
        classes.length === 0
          ? h('p', { class: 'muted' }, 'No estás en ninguna clase. Entra con el código que te dé tu maestro en «Grupos».')
          : h('ul', { class: 'people' }, classes.map((g) => h('li', { class: 'person-item' }, h('div', { class: 'stack' }, h('strong', {}, g.name), h('span', { class: 'chip' }, g.is_creator ? 'Maestro' : 'Alumno')), h('div', { class: 'person-actions' }, h('a', { class: 'btn btn-primary', href: '#/friends/groups', 'aria-label': `Abrir la clase ${g.name}` }, 'Abrir'))))),
        h('p', { class: 'muted small' }, 'Los cuestionarios y las fotos del temario de cada clase están en «Grupos».'),
      ),
    ),
    cleanup: () => nav.destroy(),
  };
}

// ---------- Una materia ----------
export async function buildSubject(id) {
  const [subjects, tasks] = await Promise.all([api.get('/subjects'), api.get('/tasks')]);
  const subject = subjects.find((s) => s.id === id);
  if (!subject) throw new Error('No se encontró esa materia. Puede que ya se haya borrado.');
  const nameEl = h('h1', {}, subject.name);

  async function onRename() {
    const renamed = await askSubjectName({ title: 'Cambiar el nombre', initial: subject.name, action: 'Guardar nombre', onSave: (name) => api.patch(`/subjects/${id}`, { name }) });
    if (!renamed) return;
    subject.name = renamed.name;
    nameEl.textContent = renamed.name;
    toast('Nombre cambiado', 'success');
  }

  async function onDelete() {
    if (!confirm(`¿Borrar la materia «${subject.name}»? Sus fotos se borran. Tus tareas y cuestionarios se quedan, sin materia. No se puede deshacer.`)) return;
    try {
      await api.delete(`/subjects/${id}`);
      toast('Materia borrada', 'success');
      location.hash = '#/subjects';
    } catch (error) {
      toast(userMessage(error), 'error');
    }
  }

  const linked = tasks.filter((t) => t.subject_id === id);
  const nav = createNavMenu();
  return {
    el: h(
      'div',
      { class: 'view' },
      topbar(nav, '#/subjects', '← Mis materias'),
      nameEl,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-ghost', onclick: onRename }, 'Cambiar nombre'), h('button', { type: 'button', class: 'btn btn-danger', onclick: onDelete }, 'Borrar materia')),
      h(
        'section',
        { class: 'card stack', 'aria-label': 'Tareas de la materia' },
        h('h2', {}, 'Tareas'),
        linked.length === 0
          ? h('p', { class: 'muted' }, 'Ninguna tarea está ligada a esta materia. Elígela en el detalle de una tarea.')
          : h('ul', { class: 'people' }, linked.map((t) => h('li', { class: 'person-item' }, h('a', { href: `#/task/${t.id}` }, t.title), h('span', { class: 'chip' }, STATUS_LABELS[t.status])))),
      ),
      h('section', { class: 'card stack' }, buildQuizSection({ params: { subject_id: id }, canCreate: true, title: 'Cuestionarios', hint: 'Hechos por ti, sin inteligencia artificial. Con 5 o más preguntas calificables, aprobar con 70 % o más suma 1 punto de rango (una vez por cuestionario, hasta 3 al día).' }).el),
      h('section', { class: 'card stack' }, buildPhotoGallery({ params: { subject_id: id }, canUpload: true, canDelete: true, title: 'Fotos de apuntes y temarios', hint: `Solo tú las ves. Puedes guardar hasta ${MAX_PHOTOS} fotos entre todas tus materias; cada una se reduce en tu dispositivo.` }).el),
    ),
    cleanup: () => nav.destroy(),
  };
}
