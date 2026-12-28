// ¿Hay que quitar las animaciones? Sí si el dispositivo lo pide o si la persona lo activó en «Accesibilidad»
// (data-motion="reduce" en <html>). Sin importaciones, para que lo use cualquier módulo sin ciclos.
export const prefersReducedMotion = () =>
  document.documentElement.dataset.motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
