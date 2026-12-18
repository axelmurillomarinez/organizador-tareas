import { env } from '../config/env.js';

// Qué puede cargar y a dónde puede conectarse la página. Va en modo SOLO REPORTE: el navegador no
// bloquea nada, solo anota las violaciones en la consola (pestaña Console, «[Report Only]»).
// Cuando no salga ninguna al usar la app, se puede pasar a Content-Security-Policy (bloquea).
// frame-ancestors no vale en solo reporte; el bloqueo de marcos lo hace X-Frame-Options.
// Con CAPTCHA configurado (fase 9C), el script y el marco de Turnstile vienen de Cloudflare.
const CLOUDFLARE = env.turnstileSiteKey ? 'https://challenges.cloudflare.com' : null;
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  CLOUDFLARE ? `script-src 'self' ${CLOUDFLARE}` : "script-src 'self'",
  CLOUDFLARE && `frame-src ${CLOUDFLARE}`,
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' ${new URL(env.supabaseUrl).origin}`, // el navegador habla con Supabase Auth
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
]
  .filter(Boolean)
  .join('; ');

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy-Report-Only': CONTENT_SECURITY_POLICY,
};

export function securityHeaders(req, res, next) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  next();
}
