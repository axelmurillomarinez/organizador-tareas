import { Router } from 'express';
import {
  getOnlineState,
  enableOnline,
  disableOnline,
  regenerateCode,
  listFriends,
  listRequests,
  sendRequest,
  acceptRequest,
  removeFriendship,
  blockUser,
  listBlocks,
  unblockUser,
} from '../services/online.service.js';

// Modo online: amigos por código y bloqueos. Montado en /api/online.
const router = Router();

router.get('/', async (req, res) => {
  res.json(await getOnlineState(req.db));
});

router.post('/enable', async (req, res) => {
  res.json(await enableOnline(req.db, req.body ?? {}));
});

router.post('/disable', async (req, res) => {
  res.json(await disableOnline(req.db));
});

router.post('/code', async (req, res) => {
  res.json(await regenerateCode(req.db));
});

router.get('/friends', async (req, res) => {
  res.json(await listFriends(req.db));
});

router.get('/requests', async (req, res) => {
  res.json(await listRequests(req.db));
});

router.post('/requests', async (req, res) => {
  res.status(201).json(await sendRequest(req.db, req.body ?? {}));
});

router.post('/requests/:id/accept', async (req, res) => {
  res.json(await acceptRequest(req.db, req.params.id));
});

// Quitar amigo, rechazar una solicitud recibida o cancelar una enviada
router.delete('/friendships/:id', async (req, res) => {
  res.json(await removeFriendship(req.db, req.params.id));
});

router.post('/friendships/:id/block', async (req, res) => {
  res.json(await blockUser(req.db, req.params.id));
});

router.get('/blocks', async (req, res) => {
  res.json(await listBlocks(req.db));
});

router.delete('/blocks/:id', async (req, res) => {
  res.json(await unblockUser(req.db, req.params.id));
});

export default router;
