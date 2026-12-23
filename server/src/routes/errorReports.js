import { Router } from 'express';
import { submitErrorReport } from '../services/errorReports.service.js';

// Reportar un error. Montado en /api/error-reports.
const router = Router();

router.post('/', async (req, res) => {
  res.status(201).json(await submitErrorReport(req.db, req.body ?? {}));
});

export default router;
