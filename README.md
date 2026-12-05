# Organizador de tareas estudiantil

App web/PWA de productividad estudiantil: tareas con técnicas de estudio (Pomodoro, Cornell, Feynman, Active Recall) y sistema de rangos con barra de experiencia.

Stack: Node.js + Express (API REST) · Supabase (PostgreSQL + Auth) · frontend en Vanilla JS (sin framework).

## Estructura

```
db/       schema.sql, seed.sql
server/   API Node.js/Express (también sirve el frontend)
client/   Frontend: HTML, CSS y JavaScript (módulos ES), PWA
```

## Puesta en marcha

### 1. Base de datos (Supabase)

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. En **SQL Editor**, ejecuta `db/schema.sql` y después `db/seed.sql`.
   - Si tu base ya existía de antes, ejecuta solo los bloques nuevos de `db/schema.sql` que te falten: «Horario de la tarea» (las dos líneas `alter table … add column if not exists` y el bloque `do $$ … $$;` que le sigue), «Dificultad de la tarea» (`tasks.difficulty`), «Preferencias de la lista de tareas» (`profiles.task_view` y `profiles.difficulty_order`) y «Perfil público: apodo y avatar» (la tabla nueva `public_profiles`; sus políticas y permisos están repartidos en las secciones de seguridad del mismo archivo, así que para esta parte lo más sencillo es volver a ejecutar `db/schema.sql` completo). Es seguro: solo agrega columnas opcionales o tablas nuevas, no borra ni cambia tus tareas ni otros datos y se puede correr más de una vez. **Hazlo antes de publicar la versión nueva del código**; si no, la lista de tareas falla porque pide columnas que aún no existen, y la pantalla «Perfil» no carga (el inicio sí sigue funcionando, con el avatar por defecto).
3. En **Authentication → Sign In / Providers → Email**, desactiva **Confirm email** mientras desarrollas; así podrás registrarte e iniciar sesión sin confirmar el correo.
4. Copia la *Project URL* y la clave *publishable* (**Project Settings → API Keys**).

> Plan gratuito: los proyectos con poca actividad durante 7 días se pausan (se reactivan desde el panel).

### 2. Servidor y aplicación

```bash
cd server
cp .env.example .env     # llena SUPABASE_URL y SUPABASE_ANON_KEY
npm install
npm run dev
```

Abre **http://localhost:3000** y crea tu cuenta. El mismo servidor entrega la aplicación y la API, así que no necesitas nada más.

Comprobación rápida de la API: `http://localhost:3000/api/health` debe responder `{"ok":true}`.

> El servidor se niega a arrancar si `SUPABASE_ANON_KEY` es una clave secreta (`sb_secret_…` o `service_role`), porque esa clave se entrega al navegador. Usa siempre la publishable/anon.

### Instalar como app

Con el servidor corriendo, en Chrome o Edge aparece la opción **Instalar** en la barra de direcciones. En el celular solo funciona con `localhost` en la misma computadora; para instalarla en el teléfono hará falta publicarla en un servidor con HTTPS.

## Cambiar los colores

Los colores están en las variables al inicio de `client/css/styles.css`. El tema claro/oscuro cambia solo según el dispositivo y el acento es morado (`--accent`).

## API

Todas las rutas (excepto `/api/health` y `/api/config`) exigen `Authorization: Bearer <access_token de Supabase>`.

| Recurso | Endpoints |
|---|---|
| Tareas | `GET/POST /api/tasks` · `GET/PATCH/DELETE /api/tasks/:id` · `POST /api/tasks/:id/complete` |
| Técnicas | `GET /api/techniques` |
| Pomodoro | `GET/POST /api/tasks/:id/pomodoro` |
| Notas (Cornell/Feynman) | `GET/PUT /api/tasks/:id/notes` |
| Tarjetas (Active Recall) | `GET/POST /api/tasks/:id/cards` · `DELETE /api/cards/:id` |
| Progreso y rango | `GET /api/progress` |
| Preferencias de la lista | `GET/PATCH /api/preferences` |
| Perfil (apodo y avatar) | `GET/PATCH /api/profile` |
| Rangos (lista completa) | `GET /api/ranks` |
| Configuración pública | `GET /api/config` |

Notas:
- Pomodoro, notas y tarjetas solo funcionan si la tarea tiene asignada la técnica correspondiente (`technique_id`).
- **Horario de la tarea:** además de `due_date` (`YYYY-MM-DD`), una tarea acepta `end_at` (la hora límite) y `start_at` (el inicio del horario, puede ser de un día anterior). Ambos son fecha y hora con zona horaria explícita (por ejemplo `2026-12-01T18:00:00-06:00`) o `null`; el servidor los guarda como instantes (`timestamptz`) y los devuelve en la respuesta de todas las rutas de tareas. Reglas: `start_at` necesita `end_at`, `end_at` necesita `due_date` y `start_at` debe ser anterior a `end_at`; si no se cumplen responde `400`. En `PATCH` solo se comparan entre sí los campos que llegan; la restricción `tasks_schedule_check` de la base de datos revisa la tarea completa. El servidor no conoce la zona horaria del usuario: la hora se convierte en el dispositivo.
- **Dificultad:** una tarea acepta `difficulty`, un número entero del 1 al 5 (1 = Muy fácil … 5 = Muy difícil) o `null` («Sin dificultad», que es lo que tienen las tareas nuevas y las que ya existían). Cualquier otro valor responde `400`; la base de datos lo refuerza con la restricción `tasks_difficulty_check`. La dificultad no afecta a los rangos ni a la experiencia.
- **Preferencias:** `GET /api/preferences` devuelve `{ task_view, difficulty_order }` (`'list'` o `'difficulty'`, y `'desc'` o `'asc'`; por defecto `list` y `desc`). `PATCH /api/preferences` acepta uno o ambos campos y devuelve los dos; cualquier otro valor responde `400`. Se guardan en `profiles` (columnas opcionales; `null` = valor por defecto) y solo el dueño del perfil puede leerlas y cambiarlas (RLS).
- **Perfil:** `GET /api/profile` devuelve `{ nickname, avatar }`: `nickname` es el apodo o `null` si no tiene, y `avatar` es la clave de uno de los 12 avatares (`zorro`, `panda`, `gato`, `perro`, `buho`, `pulpo`, `rana`, `koala`, `leon`, `cohete`, `estrella`, `libro`); sin nada guardado devuelve `{ nickname: null, avatar: 'estrella' }`. `PATCH /api/profile` acepta uno o ambos campos y devuelve los dos; solo se guarda lo que llega y cualquier otro campo se ignora. Un `nickname` vacío (o `null`) borra el apodo. Reglas del apodo: de 2 a 20 caracteres (sin contar los espacios de los extremos, y los espacios dobles se reducen a uno); solo letras (incluidas las acentuadas del español y de otras lenguas latinas), números, espacios y los signos `_ . -`; con al menos una letra o número; y un punto no puede ir seguido de dos letras (así no se cuelan direcciones como `sitio.com`). No hay emojis, `@`, `/`, `<`, `>` ni caracteres invisibles o de control. No tiene que ser único. Si no se cumple algo, responde `400` con un mensaje en español. Se guardan en la tabla `public_profiles` (una fila por usuario, que se crea la primera vez que se guarda el perfil). Las mismas reglas están en la base de datos (restricciones `public_profiles_nickname_check` y `public_profiles_avatar_check`) y los permisos solo dejan cambiar `nickname` y `avatar` de la fila propia, porque el navegador también podría escribir directo en Supabase. **`profiles.display_name` (la parte del correo antes de la `@`) nunca se muestra ni se copia a tablas que vean otras personas:** lo único público de una cuenta será el apodo y el avatar. La lista de claves de avatar está en `client/js/avatars.js` y en `server/src/services/profile.service.js`: al agregar o quitar un avatar, cámbialo en los dos.
- `POST /api/tasks/:id/complete` devuelve `{ task, progress }` con el rango y el porcentaje de la barra ya actualizados.
- El rango se calcula en la vista `user_progress` a partir de las tareas completadas y la tabla `ranks`. Los umbrales de `seed.sql` (0 / 10 / 30 / 60) son provisionales.
- El servidor actúa con el token del usuario, así que la seguridad por fila (RLS) de Postgres es la que aísla los datos de cada quien.
- `GET /api/ranks` devuelve todos los rangos ordenados por `min_tasks` (`id`, `name`, `min_tasks`); lo usa la ventana que se abre al tocar tu rango.
- Validación del token: el servidor comprueba cada token con Supabase Auth y recuerda el resultado hasta 60 segundos (y nunca más allá de la expiración del token; máximo 500 tokens en memoria, solo en el proceso, sin tocar la base de datos). Así no se agota el límite de Supabase Auth, que es por IP y en Render es una sola. Un token inválido responde `401` (la app cierra la sesión); si Supabase Auth no responde o limita las peticiones, el servidor responde `503` con `Retry-After: 5` y **no** cierra la sesión del usuario.

## Comportamiento del frontend

- **Menú de navegación:** en la barra superior del inicio, del detalle de una tarea y del perfil hay un botón «Menú» que abre una lista con las pantallas de la app (Inicio y Perfil) y «Salir» (`client/js/nav.js`). Las entradas están en `NAV_ITEMS` (`{ label, href }`): al crear una pantalla nueva, agrega una línea ahí. «Salir» es una acción, así que siempre va al final. En el detalle de una tarea, «Salir» primero guarda lo pendiente; si no se puede guardar, no cierra la sesión y avisa. El menú se cierra con Escape, tocando fuera o con Tab, y se recorre con las flechas, Inicio y Fin. La entrada de la pantalla donde estás se marca como actual.
- **Mensajes de error:** todo texto de error que ve la persona sale de `client/js/errors.js` y `client/js/auth.js`, en español y sin pistas para programadores. Sin conexión: «No se pudo conectar con el servidor…». Las respuestas de la API se traducen por estado (`apiErrorMessage`): los errores 4xx muestran el mensaje en español que manda el servidor; `429`, `502/503/504` y el resto de los `5xx` tienen su propio texto (el `503` de la sesión conserva el del servidor). Un error del código que no se reconoce no se muestra tal cual: sale «Ocurrió un error inesperado…» y el detalle queda en la consola del navegador. Los errores de Supabase Auth (que llegan en inglés) se traducen en `authErrorMessage`; al agregar un código nuevo, suma su texto en `AUTH_MESSAGES`.
- **Contraseña:** en el inicio de sesión y el registro, el botón «Mostrar» / «Ocultar» junto al campo deja ver lo que se escribe; al cambiar entre «Iniciar sesión» y «Regístrate» vuelve a quedar oculta.
- **Avisos:** al añadir una tarea y al completarla aparece un aviso (abajo en el celular, arriba a la derecha en computadora). Si la tarea completada te hace subir de rango, el aviso es uno solo con ambos mensajes. Al completar se lanza confeti (`client/js/confetti.js`), que se omite si el dispositivo tiene activado «reducir movimiento».
- **Rangos:** al tocar tu rango en el inicio se abre una ventana con todos los rangos, el tuyo marcado y lo que falta para el siguiente (`client/js/ranksDialog.js`).
- **Autoguardado en el detalle de la tarea:** no hay botón «Guardar cambios». El título y la descripción se guardan 0,8 s después de dejar de escribir; la fecha, el horario (Desde / Hasta), el estado, la técnica y la dificultad, al cambiarlos. Solo se envían los campos que cambiaron (la fecha límite y el horario viajan juntos). Si el horario no tiene sentido, el indicador explica el motivo y no se guarda hasta que se corrija. Un indicador muestra «Guardando…», «Guardado» o «Error al guardar» (con botón «Reintentar»); ante fallos de red o del servidor se reintenta dos veces (2 s y 5 s). Lo pendiente se guarda al salir de la pantalla o al ocultar la pestaña, y nunca se pierde lo escrito.
- **Horario de la tarea:** al elegir una fecha límite aparecen «Desde» (fecha y hora, puede ser de un día anterior) y «Hasta» (hora, del mismo día de la fecha límite), tanto al crear como en el detalle. Solo «Hasta» es una hora límite; «Desde» y «Hasta» juntos son un horario, y «Desde» sin «Hasta» no se permite. La lista y el detalle muestran el horario. Una tarea con «Hasta» se marca vencida (en rojo) en cuanto pasa esa hora; sin «Hasta» sigue vencida al terminar el día de la fecha límite, como antes. Las horas se capturan y se muestran en la zona horaria del dispositivo de cada usuario (`client/js/ui.js`), y quien cambie de zona verá las horas ajustadas a la nueva. La marca de vencida se calcula al dibujar la lista: si una tarea vence con la pantalla abierta, se pone en rojo al recargar o volver a la lista. No hay alarmas ni notificaciones.
- **Técnica de estudio:** si la tarea ya tiene técnica y la cambias, se pide confirmación; lo guardado con la técnica anterior (notas, tarjetas, sesiones) no se borra, solo queda oculto hasta que la vuelvas a elegir.
- **Perfil (apodo y avatar):** el menú tiene la entrada «Perfil» (`#/profile`, `client/js/views/profileView.js`). Ahí se elige uno de 12 avatares (emojis, `client/js/avatars.js`) y se escribe un apodo opcional; una vista previa muestra cómo queda. Se guarda con el botón «Guardar» (no hay guardado automático; el botón está desactivado mientras no haya cambios) y los errores —por ejemplo, un apodo con caracteres no permitidos— salen debajo del campo, con el mensaje del servidor. El avatar y el apodo también aparecen junto a «Tu rango» en el inicio; sin apodo solo se ve el avatar, y si el perfil no carga el inicio sigue funcionando con el avatar por defecto. Un avatar que ya no esté en la lista se ve como el de por defecto. Lo que se escribe nunca se interpreta como HTML. En esta etapa solo la propia persona ve su perfil; salir de la pantalla con cambios sin guardar los descarta. **No se usa el correo ni `display_name` en ninguna parte de la interfaz.**
- **Modo enfoque:** en el detalle de una tarea (no completada) el botón «Enfocar esta tarea» activa el modo enfoque: mientras la app está abierta, cada 5 minutos sale una tarjeta con «Sigue con: *título*» y los botones «Entendido» (la cierra) y «Terminar enfoque». Solo hay una tarea enfocada a la vez, enfocar no cambia su estado, y se apaga al tocar «Dejar de enfocar» o «Terminar enfoque», al completar o eliminar la tarea, al cerrar sesión o si la tarea ya no existe o se completó en otro dispositivo. La tarjeta trae tres interruptores, todos encendidos al inicio: **vibración** (solo Android y con la app a la vista), **sonido** suave (el navegador lo permite después del primer toque en la app) y **aviso del sistema** (con la app abierta pero en segundo plano; pide permiso al tocar «Enfocar», y sale con un texto genérico —«Sigue con tu tarea en curso»— sin el título de la tarea; tocarlo abre la app). La tarjeta solo muestra los interruptores que el dispositivo admite. Todo vive en este dispositivo (`localStorage`: claves `organizador:focus` y `organizador:focus-settings`) y no usa la base de datos; solo cada 5 minutos hace un `GET /api/tasks/:id` para refrescar el título y comprobar que la tarea sigue existiendo (si no hay conexión avisa con el título guardado). El código está en `client/js/focus.js` (módulo que vive fuera de las pantallas; `main.js` lo conecta a la sesión) y `client/js/focusState.js` (reglas puras: intervalo de 5 minutos, lectura segura de lo guardado). El aviso del sistema se muestra desde `client/sw.js`, que también abre la app al tocarlo. **Límites del navegador:** si el celular bloquea la pantalla o la app pasa a segundo plano, el navegador suspende la página y no puede salir ningún aviso (ni tarjeta, ni sonido, ni vibración, ni aviso del sistema); al volver a la app sale un solo aviso si ya pasaron 5 minutos, no uno por cada intervalo perdido. En iPhone los avisos del sistema solo existen con la app instalada en la pantalla de inicio (iOS 16.4 o más reciente), y la vibración no está disponible. Si hay dos pestañas abiertas, solo una avisa.
- **Guía de las técnicas:** junto al selector «Técnica de estudio» (al crear una tarea y en el detalle) hay un botón «¿Cómo funciona?» que abre un panel a la derecha (en el celular ocupa casi todo el ancho) con la guía de la técnica elegida: qué es, cuándo usarla, pasos y un ejemplo. El botón está desactivado mientras la tarea no tenga técnica. El panel se cierra con ✕, tocando fuera o con Escape (`client/js/guidePanel.js`). Los textos están en el código, en `client/js/techniqueGuides.js` (una entrada por `code` de técnica); no usan la base de datos ni la API. Los pasos nombran botones y campos de cada herramienta, así que si cambias esos nombres en `client/js/tools/`, actualiza también la guía. Al agregar una técnica nueva, agrega también su guía.
- **Dificultad y tablero:** cada tarea puede tener una dificultad (opcional) de cinco niveles: Muy fácil, Fácil, Media, Difícil y Muy difícil (se guardan como los números 1 a 5; los nombres solo se definen en `client/js/ui.js`, en `difficultyLabel`). Se elige en el selector «Dificultad» del detalle (con autoguardado, como los demás campos) o arrastrando la tarea en el tablero. Sobre la lista del inicio hay un interruptor **Lista | Por dificultad**. «Por dificultad» muestra una columna por nivel (`client/js/board.js`): arrastras la tarjeta a otra columna y el nivel se guarda al instante (`PATCH /api/tasks/:id` con solo `difficulty`); si falla, la tarjeta vuelve a su columna y sale un aviso. «Sin dificultad» es una columna aparte que cuenta como el nivel más bajo: arrastrar una tarea a ella le quita el nivel. Un botón invierte el sentido de las columnas (de mayor a menor: 5 … 1 y «Sin dificultad» al final; de menor a mayor: «Sin dificultad» al principio y 1 … 5). Dentro de cada columna van primero las tareas más recientes, y los chips de estado (Todas, Pendientes…) siguen filtrando. La vista y el sentido elegidos se guardan en la cuenta (`/api/preferences`) y se ven igual en cualquier dispositivo; si no se pueden cargar, la app abre en «Lista». El arrastre usa eventos de puntero: con ratón se arrastra directamente; con el dedo hay que mantener presionada la tarjeta unos 0,4 s para «levantarla» (un deslizamiento rápido sigue desplazando el tablero), y cerca de los bordes el tablero se desplaza solo. Un clic o toque corto sigue abriendo la tarea.
- **Finalizar tarea:** el botón del detalle (y elegir «Completada» en el estado) usa `POST /api/tasks/:id/complete`, así que celebra igual que el inicio. En una tarea completada el botón pasa a «Reabrir tarea» (vuelve a «Pendiente»). Reabrir puede bajar tu rango, porque se calcula con las tareas completadas actuales.
