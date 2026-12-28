import { prefersReducedMotion } from './motion.js';

// Confeti de celebración: código propio con canvas, sin librerías.
// Sale en abanico desde el centro de la pantalla, cae por gravedad y se desvanece solo.

const DURATION_MS = 2500;
const FADE_MS = 500; // el tramo final en que las piezas se desvanecen
const GRAVITY = 0.35;
const COLORS = ['#7c3aed', '#a78bfa', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#facc15'];

// Colores propios de cada estilo (data-style en <html>); Clásico usa los de arriba.
const STYLE_COLORS = {
  pop: ['#c4005a', '#ffd23f', '#111111', '#ff6fa8', '#00a6a6', '#ff7a00', '#7c3aed', '#ffeb99'],
  neon: ['#2ee6ff', '#7a5cff', '#ff3df2', '#39ff88', '#ffe44d', '#3d4fd1', '#00b8d4', '#ff5c8a'],
  pastel: ['#5fcfc0', '#f48fb1', '#ffb74d', '#9575cd', '#81c784', '#64b5f6', '#e57373', '#ffd54f'],
};

let stopCurrent = null; // termina el confeti que esté en curso

export function launchConfetti() {
  // Si el dispositivo pide reducir el movimiento, no hay animación (solo el aviso).
  if (prefersReducedMotion()) return;

  stopCurrent?.();

  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  document.body.append(canvas);

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const colors = STYLE_COLORS[document.documentElement.dataset.style] ?? COLORS;
  const count = width < 600 ? 90 : 150;
  const particles = Array.from({ length: count }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9; // hacia arriba, en abanico
    const speed = 6 + Math.random() * 7;
    return {
      x: width / 2,
      y: height * 0.45,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 5,
      h: 4 + Math.random() * 4,
      rotation: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)],
    };
  });

  const start = performance.now();
  let last = start;
  let frame = 0;

  function stop() {
    cancelAnimationFrame(frame);
    canvas.remove();
    if (stopCurrent === stop) stopCurrent = null;
  }
  stopCurrent = stop;

  function tick(now) {
    const elapsed = now - start;
    if (elapsed >= DURATION_MS) {
      stop();
      return;
    }

    // "step" mide cuántos cuadros de 60 fps pasaron, para que la velocidad no dependa de la pantalla
    const step = Math.min(Math.max((now - last) / (1000 / 60), 0), 3);
    last = now;
    const alpha = elapsed > DURATION_MS - FADE_MS ? (DURATION_MS - elapsed) / FADE_MS : 1;

    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = alpha;
    for (const p of particles) {
      p.vx *= 0.985 ** step;
      p.vy = p.vy * 0.99 ** step + GRAVITY * step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.rotation += p.spin * step;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}
