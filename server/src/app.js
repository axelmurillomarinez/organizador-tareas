import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { securityHeaders } from './middleware/securityHeaders.js';

// La carpeta client/ está al lado de server/
const clientDir = fileURLToPath(new URL('../../client', import.meta.url));

const app = express();

app.disable('x-powered-by');
app.use(securityHeaders); // también en el frontend estático, no solo en /api
app.use(cors({ origin: env.corsOrigins }));
app.use(express.json({ limit: '100kb' }));

app.use('/api', routes);

// Frontend (HTML, CSS, JS, manifest y service worker)
app.use(express.static(clientDir));

app.use(notFound);
app.use(errorHandler);

export default app;
