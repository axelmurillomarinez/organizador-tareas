import { Router } from 'express';
import { getPreferences, updatePreferences } from '../services/preferences.service.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await getPreferences(req.db, req.user.id));
});

router.patch('/', async (req, res) => {
  res.json(await updatePreferences(req.db, req.user.id, req.body ?? {}));
});

export default router;
