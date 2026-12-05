// Mensajes de error pensados para quien usa la app, no para quien la programa.
// Un FriendlyError ya trae un mensaje listo para mostrar. Cualquier otro error (un fallo
// inesperado del código) se muestra con un texto genérico y el detalle queda en la consola.

export class FriendlyError extends Error {}

export const CONNECTION_MESSAGE =
  'No se pudo conectar con el servidor. Revisa tu conexión a internet e inténtalo de nuevo en unos segundos.';
export const UNEXPECTED_MESSAGE = 'Ocurrió un error inesperado. Inténtalo de nuevo.';
const SERVER_DOWN_MESSAGE = 'El servidor no está disponible en este momento. Inténtalo de nuevo en unos segundos.';
const SERVER_ERROR_MESSAGE = 'Hubo un problema en el servidor. Inténtalo de nuevo en unos segundos.';
const RATE_LIMIT_MESSAGE = 'Demasiadas peticiones. Espera unos segundos e inténtalo de nuevo.';

// Mensaje para una respuesta con error de nuestra API. serverMessage es el texto que mandó el
// servidor (ya en español en los errores 4xx y en el 503 de la sesión), si es que mandó alguno.
export function apiErrorMessage(status, serverMessage) {
  const text = typeof serverMessage === 'string' && serverMessage.trim() ? serverMessage : null;
  if (status === 429) return RATE_LIMIT_MESSAGE;
  if (status === 502 || status === 503 || status === 504) return text ?? SERVER_DOWN_MESSAGE;
  if (status >= 500) return SERVER_ERROR_MESSAGE;
  return text ?? UNEXPECTED_MESSAGE;
}

// Texto que ve la persona cuando una pantalla no pudo cargar.
export function userMessage(error) {
  if (error instanceof FriendlyError) return error.message;
  console.error(error);
  return UNEXPECTED_MESSAGE;
}
