import { Router } from 'express';
import * as tasks from '../services/tasks.service.js';
import * as pomodoro from '../services/pomodoro.service.js';
import * as notes from '../services/notes.service.js';
import * as cards from '../services/cards.service.js';
import { getProgress } from '../services/progress.service.js';

const router = Router();

// --- Tareas ---
router.get('/', async (req, res) => {
  res.json(await tasks.listTasks(req.db, { status: req.query.status }));
});

router.post('/', async (req, res) => {
  res.status(201).json(await tasks.createTask(req.db, req.user.id, req.body ?? {}));
});

router.get('/:id', async (req, res) => {
  res.json(await tasks.getTask(req.db, req.params.id));
});

router.patch('/:id', async (req, res) => {
  res.json(await tasks.updateTask(req.db, req.params.id, req.body ?? {}));
});

router.delete('/:id', async (req, res) => {
  await tasks.deleteTask(req.db, req.params.id);
  res.status(204).end();
});

// Completa la tarea y devuelve también el progreso actualizado (rango y barra de XP)
router.post('/:id/complete', async (req, res) => {
  const task = await tasks.completeTask(req.db, req.params.id);
  const progress = await getProgress(req.db, req.user.id);
  res.json({ task, progress });
});

// --- Pomodoro ---
router.get('/:id/pomodoro', async (req, res) => {
  res.json(await pomodoro.listSessions(req.db, req.params.id));
});

router.post('/:id/pomodoro', async (req, res) => {
  res.status(201).json(
    await pomodoro.createSession(req.db, req.user.id, req.params.id, req.body ?? {}),
  );
});

// --- Notas (Cornell / Feynman) ---
router.get('/:id/notes', async (req, res) => {
  res.json(await notes.getNote(req.db, req.params.id));
});

router.put('/:id/notes', async (req, res) => {
  res.json(await notes.saveNote(req.db, req.user.id, req.params.id, req.body ?? {}));
});

// --- Tarjetas (Active Recall) ---
router.get('/:id/cards', async (req, res) => {
  res.json(await cards.listCards(req.db, req.params.id));
});

router.post('/:id/cards', async (req, res) => {
  res.status(201).json(await cards.createCard(req.db, req.user.id, req.params.id, req.body ?? {}));
});

export default router;
