import { Router } from 'express';
import {
  listGroups,
  createGroup,
  createClass,
  getTeacherState,
  becomeTeacher,
  setSyllabus,
  joinGroup,
  listMembers,
  leaveGroup,
  regenerateGroupCode,
  expelMember,
  blockMember,
  reportMember,
} from '../services/groups.service.js';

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
