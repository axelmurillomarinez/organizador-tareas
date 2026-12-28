import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast, formatDate, STATUS_LABELS } from '../ui.js';
import { copyText } from '../invite.js';
import { person, askReportReason, askCreateGroup, askSyllabus, askClassTask } from '../socialDialogs.js';
import { buildPhotoGallery } from '../photos.js';
import { buildQuizSection, buildClassQuizResults } from '../quizUi.js';

// Pantalla «Grupos» (#/friends/groups; se llega desde la tarjeta del inicio): grupos o clases con código. Entre miembros solo se ve el
// apodo, el avatar y el nombre de rango. El código solo lo ve el creador. Estar en un grupo no hace
// amigos a sus miembros. Una CLASE (fase 11A) es un grupo de un maestro: su creador sale como «Maestro»,
// lleva un temario que ven todos y, si el maestro sale, se borra para todos. Fase 11B: el maestro publica
// tareas en su clase y cada alumno decide si las copia a sus tareas («Agregar a mis tareas»). Fase 11C: el maestro
// ve cuántos la agregaron y la completaron y, en «Ver progreso», el estado de cada alumno en las tareas que ÉL agregó
// (nunca el resto de su lista). Un alumno que no aceptó el aviso nuevo sale como «Sin datos». Fase 12: el creador puede
// cambiar el nombre y borrar su grupo o clase; la clase tiene fotos del temario y cuestionarios, y el maestro ve las calificaciones.

const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
const plural = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;

// Devuelve { el, createGroup }: createGroup lo usa el botón «Crear grupo» de friendsView.js.
export async function buildGroupsPanel() {
  let groups = await api.get('/groups'); // si falla, main.js ofrece «Reintentar»
  // Si no se puede saber (error de red o servidor sin la fase 11A), se trata como alumno: solo falta el botón «Crear clase»
  const isTeacher = await api.get('/groups/teacher').then((t) => t.is_teacher === true, () => false);
  let openId = null; // grupo con los miembros desplegados
  let members = [];
  let taskGroupId = null; // clase con las tareas desplegadas
  let classTasks = [];
  let progressGroupId = null; // clase con el progreso desplegado (solo su maestro)
  let progress = { class_tasks: [], students: [] };
  let busy = false;
  let extra = null; // sección de la fase 12 desplegada: { groupId, kind: 'quizzes' | 'photos' | 'results', el }
  const el = h('div', { class: 'stack' });

  async function reload() {
    groups = await api.get('/groups');
    if (extra && !groups.some((g) => g.id === extra.groupId)) extra = null;
    if (openId && groups.some((g) => g.id === openId)) {
      try {
        members = await api.get(`/groups/${openId}/members`);
      } catch {
        openId = null;
        members = [];
      }
    } else {
      openId = null;
      members = [];
    }
    if (taskGroupId && groups.some((g) => g.id === taskGroupId && g.is_class)) {
      try {
        classTasks = await api.get(`/groups/${taskGroupId}/tasks`);
      } catch {
        taskGroupId = null;
        classTasks = [];
      }
    } else {
      taskGroupId = null;
      classTasks = [];
    }
    if (progressGroupId && groups.some((g) => g.id === progressGroupId && g.is_class && g.is_creator)) {
      try {
        progress = await api.get(`/groups/${progressGroupId}/progress`);
      } catch {
        progressGroupId = null;
        progress = { class_tasks: [], students: [] };
      }
    } else {
      progressGroupId = null;
      progress = { class_tasks: [], students: [] };
    }
  }

  // Ejecuta una acción de la API: se desactiva mientras trabaja, avisa si falla y al terminar
  // recarga los grupos (también si falla, porque quizá otra persona ya cambió algo).
  async function run(task, success) {
    if (busy) return;
    busy = true;
    el.setAttribute('aria-busy', 'true');
    try {
      await task();
      if (success) toast(success, 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    try {
      await reload();
    } catch (error) {
      toast(userMessage(error), 'error');
    } finally {
      busy = false;
      el.removeAttribute('aria-busy');
    }
    render();
  }

  function button(label, { kind = 'btn-ghost', ariaLabel, onclick }) {
    return h('button', { type: 'button', class: `btn ${kind}`, 'aria-label': ariaLabel, onclick }, label);
  }

  async function toggleMembers(group) {
    if (busy) return;
    if (openId === group.id) {
      openId = null;
      members = [];
      render();
      return;
    }
    busy = true;
    try {
      members = await api.get(`/groups/${group.id}/members`);
      openId = group.id;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  async function toggleTasks(group) {
    if (busy) return;
    if (taskGroupId === group.id) {
      taskGroupId = null;
      classTasks = [];
      render();
      return;
    }
    busy = true;
    try {
      classTasks = await api.get(`/groups/${group.id}/tasks`);
      taskGroupId = group.id;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  async function toggleProgress(group) {
    if (busy) return;
    if (progressGroupId === group.id) {
      progressGroupId = null;
      progress = { class_tasks: [], students: [] };
      render();
      return;
    }
    busy = true;
    try {
      progress = await api.get(`/groups/${group.id}/progress`);
      progressGroupId = group.id;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  // Fotos del temario, cuestionarios y calificaciones de una clase: se despliega una sola sección a la vez
  async function toggleExtra(group, kind) {
    if (busy) return;
    if (extra?.groupId === group.id && extra.kind === kind) {
      extra = null;
      render();
      return;
    }
    busy = true;
    try {
      const sectionEl =
        kind === 'photos'
          ? buildPhotoGallery({
              params: { group_id: group.id },
              canUpload: group.is_creator,
              canDelete: group.is_creator,
              title: 'Fotos del temario',
              hint: group.is_creator ? 'Las fotos que subas las ven todos los alumnos de la clase.' : 'Las sube el maestro.',
            }).el
          : kind === 'quizzes'
            ? buildQuizSection({ params: { group_id: group.id }, canCreate: group.is_creator, title: 'Cuestionarios de la clase', hint: group.is_creator ? 'Los alumnos los contestan las veces que quieran. Tú ves sus calificaciones en «Ver calificaciones».' : 'Puedes contestarlos las veces que quieras.' }).el
            : await buildClassQuizResults(group.id);
      extra = { groupId: group.id, kind, el: sectionEl };
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  async function renameGroup(group) {
    if (busy) return;
    const renamed = await askCreateGroup({ isClass: group.is_class, rename: { name: group.name }, onCreate: (name) => api.patch(`/groups/${group.id}`, { name }) });
    if (!renamed) return;
    toast('Nombre cambiado', 'success');
    await run(async () => {});
  }

  async function newClassTask(group) {
    if (busy) return;
    const created = await askClassTask({ name: group.name, onSave: (body) => api.post(`/groups/${group.id}/tasks`, body) });
    if (!created) return;
    toast('Tarea publicada', 'success');
    await run(async () => {});
  }

  function classTaskRow(group, t) {
    const count = t.added_count ?? 0;
    return h(
      'li',
      { class: 'person-item' },
      h(
        'div',
        { class: 'stack' },
        h('strong', {}, t.title),
        t.due_date && h('span', { class: 'muted small' }, `Fecha límite: ${formatDate(t.due_date)}`),
        t.description && h('p', { class: 'syllabus', tabindex: '0', role: 'region', 'aria-label': `Descripción de ${t.title}` }, t.description),
        group.is_creator && h('span', { class: 'muted small' }, `${count} ${count === 1 ? 'alumno la agregó' : 'alumnos la agregaron'} a sus tareas`),
        group.is_creator && h('span', { class: 'muted small' }, `${t.completed_count ?? 0} ${t.completed_count === 1 ? 'la completó' : 'la completaron'}`),
      ),
      h(
        'div',
        { class: 'person-actions' },
        group.is_creator
          ? button('Borrar', {
              kind: 'btn-danger',
              ariaLabel: `Borrar la tarea ${t.title}`,
              onclick: () => {
                if (!confirm(`¿Borrar «${t.title}» de la clase? Las copias que ya agregaron los alumnos se quedan.`)) return;
                run(() => api.delete(`/groups/tasks/${t.id}`), 'Tarea borrada');
              },
            })
          : t.added
            ? h('span', { class: 'chip' }, 'Ya la agregaste')
            : button('Agregar a mis tareas', {
                kind: 'btn-primary',
                ariaLabel: `Agregar a mis tareas: ${t.title}`,
                onclick: () => run(() => api.post(`/groups/tasks/${t.id}/add`), 'Tarea agregada. La encuentras en tus tareas.'),
              }),
      ),
    );
  }

  function classTasksBlock(group) {
    return h(
      'div',
      { class: 'stack' },
      h('h3', { class: 'card-sub' }, 'Tareas de la clase'),
      !group.is_creator && h('p', { class: 'muted small' }, 'El maestro ve el estado de las tareas de clase que agregas a tus tareas (pendiente, en progreso o completada). No ve nada más de tu lista.'),
      group.is_creator && h('div', { class: 'row' }, button('Nueva tarea', { kind: 'btn-primary', onclick: () => newClassTask(group) })),
      classTasks.length === 0
        ? h('p', { class: 'muted' }, group.is_creator ? 'Aún no publicas tareas.' : 'El maestro aún no publica tareas.')
        : h('ul', { class: 'people' }, classTasks.map((t) => classTaskRow(group, t))),
    );
  }

  // Estado de una tarea de clase para un alumno: «No la agregó» o el estado de su copia (con a tiempo/tarde y verificada si la completó)
  function taskState(entry) {
    if (!entry) return h('span', { class: 'muted small' }, 'No la agregó');
    const extra = [];
    if (entry.status === 'completed') {
      if (entry.on_time === true) extra.push('a tiempo');
      if (entry.on_time === false) extra.push('tarde');
      if (entry.verified) extra.push('verificada');
    }
    return h('span', { class: `chip${entry.status === 'completed' ? ' chip-accent' : ''}` }, [STATUS_LABELS[entry.status], ...extra].join(' · '));
  }

  function studentProgressRow(s) {
    const total = progress.class_tasks.length;
    const byTask = new Map((s.tasks ?? []).map((t) => [t.id, t]));
    const done = (s.tasks ?? []).filter((t) => t.status === 'completed').length;
    const name = s.nickname ?? 'esta persona';
    return h(
      'li',
      { class: 'person-item' },
      person(s, h('span', { class: 'tags' }, h('span', { class: `chip${s.shared ? ' chip-accent' : ''}` }, s.shared ? `${done} de ${total} completadas` : 'Sin datos'))),
      s.shared
        ? h(
            'details',
            { class: 'progress-detail' },
            h('summary', { 'aria-label': `Ver las tareas de ${name}` }, 'Ver tareas'),
            h('ul', { class: 'progress-tasks' }, progress.class_tasks.map((ct) => h('li', {}, h('span', {}, ct.title), taskState(byTask.get(ct.id))))),
          )
        : h('p', { class: 'muted small' }, 'Aún no acepta el aviso de privacidad nuevo.'),
    );
  }

  function progressBlock() {
    return h(
      'div',
      { class: 'stack' },
      h('h3', { class: 'card-sub' }, 'Progreso de los alumnos'),
      h('p', { class: 'muted small' }, 'Ves solo las tareas de clase que cada alumno decidió agregar a sus tareas. Quien no ha aceptado el aviso de privacidad nuevo sale como «Sin datos».'),
      progress.class_tasks.length === 0
        ? h('p', { class: 'muted' }, 'Aún no publicas tareas de clase.')
        : progress.students.length === 0
          ? h('p', { class: 'muted' }, 'Aún no hay alumnos en la clase.')
          : h('ul', { class: 'people' }, progress.students.map(studentProgressRow)),
    );
  }

  function memberRow(group, m) {
    const name = m.nickname ?? 'esta persona';
    const tags = [
      h('span', { class: 'chip chip-accent' }, m.rank_name ?? 'Sin rango'),
      m.is_creator && h('span', { class: 'chip' }, group.is_class ? 'Maestro' : 'Creador'),
      m.is_me && h('span', { class: 'chip' }, 'Tú'),
    ];
    return h(
      'li',
      { class: `person-item${m.is_me ? ' person-me' : ''}` },
      person(m, h('span', { class: 'tags' }, tags)),
      !m.is_me &&
        h(
          'div',
          { class: 'person-actions' },
          button('Reportar', {
            ariaLabel: `Reportar a ${name}`,
            onclick: async () => {
              const reason = await askReportReason({ nickname: m.nickname });
              if (reason) await run(() => api.post(`/groups/members/${m.id}/report`, { reason }), 'Reporte enviado. Gracias por avisar.');
            },
          }),
          button('Bloquear', {
            kind: 'btn-danger',
            ariaLabel: `Bloquear a ${name}`,
            onclick: () => {
              if (!confirm(`¿Bloquear a ${name}? No se verán en los grupos y, si son amigos, dejarán de serlo. No se entera de que la bloqueaste. Puedes desbloquearla en «Configuración», «Personas bloqueadas».`)) return;
              run(() => api.post(`/groups/members/${m.id}/block`), 'Persona bloqueada');
            },
          }),
          group.is_creator &&
            button('Expulsar', {
              kind: 'btn-danger',
              ariaLabel: `Expulsar a ${name} del grupo`,
              onclick: () => {
                if (!confirm(`¿Expulsar a ${name} del grupo? No podrá volver a entrar con el código.`)) return;
                run(() => api.post(`/groups/members/${m.id}/expel`), 'Persona expulsada');
              },
            }),
        ),
    );
  }

  async function editSyllabus(group) {
    if (busy) return;
    const saved = await askSyllabus({ name: group.name, text: group.syllabus, onSave: (text) => api.put(`/groups/${group.id}/syllabus`, { syllabus: text }) });
    if (!saved) return;
    toast(saved.text ? 'Temario guardado' : 'Temario quitado', 'success');
    await run(async () => {});
  }

  function syllabusBlock(group) {
    return h(
      'div',
      { class: 'stack' },
      h('h3', { class: 'card-sub' }, 'Temario'),
      group.syllabus
        ? h('p', { class: 'syllabus', tabindex: '0', role: 'region', 'aria-label': `Temario de ${group.name}` }, group.syllabus)
        : h('p', { class: 'muted' }, group.is_creator ? 'Aún no escribes el temario.' : 'El maestro aún no escribe el temario.'),
      group.is_creator && h('div', { class: 'row' }, button(group.syllabus ? 'Editar temario' : 'Escribir temario', { onclick: () => editSyllabus(group) })),
    );
  }

  function leaveButton(group) {
    if (group.is_class && group.is_creator) {
      return button('Borrar clase', {
        kind: 'btn-danger',
        ariaLabel: `Borrar la clase ${group.name}`,
        onclick: () => {
          if (!confirm(`Si borras «${group.name}», la clase se borra para todos sus alumnos, con sus tareas de clase, cuestionarios y fotos, y no se puede deshacer. Las tareas que los alumnos ya agregaron se quedan como tareas normales. ¿Borrarla?`)) return;
          run(() => api.delete(`/groups/${group.id}`), 'Clase borrada');
        },
      });
    }
    return button(group.is_class ? 'Salir de la clase' : 'Salir del grupo', {
      ariaLabel: `${group.is_class ? 'Salir de la clase' : 'Salir del grupo'} ${group.name}`,
      onclick: () => {
        const text = group.is_creator
          ? `Eres el creador de «${group.name}». Si sales, el grupo pasará a la persona que lleva más tiempo en él (o se borrará si no queda nadie). ¿Salir?`
          : `¿Salir de «${group.name}»? Podrás volver con el código ${group.is_class ? 'de la clase' : 'del grupo'}.`;
        if (!confirm(text)) return;
        run(() => api.post(`/groups/${group.id}/leave`), group.is_class ? 'Saliste de la clase' : 'Saliste del grupo');
      },
    });
  }

  function deleteGroupButton(group) {
    return button('Borrar grupo', {
      kind: 'btn-danger',
      ariaLabel: `Borrar el grupo ${group.name}`,
      onclick: () => {
        if (!confirm(`Si borras «${group.name}», el grupo se borra para todos sus miembros y no se puede deshacer. ¿Borrarlo?`)) return;
        run(() => api.delete(`/groups/${group.id}`), 'Grupo borrado');
      },
    });
  }

  function groupCard(group) {
    const open = openId === group.id;
    const tasksOpen = taskGroupId === group.id;
    const progressOpen = progressGroupId === group.id;
    return h(
      'section',
      { class: 'card stack', 'aria-label': `${group.is_class ? 'Clase' : 'Grupo'} ${group.name}` },
      h(
        'div',
        { class: 'card-head' },
        h('h2', { class: 'group-name' }, group.name),
        (group.is_class || group.is_creator) &&
          h('span', { class: 'tags' }, group.is_class && h('span', { class: 'chip chip-accent' }, 'Clase'), group.is_creator && h('span', { class: 'chip' }, group.is_class ? 'Maestro' : 'Creador')),
      ),
      h('p', { class: 'muted small' }, plural(group.member_count)),
      group.is_class && syllabusBlock(group),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          { type: 'button', class: 'btn btn-primary', 'aria-expanded': String(open), onclick: () => toggleMembers(group) },
          `${open ? 'Ocultar' : 'Ver'} ${group.is_class ? 'alumnos' : 'miembros'}`,
        ),
        group.is_class &&
          h('button', { type: 'button', class: 'btn btn-primary', 'aria-expanded': String(tasksOpen), onclick: () => toggleTasks(group) }, `${tasksOpen ? 'Ocultar' : 'Ver'} tareas`),
        group.is_class &&
          group.is_creator &&
          h('button', { type: 'button', class: 'btn btn-primary', 'aria-expanded': String(progressOpen), onclick: () => toggleProgress(group) }, `${progressOpen ? 'Ocultar' : 'Ver'} progreso`),
        group.is_creator && button('Cambiar nombre', { ariaLabel: `Cambiar el nombre de ${group.name}`, onclick: () => renameGroup(group) }),
        leaveButton(group),
        group.is_creator && !group.is_class && deleteGroupButton(group),
      ),
      group.is_class &&
        h(
          'div',
          { class: 'row' },
          ...[['quizzes', 'cuestionarios'], ['photos', 'fotos del temario'], ...(group.is_creator ? [['results', 'calificaciones']] : [])].map(([kind, label]) =>
            h(
              'button',
              { type: 'button', class: 'btn btn-ghost', 'aria-expanded': String(extra?.groupId === group.id && extra.kind === kind), onclick: () => toggleExtra(group, kind) },
              `${extra?.groupId === group.id && extra.kind === kind ? 'Ocultar' : 'Ver'} ${label}`,
            ),
          ),
        ),
      extra?.groupId === group.id && extra.el,
      tasksOpen && classTasksBlock(group),
      progressOpen && progressBlock(),
      open &&
        (members.length === 0
          ? h('p', { class: 'muted' }, 'No hay miembros que mostrar.')
          : h('ul', { class: 'people' }, members.map((m) => memberRow(group, m)))),
      group.is_creator && group.code && codeBlock(group),
    );
  }

  function codeBlock(group) {
    return h(
      'div',
      { class: 'stack group-code' },
      h('h3', { class: 'card-sub' }, group.is_class ? 'Código de la clase' : 'Código del grupo'),
      h('code', { class: 'friend-code', 'aria-label': `Código ${group.is_class ? 'de la clase' : 'del grupo'}: ${group.code.split('').join(' ')}` }, formatCode(group.code)),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: async () => toast((await copyText(group.code)) ? 'Código copiado' : 'No se pudo copiar. Mantén presionado el código para copiarlo.'),
          },
          'Copiar',
        ),
        button('Cambiar código', {
          onclick: () => {
            if (!confirm('El código anterior dejará de funcionar. Los miembros actuales se quedan. ¿Cambiarlo?')) return;
            run(() => api.post(`/groups/${group.id}/code`), 'Código nuevo listo');
          },
        }),
      ),
      h('p', { class: 'muted small' }, `Compártelo solo con quienes quieras en ${group.is_class ? 'la clase' : 'el grupo'}. Quien lo tenga puede entrar; tú puedes expulsar a quien quieras.`),
    );
  }

  function joinForm() {
    const input = h('input', {
      type: 'text',
      id: 'group-code',
      maxlength: 12,
      autocomplete: 'off',
      autocapitalize: 'characters',
      spellcheck: 'false',
      placeholder: 'ABCD-2345',
      'aria-describedby': 'group-code-error',
      oninput: () => (error.hidden = true),
    });
    const error = h('p', { class: 'form-error', id: 'group-code-error', role: 'alert', hidden: true });
    const send = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Unirme');

    async function submit(event) {
      event.preventDefault();
      if (busy) return;
      busy = true;
      send.disabled = true;
      error.hidden = true;
      try {
        const joined = await api.post('/groups/join', { code: input.value });
        toast(`Entraste a «${joined.name}»`, 'success');
        input.value = '';
        openId = joined.id;
        await reload();
        busy = false;
        render();
        return;
      } catch (err) {
        error.textContent = userMessage(err);
        error.hidden = false;
      }
      busy = false;
      send.disabled = false;
    }

    return h(
      'form',
      { class: 'card stack', novalidate: true, onsubmit: submit },
      h('h2', {}, 'Unirme a un grupo'),
      h('div', { class: 'field' }, h('label', { for: 'group-code' }, 'Código del grupo'), input, error),
      send,
    );
  }

  function teacherCard() {
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Tus clases'),
      h('p', { class: 'muted small' }, 'Eres maestro: crea una clase por materia (hasta 10). Tus alumnos entran con su código y ven el temario. Si sales o borras tu cuenta, la clase se borra para todos.'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: createClass }, 'Crear clase'),
    );
  }

  function render() {
    el.replaceChildren(
      ...(isTeacher ? [teacherCard()] : []),
      ...(groups.length === 0
        ? [h('section', { class: 'card stack' }, h('h2', {}, 'Grupos'), h('p', { class: 'muted' }, 'Aún no estás en ningún grupo. Crea uno con «Crear grupo» o únete con el código de tu clase.'))]
        : groups.map(groupCard)),
      joinForm(),
      h('p', { class: 'muted small' }, 'Puedes crear hasta 3 grupos y estar en hasta 5, con un máximo de 40 personas por grupo (60 en una clase). Los miembros ven tu apodo, tu avatar y tu rango.'),
    );
  }

  async function createGroup() {
    if (busy) return;
    const created = await askCreateGroup({ onCreate: (name) => api.post('/groups', { name }) });
    if (!created) return;
    openId = created.id;
    toast(`Grupo «${created.name}» creado`, 'success');
    await run(async () => {});
  }

  async function createClass() {
    if (busy) return;
    const created = await askCreateGroup({ isClass: true, onCreate: (name) => api.post('/groups/classes', { name }) });
    if (!created) return;
    openId = created.id;
    toast(`Clase «${created.name}» creada`, 'success');
    await run(async () => {});
  }

  render();
  return { el, createGroup };
}
