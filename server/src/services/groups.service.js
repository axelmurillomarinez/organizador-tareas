import { HttpError } from '../utils/errors.js';
import { DEFAULT_AVATAR } from './profile.service.js';
import { rpc, rpcAction, assertId, cleanReason, sortByNickname } from './online.service.js';
import { removeFiles } from '../utils/storage.js';

// Grupos o clases. Todo pasa por funciones de la base de datos (db/schema.sql, sección
// «Invitaciones por enlace, reportes y grupos o clases»). Entre miembros solo se ve el apodo, el
// avatar y el nombre de rango; nunca el correo, display_name ni las tareas. Los ids que salen son
// los de la fila del grupo o del miembro, nunca el de la persona. El código del grupo solo se
// devuelve al creador. Una CLASE (fase 11A) es un grupo creado por un maestro, con un temario de
// texto que ven todos sus miembros; el maestro es el creador. Para ser maestro hace falta un código
// de un solo uso que genera quien administra la app (new_teacher_code, no se puede pedir desde aquí).

const CODE_LENGTH = 8;
const MAX_CODE_INPUT = 40;
const MAX_NAME_INPUT = 200; // la base de datos acepta hasta 40; más de esto ni se envía
const TEACHER_CODE_LENGTH = 12; // XXXX-XXXX-XXXX
const MAX_SYLLABUS_INPUT = 10000; // la base de datos acepta hasta 5000 caracteres; más de esto ni se envía

const collator = new Intl.Collator('es', { sensitivity: 'base' });

// Mensajes propios de los grupos (los demás motivos usan los de online.service.js)
const GROUP_REASONS = {
  bad_code: [404, 'No encontramos un grupo con ese código. Revísalo e inténtalo de nuevo'],
};

export async function listGroups(db) {
  const data = await rpc(db, 'list_groups', {});
  return (data ?? [])
    .map((g) => ({
      id: g.id,
      name: g.name,
      is_creator: g.is_creator === true,
      is_class: g.is_class === true,
      syllabus: g.is_class === true ? (g.syllabus ?? null) : null,
      code: g.is_creator === true ? (g.code ?? null) : null,
      member_count: g.member_count ?? 0,
    }))
    .sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

function cleanName(body) {
  if (typeof body.name !== 'string' || body.name.length > MAX_NAME_INPUT) {
    throw new HttpError(400, 'El nombre del grupo debe tener entre 1 y 40 caracteres');
  }
  return body.name;
}

// body: { name }
export async function createGroup(db, body = {}) {
  const result = await rpcAction(db, 'create_group', { p_name: cleanName(body) });
  return { id: result.id, name: result.name, code: result.code };
}

// body: { name }. Solo maestros.
export async function createClass(db, body = {}) {
  const result = await rpcAction(db, 'create_class', { p_name: cleanName(body) });
  return { id: result.id, name: result.name, code: result.code };
}

export async function getTeacherState(db) {
  const data = await rpc(db, 'teacher_state', {});
  return { is_teacher: data?.is_teacher === true };
}

// body: { code } con el código de maestro, con o sin guiones y en mayúsculas o minúsculas.
export async function becomeTeacher(db, body = {}) {
  if (typeof body.code !== 'string') throw new HttpError(400, 'Escribe tu código de maestro');
  const code = body.code.length > MAX_CODE_INPUT ? '' : body.code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (code.length !== TEACHER_CODE_LENGTH) throw new HttpError(400, `El código de maestro tiene ${TEACHER_CODE_LENGTH} caracteres`);
  await rpcAction(db, 'become_teacher', { p_code: code });
  return { is_teacher: true };
}

// body: { syllabus } con el texto (null o vacío lo quita). Solo el maestro de esa clase.
export async function setSyllabus(db, groupId, body = {}) {
  const text = body.syllabus ?? null;
  if (text !== null && (typeof text !== 'string' || text.length > MAX_SYLLABUS_INPUT)) {
    throw new HttpError(400, 'El temario puede tener hasta 5000 caracteres');
  }
  await rpcAction(db, 'set_class_syllabus', { p_group_id: assertId(groupId), p_text: text });
  return { ok: true };
}

// ---------- Tareas de clase (fase 11B) ----------
// El maestro las publica; cada alumno las copia a sus tareas con «Agregar a mis tareas» (add_class_task).
// El maestro ve CUÁNTOS alumnos la agregaron y cuántos la completaron (added_count y completed_count; para un
// alumno son null). Quiénes y en qué estado: solo en getClassProgress (fase 11C, más abajo).

const MAX_TITLE_INPUT = 400; // la base de datos acepta hasta 200; más de esto ni se envía
const MAX_DESCRIPTION_INPUT = 4000; // la base de datos acepta hasta 2000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export async function listClassTasks(db, groupId) {
  const result = await rpcAction(db, 'list_class_tasks', { p_group_id: assertId(groupId) });
  return (result.tasks ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description ?? null,
    due_date: t.due_date ?? null,
    created_at: t.created_at,
    added: t.added === true,
    added_count: Number.isInteger(t.added_count) ? t.added_count : null,
    completed_count: Number.isInteger(t.completed_count) ? t.completed_count : null,
  }));
}

const TASK_STATUSES = new Set(['pending', 'in_progress', 'completed']);

// Progreso de los alumnos de una clase (fase 11C). Solo el maestro de esa clase. Cada alumno trae su apodo,
// su avatar y el estado de las tareas de clase que ÉL agregó (nunca el resto de sus tareas). Un alumno que no
// aceptó el aviso de privacidad versión 5 trae shared = false y tasks = null («sin datos»). El id de cada alumno
// es el de su fila de miembro (el mismo de «Ver alumnos»), nunca el de su cuenta.
export async function getClassProgress(db, groupId) {
  const result = await rpcAction(db, 'class_progress', { p_group_id: assertId(groupId) });
  const students = (result.students ?? []).map((s) => ({
    id: s.id,
    nickname: s.nickname ?? null,
    avatar: s.avatar ?? DEFAULT_AVATAR,
    shared: s.shared === true,
    tasks:
      s.shared === true && Array.isArray(s.tasks)
        ? s.tasks
            .filter((t) => TASK_STATUSES.has(t.status))
            .map((t) => ({ id: t.id, status: t.status, verified: t.verified === true, on_time: typeof t.on_time === 'boolean' ? t.on_time : null }))
        : null,
  }));
  return {
    class_tasks: (result.class_tasks ?? []).map((t) => ({ id: t.id, title: t.title, due_date: t.due_date ?? null })),
    students: sortByNickname(students),
  };
}

// Meta de la semana de un grupo o clase (fase 13): { available: false } o { available: true, people, per_person, goal,
// done, week_start }. Solo totales: nunca nombres ni de quién es cada tarea. Se muestra con 3 participantes o más.
export async function getWeeklyGoal(db, groupId) {
  const result = await rpcAction(db, 'class_weekly_goal', { p_group_id: assertId(groupId) });
  if (result.available !== true) return { available: false };
  return {
    available: true,
    people: result.people,
    per_person: result.per_person,
    goal: result.goal,
    done: result.done,
    week_start: result.week_start,
  };
}

// body: { title, description?, due_date? }. Solo el maestro de esa clase.
export async function createClassTask(db, groupId, body = {}) {
  const { title, description = null, due_date: due = null } = body;
  if (typeof title !== 'string' || title.length > MAX_TITLE_INPUT || !title.trim()) {
    throw new HttpError(400, 'El título de la tarea debe tener entre 1 y 200 caracteres');
  }
  if (description !== null && (typeof description !== 'string' || description.length > MAX_DESCRIPTION_INPUT)) {
    throw new HttpError(400, 'La descripción de la tarea puede tener hasta 2000 caracteres');
  }
  let date = null;
  if (due !== null && due !== '') {
    const m = typeof due === 'string' ? DATE_RE.exec(due) : null;
    const calendar = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (!m || calendar.getUTCMonth() !== Number(m[2]) - 1 || calendar.getUTCDate() !== Number(m[3])) {
      throw new HttpError(400, 'La fecha límite debe tener formato AAAA-MM-DD');
    }
    date = due;
  }
  const result = await rpcAction(db, 'create_class_task', {
    p_group_id: assertId(groupId),
    p_title: title,
    p_description: description,
    p_due_date: date,
  });
  return { id: result.id };
}

export async function deleteClassTask(db, taskId) {
  await rpcAction(db, 'delete_class_task', { p_id: assertId(taskId) });
  return { ok: true };
}

// Copia la tarea de la clase a las tareas de quien la pide. Devuelve el id de SU tarea.
export async function addClassTask(db, taskId) {
  const result = await rpcAction(db, 'add_class_task', { p_id: assertId(taskId) });
  return { task_id: result.task_id };
}

// body: { code } con el código del grupo, con o sin guion y en mayúsculas o minúsculas.
export async function joinGroup(db, body = {}) {
  if (typeof body.code !== 'string') throw new HttpError(400, 'Escribe el código del grupo');
  if (body.code.length > MAX_CODE_INPUT) throw new HttpError(400, `El código tiene ${CODE_LENGTH} caracteres`);
  const code = body.code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (code.length !== CODE_LENGTH) throw new HttpError(400, `El código tiene ${CODE_LENGTH} caracteres`);
  const result = await rpcAction(db, 'join_group', { p_code: code }, GROUP_REASONS);
  return { id: result.id, name: result.name };
}

// Miembros: primero el creador, luego el resto por orden alfabético (sin apodo, al final).
export async function listMembers(db, groupId) {
  const result = await rpcAction(db, 'list_group_members', { p_group_id: assertId(groupId) });
  const members = (result.members ?? []).map((m) => ({
    id: m.id,
    nickname: m.nickname ?? null,
    avatar: m.avatar ?? DEFAULT_AVATAR,
    photo: m.photo ?? null,
    rank_id: m.rank_id ?? null,
    rank_name: m.rank_name ?? null,
    is_creator: m.is_creator === true,
    is_me: m.is_me === true,
  }));
  const sorted = sortByNickname(members);
  return [...sorted.filter((m) => m.is_creator), ...sorted.filter((m) => !m.is_creator)];
}

export async function leaveGroup(db, groupId) {
  // Si quien sale es el maestro de la clase, la clase se borra y sus fotos con ella: las rutas se piden antes.
  const paths = await rpc(db, 'class_photo_paths', { p_group_id: assertId(groupId) }).catch(() => []);
  const result = await rpcAction(db, 'leave_group', { p_group_id: assertId(groupId) });
  if (result.group_deleted === true) await removeFiles(db, paths);
  return { ok: true, group_deleted: result.group_deleted === true };
}

// body: { name }. Solo el creador del grupo o clase (fase 12).
export async function renameGroup(db, groupId, body = {}) {
  const result = await rpcAction(db, 'rename_group', { p_group_id: assertId(groupId), p_name: cleanName(body) });
  return { name: result.name };
}

// Borra el grupo o clase (solo su creador): se van miembros, tareas de clase, cuestionarios y fotos de la clase. Las
// tareas que los alumnos ya agregaron se quedan como tareas normales. No se puede deshacer.
export async function deleteGroup(db, groupId) {
  const result = await rpcAction(db, 'delete_group', { p_group_id: assertId(groupId) });
  await removeFiles(db, result.paths);
  return { ok: true };
}

export async function regenerateGroupCode(db, groupId) {
  const result = await rpcAction(db, 'regenerate_group_code', { p_group_id: assertId(groupId) });
  return { code: result.code };
}

export async function expelMember(db, memberId) {
  await rpcAction(db, 'expel_member', { p_member_id: assertId(memberId) });
  return { ok: true };
}

export async function blockMember(db, memberId) {
  await rpcAction(db, 'block_group_member', { p_member_id: assertId(memberId) });
  return { ok: true };
}

// body: { reason }
export async function reportMember(db, memberId, body = {}) {
  await rpcAction(db, 'report_group_member', { p_member_id: assertId(memberId), p_reason: cleanReason(body.reason) });
  return { ok: true };
}
