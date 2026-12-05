// Avatares del perfil. En la cuenta se guarda la CLAVE (key), no el emoji: así se puede cambiar
// el dibujo sin tocar datos. Estas claves deben ser las mismas que AVATAR_KEYS en
// server/src/services/profile.service.js (una prueba lo comprueba).
export const AVATARS = [
  { key: 'zorro', emoji: '🦊', label: 'Zorro' },
  { key: 'panda', emoji: '🐼', label: 'Panda' },
  { key: 'gato', emoji: '🐱', label: 'Gato' },
  { key: 'perro', emoji: '🐶', label: 'Perro' },
  { key: 'buho', emoji: '🦉', label: 'Búho' },
  { key: 'pulpo', emoji: '🐙', label: 'Pulpo' },
  { key: 'rana', emoji: '🐸', label: 'Rana' },
  { key: 'koala', emoji: '🐨', label: 'Koala' },
  { key: 'leon', emoji: '🦁', label: 'León' },
  { key: 'cohete', emoji: '🚀', label: 'Cohete' },
  { key: 'estrella', emoji: '⭐', label: 'Estrella' },
  { key: 'libro', emoji: '📚', label: 'Libros' },
];

export const DEFAULT_AVATAR = 'estrella';

// Perfil que se usa cuando todavía no hay nada guardado o no se pudo cargar.
export const DEFAULT_PROFILE = { nickname: null, avatar: DEFAULT_AVATAR };

const BY_KEY = new Map(AVATARS.map((avatar) => [avatar.key, avatar]));

// Una clave desconocida (por ejemplo, un avatar que se quitó de la lista) se muestra como el de por defecto.
function find(key) {
  return BY_KEY.get(key) ?? BY_KEY.get(DEFAULT_AVATAR);
}

export const avatarEmoji = (key) => find(key).emoji;
export const avatarLabel = (key) => find(key).label;
