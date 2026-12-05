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
