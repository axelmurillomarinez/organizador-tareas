// Cliente de nuestra API REST: agrega el token del usuario a cada petición.
// Sin cuenta (modo local) no hay servidor: las mismas rutas se responden con los datos del dispositivo.
import { getAccessToken } from './auth.js';
import { FriendlyError, CONNECTION_MESSAGE, apiErrorMessage } from './errors.js';
import { LOCAL_MODE } from './local/mode.js';
import { localRequest } from './local/api.js';

// asBlob: devuelve el cuerpo de la respuesta como Blob (fotos). Un Blob como cuerpo se envía tal cual (fotos JPEG).
async function request(method, path, body, { asBlob = false } = {}) {
  if (LOCAL_MODE) return localRequest(method, path, body);
  const isBlob = body instanceof Blob;
  const token = await getAccessToken();

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        'Content-Type': isBlob ? body.type : 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : isBlob ? body : JSON.stringify(body),
    });
  } catch {
    throw new FriendlyError(CONNECTION_MESSAGE);
  }

  if (response.status === 204) return null;
  if (asBlob && response.ok) return response.blob();

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('auth:expired'));
    const error = new FriendlyError(apiErrorMessage(response.status, data.error));
    error.status = response.status;
    throw error;
  }
  return data;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body = {}) => request('PUT', path, body),
  patch: (path, body = {}) => request('PATCH', path, body),
  delete: (path) => request('DELETE', path),
  // Fotos (fase 12): subir un JPEG tal cual y bajar sus bytes
  upload: (path, blob) => request('PUT', path, blob),
  blob: (path) => request('GET', path, undefined, { asBlob: true }),
};
