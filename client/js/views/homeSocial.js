import { api } from '../api.js';
import { h } from '../ui.js';
import { userMessage } from '../errors.js';
import { NOTICE_VERSION } from '../privacyNotice.js';
import { monthLabel, tasksText } from './rankingView.js';

// Tarjetas «Grupos» y «Ranking» del inicio (solo con cuenta, debajo de la de amigos). Cada una es un
// resumen con un botón que abre la pantalla completa. Solo salen con el modo online encendido y el
// aviso vigente aceptado (la tarjeta de amigos ya invita a activarlo); si no, siguen ocultas. Cargan
// aparte del resto del inicio: si fallan, solo su tarjeta avisa, con «Reintentar».

export const GROUPS_SHOWN = 3;

// Misma regla que needsNotice() de friendsView.js, al revés
export const canUseSocial = (state) => state?.enabled === true && (state.notice_version ?? 0) >= NOTICE_VERSION;

// fetchData() pide los datos; body(data) devuelve los elementos del resumen (sin el botón).
function socialCard({ label, title, buttonLabel, href, fetchData, body }) {
  const el = h('section', { class: 'card stack', 'aria-label': label, hidden: true });
  let status = 'idle'; // idle | loading | ready | error
  let data = null;
  let errorMessage = '';

  function render() {
    el.hidden = status === 'idle';
    if (status === 'idle') return el.replaceChildren();
    let content;
    if (status === 'loading') {
      content = [h('p', { class: 'muted' }, 'Cargando…')];
    } else if (status === 'error') {
      content = [
        h('p', { class: 'muted', role: 'alert' }, errorMessage),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => load() }, 'Reintentar'),
      ];
    } else {
      content = [...body(data), h('a', { class: 'btn btn-primary btn-block', href }, buttonLabel)];
    }
    // filter: replaceChildren escribe el texto «false» si recibe false
    el.replaceChildren(h('h2', {}, title), ...content.filter(Boolean));
  }

  // silent: al refrescar no se vuelve a pintar «Cargando…», para que la tarjeta no parpadee
  async function load(silent = false) {
    if (!silent) {
      status = 'loading';
      render();
    }
    try {
      data = await fetchData();
      status = 'ready';
    } catch (error) {
      // un refresco que falla deja los datos de antes; solo el primer intento muestra el error
      if (!silent || status !== 'ready') {
        status = 'error';
        errorMessage = userMessage(error);
      }
    }
    render();
  }

  return {
    el,
    // state viene de la tarjeta de amigos: null si no se pudo saber
    start(state) {
      if (canUseSocial(state)) {
        load();
      } else {
        status = 'idle';
        render();
      }
    },
    refresh() {
      if (status === 'ready') load(true);
    },
  };
}

export function buildGroupsCard() {
  return socialCard({
    label: 'Tus grupos',
    title: 'Grupos',
    buttonLabel: 'Ver grupos',
    href: '#/friends/groups',
    fetchData: () => api.get('/groups'),
    body: (groups) => [
      groups.length === 0
        ? h('p', { class: 'muted' }, 'Aún no estás en ningún grupo o clase. Crea uno o entra con un código.')
        : h('p', { class: 'muted' }, `${groups.length} ${groups.length === 1 ? 'grupo o clase' : 'grupos o clases'}`),
      groups.length > 0 &&
        h(
          'ul',
          { class: 'people' },
          groups.slice(0, GROUPS_SHOWN).map((group) => {
            const tags = [
              group.is_class && h('span', { class: 'chip chip-accent' }, 'Clase'),
              group.is_creator && h('span', { class: 'chip' }, group.is_class ? 'Maestro' : 'Creador'),
            ].filter(Boolean);
            // sin etiquetas no se dibuja la fila vacía (dejaba un hueco debajo del nombre)
            return h('li', { class: 'person-item' }, h('span', { class: 'person-name' }, group.name), tags.length > 0 && h('span', { class: 'tags' }, tags));
          }),
        ),
      groups.length > GROUPS_SHOWN && h('p', { class: 'muted small' }, `y ${groups.length - GROUPS_SHOWN} más`),
    ],
  });
}

export function buildRankingCard() {
  return socialCard({
    label: 'Tu ranking',
    title: 'Ranking',
    buttonLabel: 'Ver ranking',
    href: '#/friends/ranking',
    fetchData: () => api.get('/online/ranking'),
    body: (ranking) => {
      if (!ranking.joined) return [h('p', { class: 'muted' }, 'Saliste del ranking: no ves a tus amigos ni ellos a ti.')];
      const me = ranking.rows.find((row) => row.is_me);
      if (!me) return [h('p', { class: 'muted' }, 'Aún no hay datos de este mes.')];
      return [
        h('p', {}, `Vas en el puesto ${me.position} de ${ranking.rows.length} en ${monthLabel(ranking.month).toLowerCase()}.`),
        h('p', { class: 'muted' }, `Tareas completadas este mes: ${tasksText(me.tasks)}`),
      ];
    },
  });
}
