import { Router } from 'express';
import { listRanks } from '../services/ranks.service.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await listRanks(req.db));
});

export default router;
