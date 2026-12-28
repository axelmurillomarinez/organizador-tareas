import { h } from './ui.js';

// «Leer en voz alta» (fase 13): usa la voz del propio navegador (speechSynthesis). El texto no sale del dispositivo.
// Si el navegador no tiene voz, los botones no aparecen. Se calla al cambiar de pantalla (main.js llama a stopSpeaking).
export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';

let playing = null; // el botón que está leyendo ahora

export function stopSpeaking() {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
  playing?.classList.remove('speaking');
  playing = null;
}

// getText() devuelve lo que se lee (se pide al tocar, por si el texto cambió). null si el navegador no lee en voz alta.
export function speakButton(getText, label = 'Escuchar') {
  if (!speechSupported()) return null;
  const button = h('button', { type: 'button', class: 'btn btn-ghost btn-speak', 'aria-label': label }, '🔊 Escuchar');
  button.addEventListener('click', () => {
    const wasMine = playing === button;
    stopSpeaking();
    const text = String(getText() ?? '').trim();
    if (wasMine || !text) return; // tocarlo otra vez lo detiene
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-MX';
    const done = () => {
      if (playing === button) stopSpeaking();
    };
    utterance.onend = done;
    utterance.onerror = done;
    playing = button;
    button.classList.add('speaking');
    window.speechSynthesis.speak(utterance);
  });
  return button;
}
