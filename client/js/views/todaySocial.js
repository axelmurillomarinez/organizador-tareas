import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { userMessage } from '../errors.js';
import { person } from '../socialDialogs.js';
import { NOTICE_VERSION } from '../privacyNotice.js';
import { setShowStudying, acceptCurrentNotice } from '../studying.js';

// Tarjetas sociales de «Hoy» (fase 13), solo con cuenta, modo online activo y el aviso vigente aceptado:
//  · «Estudiando ahora»: opcional y apagada por omisión; muestra qué amigos están en un bloque de enfoque.
//  · «Meta de la semana»: una barra por clase o grupo, solo con el total (nunca nombres) y con 3 personas o más.
// Cargan aparte del resto de «Hoy»: si algo falla, su tarjeta se queda oculta o avisa, y lo demás sigue igual.

const POLL_MS = 60000;

export const socialReady = (state) => state?.enabled === true && (state.notice_version ?? 0) >= NOTICE_VERSION;

export function buildStudyingCard(initial) {
  let state = initial;
  const el = h('section', { class: 'card stack', 'aria-label': 'Estudiando ahora', hidden: true });
  let on = state?.show_studying === true;
  let rows = [];
  let timer = null;
  let error = '';

  async function toggle(visible) {
    try {
      const next = await setShowStudying(visible);
      on = next.show_studying === true;
      rows = [];
      error = '';
      start(); // al encender empieza a consultar cada minuto; al apagar se detiene
      toast(on ? 'Listo: ahora tus amigos ven cuando estás en un bloque de enfoque' : 'Listo: ya no apareces', 'success');
    } catch (e) {
      toast(userMessage(e), 'error');
    }
  }

  // Con el modo online encendido pero el aviso viejo, se ofrece aceptar el nuevo (sin eso la base no deja usarla)
  async function acceptNotice() {
    try {
      const next = await acceptCurrentNotice();
      if (!next) return;
      state = next;
      on = state.show_studying === true;
      start();
    } catch (e) {
      toast(userMessage(e), 'error');
    }
  }

  function render() {
    if (state?.enabled !== true) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    if (!socialReady(state)) {
      el.replaceChildren(
        h('h2', {}, 'Estudiando ahora'),
        h('p', { class: 'muted' }, 'Opcional: ve qué amigos están en un bloque de enfoque. Para usarlo hay que aceptar el aviso de privacidad actualizado.'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: acceptNotice }, 'Ver y aceptar el aviso'),
      );
      return;
    }
    if (!on) {
      el.replaceChildren(
        h('h2', {}, 'Estudiando ahora'),
        h('p', { class: 'muted' }, 'Opcional: tus amigos que también lo activen verán cuando estás en un bloque de enfoque (solo tu apodo y avatar, nunca qué estudias). Tú también los verás a ellos. Lo apagas cuando quieras.'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => toggle(true) }, 'Activar'),
      );
      return;
    }
    el.replaceChildren(
      h('h2', {}, 'Estudiando ahora'),
      error
        ? h('p', { class: 'muted', role: 'alert' }, error)
        : rows.length === 0
          ? h('p', { class: 'muted' }, 'Ahora mismo nadie de tus amigos está en un bloque de enfoque.')
          : h('ul', { class: 'people' }, rows.map((friend) => h('li', { class: 'person-item' }, person(friend)))),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => toggle(false) }, 'Dejar de aparecer'),
    );
  }

  async function load() {
    try {
      const data = await api.get('/online/studying');
      rows = data.rows ?? [];
      error = '';
    } catch (e) {
      error = userMessage(e);
    }
    render();
  }

  function start() {
    clearInterval(timer);
    render();
    if (!socialReady(state) || !on) return;
    load();
    // Mientras la pantalla se ve, se actualiza cada minuto
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, POLL_MS);
  }

  return { el, start, destroy: () => clearInterval(timer) };
}

// Una barra por clase o grupo que ya pueda mostrar la meta
export function buildGoalCard(state) {
  const el = h('section', { class: 'card stack', 'aria-label': 'Meta de la semana', hidden: true });

  async function start() {
    if (!socialReady(state)) return;
    try {
      const groups = await api.get('/groups');
      const goals = await Promise.all(groups.map((g) => api.get(`/groups/${g.id}/goal`).then((goal) => ({ g, goal })).catch(() => null)));
      const shown = goals.filter((x) => x?.goal.available);
      if (shown.length === 0) return;
      el.hidden = false;
      el.replaceChildren(
        h('h2', {}, 'Meta de la semana'),
        ...shown.map(({ g, goal }) => {
          const pct = Math.min(100, Math.round((100 * goal.done) / goal.goal));
          const fill = h('div', { class: 'xp-fill' });
          fill.style.width = `${pct}%`;
          return h(
            'div',
            { class: 'stack goal' },
            h('p', {}, h('strong', {}, g.name), ` · ${goal.done} de ${goal.goal} tareas`),
            h('div', { class: 'xp', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-label': `Meta de la semana de ${g.name}` }, fill),
          );
        }),
        h('p', { class: 'muted small' }, 'La meta son 3 tareas por persona, de lunes a domingo. Solo se muestra el total: nunca quién hizo qué.'),
      );
    } catch {
      /* sin la tarjeta: el resto de «Hoy» funciona igual */
    }
  }

  return { el, start };
}
