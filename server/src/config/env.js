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

export const env = {
  port: Number(process.env.PORT) || 3000,
  supabaseUrl: required('SUPABASE_URL'),
  supabaseAnonKey,
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5500,http://127.0.0.1:5500')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};
