// Copia la librería de Supabase (versión ya instalada en node_modules) a client/vendor/, para servirla
// desde la propia app. Se corre a mano después de instalar o actualizar @supabase/supabase-js:
//   cd server && npm run vendor
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const library = fileURLToPath(new URL('../node_modules/@supabase/supabase-js/', import.meta.url));
const folder = fileURLToPath(new URL('../../client/vendor/', import.meta.url));

if (!existsSync(`${library}package.json`)) {
  console.error('No se encontró la librería. Ejecuta primero "npm install" en server/.');
  process.exit(1);
}
// El paquete declara cuál es su archivo de navegador (un solo archivo UMD que define window.supabase).
const { jsdelivr, unpkg, version } = JSON.parse(readFileSync(`${library}package.json`, 'utf8'));
const source = `${library}${jsdelivr ?? unpkg ?? 'dist/umd/supabase.js'}`;

if (!existsSync(source)) {
  console.error(`No se encontró el archivo de navegador de la librería (${source}).`);
  process.exit(1);
}
mkdirSync(folder, { recursive: true });
cpSync(source, `${folder}supabase.js`);
console.log(`Listo: client/vendor/supabase.js (supabase-js ${version}). Súbelo al repositorio: git add client/vendor/supabase.js`);
