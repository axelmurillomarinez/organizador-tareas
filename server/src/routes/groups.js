import { Router } from 'express';
import {
  listGroups,
  createGroup,
  joinGroup,
  listMembers,
  leaveGroup,
  regenerateGroupCode,
  expelMember,
  blockMember,
  reportMember,
  renameGroup,
  deleteGroup,
  takeGroupNotices,
  getGroupRanking,
} from '../services/groups.service.js';

// Grupos o clases. Montado en /api/groups.
const router = Router();

router.get('/', async (req, res) => {
  res.json(await listGroups(req.db));
});

router.post('/', async (req, res) => {
  res.status(201).json(await createGroup(req.db, req.body ?? {}));
});

router.post('/join', async (req, res) => {
  res.json(await joinGroup(req.db, req.body ?? {}));
});

// Avisos pendientes («El grupo X fue borrado»). Es POST porque cada aviso se borra al entregarlo.
router.post('/notices', async (req, res) => {
  res.json(await takeGroupNotices(req.db));
});

// Cambiar el nombre (solo el creador, una vez cada 24 horas). body: { name }
router.patch('/:id', async (req, res) => {
  res.json(await renameGroup(req.db, req.params.id, req.body ?? {}));
});

// Borrar el grupo (solo el creador)
router.delete('/:id', async (req, res) => {
  res.json(await deleteGroup(req.db, req.params.id));
});

// Ranking del mes dentro del grupo
router.get('/:id/ranking', async (req, res) => {
  res.json(await getGroupRanking(req.db, req.params.id));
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
