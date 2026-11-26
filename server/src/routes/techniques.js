import { Router } from 'express';
import { listTechniques } from '../services/techniques.service.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await listTechniques(req.db));
});

export default router;
