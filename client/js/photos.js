// Fotos (fase 12): apuntes y temarios de una materia, temario de una clase y foto de perfil. Solo con cuenta.
// La foto se reduce AQUÍ, en el navegador (unos 250 KB): al redibujarla en un canvas se pierden también los datos
// ocultos (ubicación, cámara). El servidor la vuelve a revisar y limpiar. Las fotos son privadas: se piden con la
// sesión y se muestran con una dirección temporal (blob:) que existe solo en esta pestaña.
import { api } from './api.js';
import { FriendlyError } from './errors.js';
import { h, toast } from './ui.js';
import { avatarEmoji } from './avatars.js';
import { openDialog } from './onlineDialogs.js';

export const TARGET_BYTES = 250 * 1024; // a esto se intenta reducir
export const MAX_BYTES = 600000; // tope del servidor y de la base de datos
export const MAX_SIDE = 1600; // lado más largo, en píxeles
export const MAX_PHOTOS = 20; // fotos de apuntes y temarios por cuenta

const UNREADABLE = 'No se pudo leer esa foto. Prueba con otra en formato JPG o PNG.';

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new FriendlyError(UNREADABLE));
    };
    img.src = url;
  });
}

const toBlob = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

// File (la foto elegida) → Blob JPEG de unos 250 KB. Lanza un FriendlyError si no es una imagen o no se puede reducir.
export async function shrinkPhoto(file) {
  if (!file || !/^image\//.test(file.type)) throw new FriendlyError('Elige una foto (imagen).');
  const img = await loadImage(file); // el navegador ya la voltea según su orientación
  let scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  let blob = null;
  for (let round = 0; round < 8; round += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // las fotos con transparencia (PNG) quedan sobre blanco
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.7, 0.58, 0.46]) {
      blob = await toBlob(canvas, quality);
      if (blob && blob.size <= TARGET_BYTES) return blob;
    }
    scale *= 0.8;
  }
  if (blob && blob.size <= MAX_BYTES) return blob;
  throw new FriendlyError('No se pudo reducir esa foto lo suficiente. Prueba con otra.');
}

// params: 'kind=subject&subject_id=…' | 'kind=class&group_id=…' | 'kind=profile'. Devuelve { id, bytes }.
export async function uploadPhoto(file, params) {
  const blob = await shrinkPhoto(file);
  return api.upload(`/photos?${params}`, blob);
}

// ---------- Mostrar fotos ----------
const urls = new Map(); // id de la foto → promesa de su dirección temporal
export function photoUrl(id) {
  if (!urls.has(id)) {
    const loading = api.blob(`/photos/${id}/file`).then((blob) => URL.createObjectURL(blob));
    loading.catch(() => urls.delete(id)); // si falla, la próxima vez se vuelve a intentar
    urls.set(id, loading);
  }
  return urls.get(id);
}
export function forgetPhoto(id) {
  urls.get(id)?.then((url) => URL.revokeObjectURL(url));
  urls.delete(id);
}

// <img> que se llena cuando llega la foto
export function photoImg(id, alt, className = 'photo-img') {
  const img = h('img', { class: className, alt, loading: 'lazy' });
  photoUrl(id).then((url) => (img.src = url)).catch(() => img.replaceWith(h('span', { class: 'muted small' }, 'No se pudo cargar la foto')));
  return img;
}

// Avatar de una persona: su foto si la hay (y se puede ver) o su dibujo. person: { avatar, photo? }.
// className: 'avatar-lg' para el grande.
export function avatarNode(person, className = '') {
  const el = h('span', { class: `avatar ${className}`.trim(), 'aria-hidden': 'true' }, avatarEmoji(person.avatar));
  if (person.photo) {
    photoUrl(person.photo)
      .then((url) => el.replaceChildren(h('img', { class: 'avatar-img', src: url, alt: '' })))
      .catch(() => {}); // sin foto se queda el dibujo
  }
  return el;
}

// ---------- Galería de fotos de una materia o de una clase ----------
// params: { subject_id } o { group_id }. canUpload / canDelete: quién puede subir y borrar.
export function buildPhotoGallery({ params, canUpload, canDelete, title, hint }) {
  const kind = params.subject_id ? 'subject' : 'class';
  const query = params.subject_id ? `subject_id=${params.subject_id}` : `group_id=${params.group_id}`;
  const grid = h('div', { class: 'photo-grid' });
  const status = h('p', { class: 'muted small', role: 'status' });
  const input = h('input', {
    type: 'file',
    accept: 'image/*',
    class: 'sr-only',
    id: `photo-input-${kind}`,
    onchange: onPick,
  });
  const pick = h('label', { class: 'btn btn-ghost', for: `photo-input-${kind}` }, 'Subir foto');
  let photos = [];

  function draw() {
    grid.replaceChildren(
      ...photos.map((p) =>
        h('button', { type: 'button', class: 'photo-thumb', 'aria-label': 'Ver foto', onclick: () => openPhoto(p) }, photoImg(p.id, 'Foto de apuntes', 'photo-thumb-img')),
      ),
    );
    status.textContent = photos.length ? '' : 'Aún no hay fotos.';
  }

  async function openPhoto(photo) {
    const removed = await openDialog({
      title: 'Foto',
      className: 'photo-dialog',
      build: (close) => [
        photoImg(photo.id, 'Foto ampliada', 'photo-full'),
        canDelete &&
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-danger btn-block',
              onclick: async () => {
                if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
                try {
                  await api.delete(`/photos/${photo.id}`);
                  forgetPhoto(photo.id);
                  close(true);
                } catch (error) {
                  toast(error.message, 'error');
                }
              },
            },
            'Borrar foto',
          ),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cerrar'),
      ],
    });
    if (removed) {
      photos = photos.filter((p) => p.id !== photo.id);
      draw();
    }
  }

  async function onPick() {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    pick.setAttribute('aria-disabled', 'true');
    status.textContent = 'Reduciendo y subiendo la foto…';
    try {
      await uploadPhoto(file, `kind=${kind}&${query}`);
      photos = await api.get(`/photos?${query}`);
      draw();
      toast('Foto guardada', 'success');
    } catch (error) {
      status.textContent = '';
      toast(error.message, 'error');
      draw();
    } finally {
      pick.removeAttribute('aria-disabled');
    }
  }

  const el = h(
    'section',
    { class: 'stack', 'aria-label': title },
    h('h3', {}, title),
    hint && h('p', { class: 'muted small' }, hint),
    canUpload && h('div', { class: 'row' }, pick, input),
    status,
    grid,
  );
  status.textContent = 'Cargando fotos…';
  api
    .get(`/photos?${query}`)
    .then((list) => {
      photos = list;
      draw();
    })
    .catch((error) => (status.textContent = error.message));
  return { el };
}
