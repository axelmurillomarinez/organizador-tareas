import { Router } from 'express';
import { deleteCard } from '../services/cards.service.js';

const router = Router();

router.delete('/:id', async (req, res) => {
  await deleteCard(req.db, req.params.id);
  res.status(204).end();
});

export default router;
