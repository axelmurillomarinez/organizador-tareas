import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Revisa tu archivo server/.env`);
  }
  return value;
}

// Esta clave se entrega al navegador (GET /api/config), así que nunca debe ser una clave secreta.
function assertNotSecretKey(key) {
  const fail = () => {
    throw new Error(
      'SUPABASE_ANON_KEY parece una clave secreta (service_role / sb_secret_). ' +
        'Usa la clave publishable (sb_publishable_…) o la anon.',
    );
  };

  if (key.startsWith('sb_secret_')) fail();

  const parts = key.split('.');
  if (parts.length === 3) {
    let payload = {};
    try {
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      // no es un JWT legible: no es una clave legacy, se deja pasar
    }
    if (payload.role === 'service_role') fail();
  }
}

const supabaseAnonKey = required('SUPABASE_ANON_KEY');
assertNotSecretKey(supabaseAnonKey);

// Clave pública del widget de Cloudflare Turnstile (opcional, fase 9C). Sin ella la pantalla de acceso no muestra
// ningún CAPTCHA. Se entrega al navegador (GET /api/config): la clave SECRETA va solo en el panel de Supabase.
function turnstileSiteKeyFromEnv() {
  const key = process.env.TURNSTILE_SITE_KEY?.trim();
  if (!key) return null;
  if (!/^[0-9A-Za-z_-]{8,64}$/.test(key)) {
    throw new Error('TURNSTILE_SITE_KEY no parece una clave de sitio de Turnstile (solo letras, números, _ y -). Revisa server/.env');
  }
  // shortcut: Cloudflare no documenta el largo de las claves; las secretas miden ~35 y las de sitio ~24, así que solo se avisa
  if (key.length > 30) console.warn('[config] TURNSTILE_SITE_KEY es muy larga: ¿pusiste la clave SECRETA? La de sitio es la pública; la secreta va solo en Supabase.');
  return key;
}

export const env = {
  port: Number(process.env.PORT) || 3000,
  supabaseUrl: required('SUPABASE_URL'),
  supabaseAnonKey,
  turnstileSiteKey: turnstileSiteKeyFromEnv(),
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5500,http://127.0.0.1:5500')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};
