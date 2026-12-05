import { Router } from 'express';
import { getProfile, updateProfile } from '../services/profile.service.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await getProfile(req.db, req.user.id));
});

router.patch('/', async (req, res) => {
  res.json(await updateProfile(req.db, req.user.id, req.body ?? {}));
});

export default router;
