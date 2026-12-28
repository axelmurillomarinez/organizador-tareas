import { Router } from 'express';
import {
  listGroups,
  createGroup,
  createClass,
  getTeacherState,
  becomeTeacher,
  setSyllabus,
  listClassTasks,
  getClassProgress,
  getWeeklyGoal,
  renameGroup,
  deleteGroup,
  createClassTask,
  deleteClassTask,
  addClassTask,
  joinGroup,
  listMembers,
  leaveGroup,
  regenerateGroupCode,
  expelMember,
  blockMember,
  reportMember,
} from '../services/groups.service.js';
import { getClassQuizResults } from '../services/quizzes.service.js';

// Grupos o clases. Montado en /api/groups.
const router = Router();

router.get('/', async (req, res) => {
  res.json(await listGroups(req.db));
});

router.post('/', async (req, res) => {
  res.status(201).json(await createGroup(req.db, req.body ?? {}));
});

// Maestros y clases (fase 11A)
router.get('/teacher', async (req, res) => {
  res.json(await getTeacherState(req.db));
});

router.post('/teacher', async (req, res) => {
  res.json(await becomeTeacher(req.db, req.body ?? {}));
});

router.post('/classes', async (req, res) => {
  res.status(201).json(await createClass(req.db, req.body ?? {}));
});

router.put('/:id/syllabus', async (req, res) => {
  res.json(await setSyllabus(req.db, req.params.id, req.body ?? {}));
});

// Tareas de clase (fase 11B). Los ids son el de la clase o el de la tarea de clase.
router.get('/:id/tasks', async (req, res) => {
  res.json(await listClassTasks(req.db, req.params.id));
});

// Progreso de los alumnos (fase 11C): solo el maestro de la clase.
router.get('/:id/progress', async (req, res) => {
  res.json(await getClassProgress(req.db, req.params.id));
});

// Meta de la semana (fase 13): cualquier miembro, solo totales.
router.get('/:id/goal', async (req, res) => {
  res.json(await getWeeklyGoal(req.db, req.params.id));
});

// Calificaciones de los cuestionarios de la clase (fase 12): solo el maestro de la clase.
router.get('/:id/quiz-results', async (req, res) => {
  res.json(await getClassQuizResults(req.db, req.params.id));
});

// Renombrar y borrar (fase 12): solo el creador. Van al final de las rutas con :id para no tapar a las demás.
router.patch('/:id', async (req, res) => {
  res.json(await renameGroup(req.db, req.params.id, req.body ?? {}));
});

router.delete('/:id', async (req, res) => {
  res.json(await deleteGroup(req.db, req.params.id));
});

router.post('/:id/tasks', async (req, res) => {
  res.status(201).json(await createClassTask(req.db, req.params.id, req.body ?? {}));
});

router.delete('/tasks/:taskId', async (req, res) => {
  res.json(await deleteClassTask(req.db, req.params.taskId));
});

router.post('/tasks/:taskId/add', async (req, res) => {
  res.json(await addClassTask(req.db, req.params.taskId));
});

router.post('/join', async (req, res) => {
  res.json(await joinGroup(req.db, req.body ?? {}));
});

router.get('/:id/members', async (req, res) => {
  res.json(await listMembers(req.db, req.params.id));
});

router.post('/:id/leave', async (req, res) => {
  res.json(await leaveGroup(req.db, req.params.id));
});

// Cambiar el código del grupo (solo el creador)
router.post('/:id/code', async (req, res) => {
  res.json(await regenerateGroupCode(req.db, req.params.id));
});

// Acciones sobre un miembro (el id es el de la fila del miembro)
router.post('/members/:memberId/expel', async (req, res) => {
  res.json(await expelMember(req.db, req.params.memberId));
});

router.post('/members/:memberId/block', async (req, res) => {
  res.json(await blockMember(req.db, req.params.memberId));
});

router.post('/members/:memberId/report', async (req, res) => {
  res.json(await reportMember(req.db, req.params.memberId, req.body ?? {}));
});

export default router;
