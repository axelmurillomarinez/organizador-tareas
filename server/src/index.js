import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import app from './app.js';
import { env } from './config/env.js';

app.listen(env.port, () => {
  console.log(`API escuchando en http://localhost:${env.port}/api`);
});

// La librería de Supabase se sirve desde el propio proyecto (no desde un CDN). Sin este archivo no se puede iniciar sesión.
if (!existsSync(fileURLToPath(new URL('../../client/vendor/supabase.js', import.meta.url)))) {
  console.warn('[arranque] Falta client/vendor/supabase.js: ejecuta "npm run vendor" en server/ y sube el archivo al repositorio.');
}
