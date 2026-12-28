import { Router } from 'express';
import { deleteCard, reviewCard, dueCards } from '../services/cards.service.js';

const router = Router();

// Tarjetas que toca repasar hoy (Leitner). Va antes de /:id.
router.get('/due', async (req, res) => {
  res.json(await dueCards(req.db));
});

router.post('/:id/review', async (req, res) => {
  res.json(await reviewCard(req.db, req.params.id, req.body ?? {}));
});

router.delete('/:id', async (req, res) => {
  await deleteCard(req.db, req.params.id);
  res.status(204).end();
});

export default router;
