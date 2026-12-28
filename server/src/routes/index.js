import { Router } from 'express';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { limitPerUser } from '../middleware/rateLimit.js';
import tasksRouter from './tasks.js';
import cardsRouter from './cards.js';
import techniquesRouter from './techniques.js';
import progressRouter from './progress.js';
import ranksRouter from './ranks.js';
import preferencesRouter from './preferences.js';
import profileRouter from './profile.js';
import onlineRouter from './online.js';
import groupsRouter from './groups.js';
import accountRouter from './account.js';
import errorReportsRouter from './errorReports.js';
import subjectsRouter from './subjects.js';
import photosRouter from './photos.js';
import quizzesRouter from './quizzes.js';
import statsRouter from './stats.js';

const router = Router();

// Pública: sirve para comprobar que el servidor está arriba
router.get('/health', (req, res) => {
  res.json({ ok: true });
});

// Pública: el navegador necesita la URL y la clave publishable de Supabase para el login, y la clave de sitio
// de Turnstile (o null: sin CAPTCHA). Es seguro exponerlas; env.js impide arrancar con una clave secreta de Supabase.
router.get('/config', (req, res) => {
  res.json({ supabaseUrl: env.supabaseUrl, supabaseAnonKey: env.supabaseAnonKey, turnstileSiteKey: env.turnstileSiteKey });
});

// Todo lo demás exige sesión, y cada persona tiene un tope de peticiones por minuto
router.use(requireAuth);
router.use(limitPerUser);
router.use('/tasks', tasksRouter);
router.use('/cards', cardsRouter);
router.use('/techniques', techniquesRouter);
router.use('/progress', progressRouter);
router.use('/ranks', ranksRouter);
router.use('/preferences', preferencesRouter);
router.use('/profile', profileRouter);
router.use('/online', onlineRouter);
router.use('/groups', groupsRouter);
router.use('/account', accountRouter);
router.use('/error-reports', errorReportsRouter);
router.use('/subjects', subjectsRouter);
router.use('/photos', photosRouter);
router.use('/quizzes', quizzesRouter);
router.use('/stats', statsRouter);

export default router;
