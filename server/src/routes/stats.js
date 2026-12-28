import { Router } from 'express';
import { getWeekSummary } from '../services/stats.service.js';

// Montado en /api/stats.
const router = Router();

router.get('/week', async (req, res) => {
  res.json(await getWeekSummary(req.db));
});

export default router;
