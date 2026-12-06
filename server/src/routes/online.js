import { Router } from 'express';
import {
  getOnlineState,
  enableOnline,
  disableOnline,
  regenerateCode,
  listFriends,
  getRanking,
  setRankingVisibility,
  listRequests,
  sendRequest,
  acceptRequest,
  removeFriendship,
  blockUser,
  listBlocks,
  unblockUser,
  ensureInvite,
  revokeInvite,
  previewInvite,
  acceptInvite,
  reportFriend,
} from '../services/online.service.js';

// Modo online: amigos por código o enlace de invitación, ranking mensual, bloqueos y reportes. Montado en /api/online.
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

// Ranking del mes entre tú y tus amigos. Solo aparecen quienes aceptaron el aviso nuevo y no salieron.
router.get('/ranking', async (req, res) => {
  res.json(await getRanking(req.db));
});

// body: { visible: boolean } → salir del ranking o volver a aparecer
router.put('/ranking/visibility', async (req, res) => {
  res.json(await setRankingVisibility(req.db, req.body ?? {}));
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

router.post('/friendships/:id/report', async (req, res) => {
  res.json(await reportFriend(req.db, req.params.id, req.body ?? {}));
});

// Invitación por enlace. El token va en el cuerpo (POST), nunca en la URL.
router.post('/invite', async (req, res) => {
  res.json(await ensureInvite(req.db));
});

router.delete('/invite', async (req, res) => {
  res.json(await revokeInvite(req.db));
});

router.post('/invite/preview', async (req, res) => {
  res.json(await previewInvite(req.db, req.body ?? {}));
});

router.post('/invite/accept', async (req, res) => {
  res.json(await acceptInvite(req.db, req.body ?? {}));
});

router.get('/blocks', async (req, res) => {
  res.json(await listBlocks(req.db));
});

router.delete('/blocks/:id', async (req, res) => {
  res.json(await unblockUser(req.db, req.params.id));
});

export default router;
