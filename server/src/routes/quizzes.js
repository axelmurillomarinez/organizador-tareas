import { Router } from 'express';
import * as quizzes from '../services/quizzes.service.js';
import { getProgress } from '../services/progress.service.js';

// Cuestionarios. Montado en /api/quizzes. Los resultados de una clase están en /api/groups/:id/quiz-results.
const router = Router();

router.get('/', async (req, res) => {
  res.json(await quizzes.listQuizzes(req.db, req.query));
});

router.post('/', async (req, res) => {
  res.status(201).json(await quizzes.createQuiz(req.db, req.body ?? {}));
});

router.get('/:id', async (req, res) => {
  res.json(await quizzes.getQuiz(req.db, req.params.id));
});

router.put('/:id', async (req, res) => {
  res.json(await quizzes.updateQuiz(req.db, req.params.id, req.body ?? {}));
});

router.delete('/:id', async (req, res) => {
  res.json(await quizzes.deleteQuiz(req.db, req.params.id));
});

// Contesta el cuestionario. Devuelve la calificación, qué estuvo bien, la respuesta correcta de cada pregunta y el
// progreso actualizado (rango y barra de XP), por si ganó un punto de rango.
router.post('/:id/submit', async (req, res) => {
  const result = await quizzes.submitQuiz(req.db, req.params.id, req.body ?? {});
  res.json({ ...result, progress: await getProgress(req.db, req.user.id) });
});

export default router;
