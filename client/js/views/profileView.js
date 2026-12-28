import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { downloadJson, h, todayStamp, toast } from '../ui.js';
import { createNavMenu, backLink } from '../nav.js';
import { AVATARS, avatarEmoji, avatarLabel } from '../avatars.js';
import { LOCAL_MODE } from '../local/mode.js';
import { signOut } from '../auth.js';
import { stopFocus } from '../focus.js';
import { CONFIRM_WORD, NOTICE_VERSION } from '../privacyNotice.js';
import { setShowStudying, acceptCurrentNotice } from '../studying.js';
import { askDeleteAccount, openNoticeDialog } from '../onlineDialogs.js';
import { askTeacherCode } from '../socialDialogs.js';
import { photoUrl, forgetPhoto, uploadPhoto } from '../photos.js';

// Pantalla de perfil: avatar y apodo. Se guarda con el botón «Guardar» (no hay guardado automático).
// Aquí nunca se usa el correo ni display_name: el único nombre de la persona es su apodo.
export async function buildProfile() {
  let saved = await api.get('/profile'); // { nickname, avatar } (si falla, main.js ofrece «Reintentar»)
  let avatar = saved.avatar;
  let photoId = saved.photo ?? null; // foto de perfil (se sube y se quita aparte, no con «Guardar»)
  let saving = false;

  // ---------- Vista previa ----------
  const previewAvatar = h('span', { class: 'avatar avatar-lg', 'aria-hidden': 'true' });
  const previewName = h('p', { class: 'profile-preview-name' });
  const previewHint = h('p', { class: 'muted small' });

  // Con foto de perfil se ve la foto; si no, el dibujo elegido
  function paintPreviewAvatar() {
    previewAvatar.textContent = avatarEmoji(avatar);
    if (!photoId) return;
    const shownId = photoId;
    photoUrl(shownId)
      .then((url) => {
        if (photoId === shownId) previewAvatar.replaceChildren(h('img', { class: 'avatar-img', src: url, alt: '' }));
      })
      .catch(() => {});
  }

  function renderPreview() {
    const nickname = input.value.trim();
    paintPreviewAvatar();
    previewName.textContent = nickname || 'Sin apodo';
    previewName.classList.toggle('muted', !nickname);
    previewHint.textContent = avatarLabel(avatar);
  }

  // ---------- Avatar ----------
  const options = AVATARS.map(({ key, emoji, label }) => {
    const radio = h('input', {
      type: 'radio',
      name: 'avatar',
      value: key,
      checked: key === avatar,
      'aria-label': label,
      onchange: () => {
        avatar = key;
        update();
      },
    });
    return h('label', { class: 'avatar-option', title: label }, radio, h('span', { class: 'avatar-face', 'aria-hidden': 'true' }, emoji));
  });
  const picker = h(
    'fieldset',
    { class: 'avatar-picker' },
    h('legend', {}, 'Avatar'),
    h('div', { class: 'avatar-grid' }, ...options),
  );

  // ---------- Apodo ----------
  const input = h('input', {
    type: 'text',
    id: 'nickname',
    maxlength: 20,
    autocomplete: 'off',
    autocapitalize: 'words',
    spellcheck: 'false',
    'aria-describedby': 'nickname-hint nickname-error',
    value: saved.nickname ?? '',
    oninput: () => {
      clearError();
      update();
    },
  });
  const error = h('p', { class: 'form-error', id: 'nickname-error', role: 'alert', hidden: true });

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }
  function clearError() {
    error.textContent = '';
    error.hidden = true;
  }

  // ---------- Guardar ----------
  const saveButton = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Guardar');

  const isDirty = () => input.value !== (saved.nickname ?? '') || avatar !== saved.avatar;

  function update() {
    renderPreview();
    saveButton.disabled = saving || !isDirty();
  }

  async function save(event) {
    event.preventDefault();
    if (saving || !isDirty()) return;
    const sent = input.value;
    const body = {};
    if (sent !== (saved.nickname ?? '')) body.nickname = sent;
    if (avatar !== saved.avatar) body.avatar = avatar;

    saving = true;
    saveButton.textContent = 'Guardando…';
    update();
    clearError();
    try {
      saved = await api.patch('/profile', body);
      // El servidor limpia el apodo (espacios de más): se muestra tal como quedó, salvo que la
      // persona ya haya seguido escribiendo mientras se guardaba (entonces se respeta lo nuevo)
      if (input.value === sent) input.value = saved.nickname ?? '';
      toast('Perfil guardado', 'success');
    } catch (err) {
      showError(userMessage(err));
    } finally {
      saving = false;
      saveButton.textContent = 'Guardar';
      update();
    }
  }

  // ---------- Privacidad y datos (solo con cuenta) ----------
  // Borrar la cuenta quita todo en el servidor; aquí se apaga el enfoque guardado en el dispositivo y
  // se cierra la sesión (la cuenta ya no existe).
  async function onDeleteAccount() {
    const deleted = await askDeleteAccount({
      onConfirm: async (password) => {
        await api.post('/account/delete', { confirm: CONFIRM_WORD, password });
      },
    });
    if (!deleted) return;
    stopFocus();
    toast('Tu cuenta y tus datos se borraron', 'success');
    await signOut();
  }

  // Descargar mis datos: el servidor arma el archivo y aquí solo se baja. No pide contraseña (con la sesión
  // abierta ya se ven las tareas); el archivo solo suma el correo de la persona.
  async function onExport(event) {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Preparando…';
    try {
      const data = await api.get('/account/export');
      downloadJson(JSON.stringify(data, null, 2), `organizador-mis-datos-${todayStamp()}.json`);
      toast('Tus datos se descargaron', 'success');
    } catch (err) {
      toast(userMessage(err), 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Descargar mis datos';
    }
  }

  // «Estudiando ahora» (opcional, apagado por omisión): que tus amigos vean cuándo estás en un bloque de enfoque.
  // Necesita el modo online y el aviso vigente; el servidor lo vuelve a comprobar.
  const studyingBox = h('div', { class: 'stack' });
  let online = null;
  function paintStudying() {
    if (!online) return studyingBox.replaceChildren();
    if (online.enabled !== true) {
      return studyingBox.replaceChildren(h('p', { class: 'muted small' }, 'Estudiando ahora (opcional): activa el modo online en «Amigos» para poder usarlo.'));
    }
    if ((online.notice_version ?? 0) < NOTICE_VERSION) {
      return studyingBox.replaceChildren(
        h('p', { class: 'muted small' }, 'Estudiando ahora (opcional): para usarlo hay que aceptar el aviso de privacidad actualizado.'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: async () => ((online = (await acceptCurrentNotice().catch((e) => (toast(userMessage(e), 'error'), null))) ?? online), paintStudying()) }, 'Ver y aceptar el aviso'),
      );
    }
    studyingBox.replaceChildren(
      h(
        'label',
        { class: 'check-row' },
        h('input', {
          type: 'checkbox',
          checked: online.show_studying === true,
          onchange: async (event) => {
            const box = event.currentTarget;
            box.disabled = true;
            try {
              online = await setShowStudying(box.checked);
            } catch (error) {
              box.checked = !box.checked;
              toast(userMessage(error), 'error');
            }
            box.disabled = false;
          },
        }),
        h('span', {}, 'Mostrar a mis amigos cuando estoy en un bloque de enfoque'),
      ),
      h('p', { class: 'muted small' }, 'Solo lo ven amigos que también lo activaron: tu apodo y avatar, nunca qué estudias. Sale solo mientras corre el bloque.'),
    );
  }
  if (!LOCAL_MODE) {
    api.get('/online').then((state) => ((online = state), paintStudying())).catch(() => {});
  }

  const privacy = LOCAL_MODE
    ? null
    : h(
        'section',
        { class: 'card stack' },
        h('h2', {}, 'Privacidad y datos'),
        h('p', { class: 'muted small' }, 'Si activas el modo online, tus amigos solo ven tu apodo, avatar y rango. Nunca tu correo ni tus tareas.'),
        studyingBox,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: openNoticeDialog }, 'Leer el aviso de privacidad'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: onExport }, 'Descargar mis datos'),
        h('button', { type: 'button', class: 'btn btn-danger btn-block', onclick: onDeleteAccount }, 'Borrar mi cuenta y mis datos'),
      );

  // ---------- Foto de perfil (solo con cuenta) ----------
  // La foto se reduce en el navegador (photos.js) y la sube el servidor. La ven tus amigos y tus compañeros de clase o
  // grupo si tienes el modo online activo y aceptaste el aviso de privacidad vigente; los demás ven tu avatar.
  const photoStatus = h('p', { class: 'muted small', role: 'status' });
  const photoInput = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'profile-photo-input', onchange: onPhoto });
  const removePhoto = h('button', { type: 'button', class: 'btn btn-ghost', onclick: onRemovePhoto }, 'Quitar foto');
  const photoLabel = h('label', { class: 'btn btn-ghost', for: 'profile-photo-input' }, '');
  function paintPhotoButtons() {
    photoLabel.textContent = photoId ? 'Cambiar foto' : 'Subir foto';
    removePhoto.hidden = !photoId;
  }
  async function onPhoto() {
    const file = photoInput.files[0];
    photoInput.value = '';
    if (!file) return;
    photoStatus.textContent = 'Reduciendo y subiendo la foto…';
    try {
      const old = photoId;
      const uploaded = await uploadPhoto(file, 'kind=profile');
      if (old) forgetPhoto(old);
      photoId = uploaded.id;
      photoStatus.textContent = '';
      toast('Foto de perfil guardada', 'success');
    } catch (err) {
      photoStatus.textContent = '';
      toast(userMessage(err), 'error');
    }
    paintPhotoButtons();
    renderPreview();
  }
  async function onRemovePhoto() {
    if (!photoId || !confirm('¿Quitar tu foto de perfil? Volverán a verte con tu avatar.')) return;
    try {
      await api.delete(`/photos/${photoId}`);
      forgetPhoto(photoId);
      photoId = null;
      toast('Foto quitada', 'success');
    } catch (err) {
      toast(userMessage(err), 'error');
    }
    paintPhotoButtons();
    renderPreview();
  }
  paintPhotoButtons();
  const photoBox = LOCAL_MODE
    ? null
    : h(
        'section',
        { class: 'card stack' },
        h('h2', {}, 'Foto de perfil'),
        h('p', { class: 'muted small' }, 'Opcional. La ven tus amigos y tus compañeros de clase o grupo (con el modo online activo); los demás ven tu avatar. Usa una foto tuya en la que te sientas cómodo y no subas fotos de otras personas. Se reduce en tu dispositivo y no guarda ubicación ni datos de la cámara.'),
        h('div', { class: 'row' }, photoLabel, photoInput, removePhoto),
        photoStatus,
      );

  // ---------- Cuenta de maestro (solo con cuenta) ----------
  // Un código de maestro de un solo uso (lo genera quien administra la app) activa la cuenta para crear clases.
  // Si no se puede saber (error de red o servidor sin la fase 11A), la tarjeta no sale.
  let isTeacher = LOCAL_MODE ? null : await api.get('/groups/teacher').then((t) => t.is_teacher === true, () => null);
  const teacherBox = h('section', { class: 'card stack' });

  async function onBecomeTeacher() {
    const done = await askTeacherCode({ onSubmit: (code) => api.post('/groups/teacher', { code }) });
    if (!done) return;
    isTeacher = true;
    toast('Tu cuenta ya es de maestro', 'success');
    renderTeacher();
  }

  function renderTeacher() {
    teacherBox.replaceChildren(
      isTeacher
        ? h('div', { class: 'card-head' }, h('h2', {}, 'Cuenta de maestro'), h('span', { class: 'chip chip-accent' }, 'Maestro'))
        : h('h2', {}, 'Soy maestro'),
      isTeacher
        ? h('p', { class: 'muted small' }, 'Crea tus clases en «Ver grupos», en el inicio. Cada clase tiene su código y su temario.')
        : h('p', { class: 'muted small' }, 'Si te dieron un código de maestro, actívalo para crear clases con su temario.'),
      // '' y no false: replaceChildren escribe el texto «false» si recibe false
      isTeacher ? '' : h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: onBecomeTeacher }, 'Activar código de maestro'),
    );
  }
  if (isTeacher !== null) renderTeacher();

  // ---------- Armado de la pantalla ----------
  const nav = createNavMenu();
  const form = h(
    'form',
    { class: 'card stack', novalidate: true, onsubmit: save },
    h('div', { class: 'profile-preview' }, previewAvatar, h('div', {}, previewName, previewHint)),
    picker,
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'nickname' }, 'Apodo (opcional)'),
      input,
      h('p', { class: 'muted small', id: 'nickname-hint' }, 'De 2 a 20 caracteres: letras, números, espacios y los signos _ . -'),
      error,
    ),
    saveButton,
  );

  const el = h(
    'div',
    { class: 'view' },
    h('header', { class: 'topbar' }, backLink(), nav.el),
    h('h1', {}, 'Tu perfil'),
    form,
    photoBox,
    isTeacher === null ? null : teacherBox,
    privacy,
  );

  update();

  return { el, cleanup: () => nav.destroy() };
}
