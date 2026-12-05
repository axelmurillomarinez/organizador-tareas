// Filtro básico de apodos ofensivos. NO es perfecto: frena las groserías más comunes y no pretende
// detectar todas las variantes (quien se lo proponga puede esquivarlo, por ejemplo pegando dos
// palabras). Para el resto están el bloqueo de personas y rechazar solicitudes.
//
// Este archivo es idéntico en el servidor (server/src/utils/nicknameFilter.js) y en el modo sin
// cuenta (client/js/local/nicknameFilter.js), y la base de datos tiene la misma lista en la función
// public.nickname_is_clean (db/schema.sql). Hay una prueba que comprueba que las tres coincidan:
// si cambias la lista, cámbiala en los tres lugares y corre en Supabase el
// «create or replace function public.nickname_is_clean» de schema.sql.
//
// Cómo funciona: el apodo se pasa a minúsculas ASCII, sin acentos y cambiando los números que
// imitan letras (0→o, 1→i, 3→e, 4→a, 5→s, 7→t, @→a, $→s). Es ofensivo si alguna palabra suelta
// (separada por espacios, números o signos) está en la lista, o si todo el apodo, sin separadores,
// es una de esas palabras (así se atrapa «p.u.t.o»). Las palabras se comparan completas: «Computadora»
// o «Vergara» no se bloquean.

export const OFFENSIVE_WORDS = [
  // español
  'cabron', 'cabrona', 'cabrones', 'chinga', 'chingada', 'chingadera', 'chingado', 'chingar',
  'chingatumadre', 'cojones', 'culera', 'culero', 'culeros', 'culo', 'culos', 'estupida',
  'estupido', 'hdp', 'hijueputa', 'idiota', 'imbecil', 'joto', 'jotos', 'mamada', 'mamadas',
  'mamon', 'mamona', 'marica', 'maricon', 'maricones', 'mierda', 'mierdas', 'mongolo',
  'pendeja', 'pendejada', 'pendejas', 'pendejo', 'pendejos', 'puta', 'putamadre', 'putas',
  'putita', 'putito', 'puto', 'putos', 'retrasada', 'retrasado', 'verga', 'vergas', 'zorra',
  // inglés y otros
  'asshole', 'bastard', 'bitch', 'bitches', 'cunt', 'faggot', 'fuck', 'fucker', 'fucking',
  'nazi', 'nigga', 'nigger', 'porn', 'porno', 'pussy', 'retard', 'shit', 'slut', 'whore',
];

// Letras con acento (mayúsculas y minúsculas) → letra sin acento, y números/signos que imitan letras.
// Se hace con una sola tabla, sin depender de la configuración regional de la base de datos.
export const FOLD_FROM =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + 'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ' + 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿ' + '@$013457';
export const FOLD_TO =
  'abcdefghijklmnopqrstuvwxyz' + 'aaaaaaceeeeiiiinooooouuuuy' + 'aaaaaaceeeeiiiinooooouuuuyy' + 'asoieast';

const FOLD = new Map(Array.from(FOLD_FROM).map((char, i) => [char, FOLD_TO[i]]));
const WORDS = new Set(OFFENSIVE_WORDS);

export function foldNickname(nickname) {
  return Array.from(nickname, (char) => FOLD.get(char) ?? char).join('');
}

// true si el apodo no tiene palabras de la lista.
export function isNicknameClean(nickname) {
  const folded = foldNickname(nickname);
  if (WORDS.has(folded.replace(/[^a-z]/g, ''))) return false;
  return !folded.split(/[^a-z]+/).some((word) => WORDS.has(word));
}
