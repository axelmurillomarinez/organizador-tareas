import { Router } from 'express';
import { listSubjects, createSubject, renameSubject, deleteSubject } from '../services/subjects.service.js';

// «Mis materias» (fase 12). Montado en /api/subjects.
const router = Router();

router.get('/', async (req, res) => {
  res.json(await listSubjects(req.db));
});

router.post('/', async (req, res) => {
  res.status(201).json(await createSubject(req.db, req.user.id, req.body ?? {}));
});

router.patch('/:id', async (req, res) => {
  res.json(await renameSubject(req.db, req.params.id, req.body ?? {}));
});

router.delete('/:id', async (req, res) => {
  res.json(await deleteSubject(req.db, req.params.id));
});

export default router;
