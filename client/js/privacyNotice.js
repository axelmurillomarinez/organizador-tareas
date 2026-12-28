// Aviso de privacidad y constantes del modo online.
//
// MIN_AGE y NOTICE_VERSION deben ser los mismos que en server/src/services/online.service.js (una
// prueba lo comprueba). Si cambias el texto del aviso de forma importante, sube NOTICE_VERSION en
// los dos lugares: la base de datos guarda qué versión aceptó cada persona.
//
// Este texto es un borrador claro, no asesoría legal. Antes de abrir la app a mucha gente conviene
// que lo revise alguien con conocimientos legales.
import { h } from './ui.js';

export const MIN_AGE = 13;
export const NOTICE_VERSION = 7;

// Lo que hay que escribir para borrar la cuenta (igual que CONFIRM_WORD en online.service.js).
export const CONFIRM_WORD = 'BORRAR';

// PENDIENTE: escribe aquí el correo al que las personas pueden pedir ver, corregir o borrar sus datos.
export const CONTACT_EMAIL = '[CORREO DE CONTACTO]';

// Cada sección: título, párrafos y, opcionalmente, una lista.
export function noticeSections() {
  return [
    {
      title: 'Quién es responsable',
      paragraphs: [
        `Esta aplicación la administra la persona que la publicó. Para cualquier duda o petición sobre tus datos, escribe a ${CONTACT_EMAIL}.`,
      ],
    },
    {
      title: 'Qué datos guardamos',
      paragraphs: ['Si usas la app con cuenta, se guardan en la base de datos de la app:'],
      items: [
        'Tu correo y tu contraseña (la contraseña se guarda protegida: nadie puede leerla).',
        'Tus tareas, notas, tarjetas, pasos pequeños, sesiones de enfoque y preferencias.',
        'Tus materias, tus cuestionarios y tus calificaciones en ellos.',
        'Las fotos que subes (apuntes y temarios de tus materias, y tu foto de perfil).',
        'Tu perfil: apodo, avatar y, si la subes, tu foto de perfil.',
        `Si activas el modo online: tu código de amigo, tus amistades, solicitudes y personas bloqueadas, y que declaraste tener ${MIN_AGE} años o más. No guardamos tu edad real ni tu fecha de nacimiento.`,
        'Si usas grupos, invitaciones y reportes: los grupos en los que estás o que creaste, tus enlaces de invitación y los reportes que envías.',
        'Si estás en una clase: la clase, las tareas que tu maestro publica (título, descripción y fecha) y cuáles agregaste a tus tareas, con su estado.',
        'Si estás en el ranking mensual de amigos: si quieres aparecer o no. El número de tareas del mes no se guarda aparte: se calcula en el momento con tus tareas completadas.',
        'Los días en que estudiaste (solo la fecha, sin decir qué hiciste), para tu racha y «Mi semana».',
        'Si activas «estudiando ahora»: que lo activaste y hasta qué hora vale tu último bloque de enfoque.',
      ],
    },
    {
      title: 'Para qué los usamos',
      paragraphs: [
        'Solo para que la app funcione: mostrarte tus tareas y tu rango y, si lo activas, conectarte con tus amigos. No vendemos tus datos ni mostramos publicidad.',
        'Si usas la app sin cuenta, todo se guarda únicamente en tu dispositivo y no se envía a ningún servidor.',
      ],
    },
    {
      title: 'Qué ven tus amigos',
      paragraphs: [
        'Solo tu apodo, tu avatar (o tu foto de perfil, si subiste una) y el nombre de tu rango. Nunca tu correo, tus tareas ni tus notas.',
        'Si apareces en el ranking mensual, también ven cuántas tareas completaste en el mes (solo el número, nunca cuáles).',
        'Nadie puede buscarte por nombre o correo: solo quien tenga tu código de amigo puede enviarte una solicitud, y tú decides si la aceptas.',
      ],
    },
    {
      title: 'Ranking mensual entre amigos',
      paragraphs: [
        'El ranking compara cuántas tareas completó cada quien en el mes, solo entre tú y tus amigos. No lo ven los miembros de tus grupos ni personas que no sean tus amigos.',
        'Para evitar trampas cuentan hasta 10 tareas por día, y el mes y el día se cuentan con la hora de Ciudad de México. El número vuelve a cero el día 1 de cada mes. Si borras una tarea completada o la marcas como pendiente, tu número baja.',
        'Aparecen las personas que tienen el modo online activo y aceptaron esta versión del aviso. Puedes salir del ranking cuando quieras en «Amigos → Ranking»: entonces tus amigos dejan de ver tu número y tú dejas de ver el suyo. Puedes volver cuando quieras.',
      ],
    },
    {
      title: 'Tu racha y «Mi semana»',
      paragraphs: [
        'La app guarda los días en que hiciste algo de estudio: completar una tarea, terminar un bloque de enfoque, repasar una tarjeta o contestar un cuestionario. Es solo la fecha (con la hora de Ciudad de México), sin decir qué hiciste, y solo la ves tú. Con eso arma tu racha semanal y «Mi semana». No se compara con nadie y se borra con tu cuenta.',
      ],
    },
    {
      title: 'Estudiando ahora (opcional)',
      paragraphs: [
        'Viene apagado. Si lo activas en «Perfil → Privacidad y datos», tus amigos que también lo activaron ven que estás en un bloque de enfoque: solo tu apodo y tu avatar (o tu foto de perfil), nunca qué tarea o materia estudias ni desde cuándo. Vale mientras dure el bloque (como máximo 60 minutos desde el último aviso de la app) y desaparece al pausar o terminar.',
        'Si no lo activas, tampoco ves a tus amigos estudiando. Lo puedes apagar cuando quieras y dejas de aparecer al momento.',
      ],
    },
    {
      title: 'Meta de la semana en grupos y clases',
      paragraphs: [
        'En un grupo o una clase ves una barra con cuántas tareas completó el grupo esta semana (de lunes a domingo, hora de Ciudad de México) frente a una meta de 3 tareas por persona. Solo se muestra el total: nunca nombres ni quién hizo qué, y el maestro de una clase no ve nada más de esto que lo que ve cualquier alumno.',
        'Cuentan solo las personas que tienen el modo online activo y aceptaron esta versión del aviso, y la barra solo aparece si son 3 o más. De cada persona cuentan hasta 3 tareas, así nadie la llena solo. Si no aceptaste esta versión, no apareces en la cuenta ni ves la barra.',
      ],
    },
    {
      title: 'Qué ven los miembros de tus grupos',
      paragraphs: [
        'Lo mismo que tus amigos, menos el ranking mensual: tu apodo, tu avatar (o tu foto de perfil) y el nombre de tu rango. Estar en el mismo grupo no los convierte en tus amigos. Las personas que bloqueas no te ven en el grupo y tú no las ves a ellas.',
        'El creador de un grupo ve a todos sus miembros y puede expulsar a quien quiera; una persona expulsada no puede volver con el código. El código del grupo solo lo ve su creador.',
      ],
    },
    {
      title: 'Clases y maestros',
      paragraphs: [
        'Una clase es un grupo que crea un maestro. El maestro ve a sus alumnos igual que el creador de un grupo (apodo, avatar y nombre de rango), puede expulsar a quien quiera, y escribe el temario y las tareas de la clase, que ven todos los alumnos.',
        'Una tarea de clase no se agrega sola: tú decides si la copias a tus tareas con «Agregar a mis tareas». La copia es tuya, la editas y la completas como cualquier otra, y cuenta para tu rango y tu ranking. Si el maestro borra la tarea de la clase, tu copia se queda.',
        'Del progreso en la clase, el maestro ve de cada alumno su apodo, su avatar y, solo de las tareas de clase que tú decides agregar a tus tareas, en qué estado están (pendiente, en progreso o completada), si las completaste a tiempo o tarde respecto de la fecha límite de la clase y si pasaron por el verificador. También ve cuántos alumnos agregaron y completaron cada tarea.',
        'No ve el resto de tus tareas, notas ni tarjetas, ni tu correo. Esto se muestra solo si aceptaste esta versión del aviso: si no, el maestro te ve como «Sin datos». Si sales de la clase o apagas el modo online, dejas de aparecer.',
        'Si el maestro sale de la clase, la borra o borra su cuenta, la clase se borra para todos sus alumnos, con sus cuestionarios y fotos. Las tareas que ya copiaste se quedan. El maestro también puede cambiarle el nombre a su clase.',
      ],
    },
    {
      title: 'Fotos',
      paragraphs: [
        'Puedes subir hasta 20 fotos de apuntes y temarios (por ejemplo, de tu cuaderno o del pizarrón) y una foto de perfil. Cada foto se reduce en tu dispositivo antes de subirse y se vuelve a revisar en el servidor: se le quitan la ubicación y los datos de la cámara. No subas fotos de otras personas, de documentos personales ni de nada que no quieras que quede guardado.',
        'Las fotos de apuntes y temarios de tus materias son solo tuyas: nadie más las ve. La foto de perfil la ven tus amigos y tus compañeros de clase o grupo, si tienes el modo online activo y aceptaste esta versión del aviso; los demás ven tu avatar. Si alguien te parece inapropiado puedes reportar su foto. Quien sube fotos de menores de edad debe tener permiso de su madre, padre o tutor.',
        'Las fotos que sube un maestro como temario de su clase las ven todos los alumnos de la clase. Puedes borrar tus fotos cuando quieras; al borrar tu cuenta se borran todas.',
      ],
    },
    {
      title: 'Cuestionarios y calificaciones',
      paragraphs: [
        'Los cuestionarios los escribe una persona (no hay inteligencia artificial). Los tuyos solo los ves tú. Si estás en una clase, ves los cuestionarios que publica el maestro y puedes contestarlos las veces que quieras.',
        'Se guardan tus intentos y tu mejor y última calificación en cada cuestionario. El maestro ve esas calificaciones solo de los cuestionarios que él publicó en su clase; si no aceptaste esta versión del aviso, te ve como «Sin datos». Aprobar un cuestionario con 70 % o más puede sumar un punto a tu rango (una sola vez por cuestionario y hasta 3 por día); no cuenta para el ranking mensual de amigos.',
      ],
    },
    {
      title: 'Invitaciones por enlace',
      paragraphs: [
        'Si compartes tu enlace de invitación, quien lo abra, inicie sesión y lo acepte queda como tu amigo al instante, sin que tú lo apruebes. El enlace sirve para hasta 5 personas, caduca a los 7 días y lo puedes cancelar cuando quieras. Compártelo solo con personas que conozcas.',
      ],
    },
    {
      title: 'Reportes',
      paragraphs: [
        'Si reportas a alguien, guardamos quién reportó, a quién, el motivo que elegiste y el apodo que esa persona tenía en ese momento. Solo lo ve quien administra la app: no hay respuesta automática y la otra persona no se entera.',
      ],
    },
    {
      title: 'Servicios que usamos',
      paragraphs: [
        'Tus datos viven en Supabase (cuentas, base de datos y archivos de fotos) y la app se sirve desde Render. Para el inicio de sesión se carga una librería desde jsDelivr.',
      ],
    },
    {
      title: 'Tus controles',
      paragraphs: ['Tú decides sobre tus datos, cuando quieras:'],
      items: [
        'Apaga el modo online: dejas de verte para tus amigos y ellos dejan de verte. No se borra nada.',
        'Cambia tu código de amigo, quita amigos o bloquea a quien no quieras.',
        'Sal del ranking mensual o vuelve a él cuando quieras, en «Amigos → Ranking».',
        'Activa o apaga «estudiando ahora» cuando quieras, en «Perfil → Privacidad y datos».',
        'Para que el maestro deje de ver una tarea de clase, borra tu copia de tus tareas o sal de la clase.',
        'Cancela tu enlace de invitación o sal de un grupo o una clase cuando quieras. Si eres el creador de un grupo y sales, el grupo pasa a la persona que lleva más tiempo en él, o se borra si no queda nadie. Si eres el maestro de una clase y sales, la clase se borra.',
        'En «Perfil → Privacidad y datos» puedes borrar tu cuenta y todos tus datos. No se puede deshacer.',
      ],
    },
    {
      title: 'Menores de edad',
      paragraphs: [
        `El modo online es solo para personas de ${MIN_AGE} años o más. Si eres menor de 18 años, úsalo con conocimiento de tu madre, padre o tutor, también para subir fotos.`,
      ],
    },
  ];
}

// El aviso como elementos de pantalla (el texto siempre se inserta como texto, nunca como HTML).
export function renderNotice() {
  return h(
    'div',
    { class: 'notice stack' },
    noticeSections().map(({ title, paragraphs, items }) =>
      h(
        'section',
        { class: 'notice-section stack' },
        h('h3', {}, title),
        paragraphs.map((text) => h('p', {}, text)),
        items && h('ul', { class: 'plain-list' }, items.map((text) => h('li', {}, text))),
      ),
    ),
    h('p', { class: 'muted small' }, `Versión ${NOTICE_VERSION} del aviso de privacidad.`),
  );
}
