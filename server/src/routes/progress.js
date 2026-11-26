import { Router } from 'express';
import { getProgress } from '../services/progress.service.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await getProgress(req.db, req.user.id));
});

export default router;
