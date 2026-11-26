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
| Configuración pública | `GET /api/config` |

Notas:
- Pomodoro, notas y tarjetas solo funcionan si la tarea tiene asignada la técnica correspondiente (`technique_id`).
- `POST /api/tasks/:id/complete` devuelve `{ task, progress }` con el rango y el porcentaje de la barra ya actualizados.
- El rango se calcula en la vista `user_progress` a partir de las tareas completadas y la tabla `ranks`. Los umbrales de `seed.sql` (0 / 10 / 30 / 60) son provisionales.
- El servidor actúa con el token del usuario, así que la seguridad por fila (RLS) de Postgres es la que aísla los datos de cada quien.
