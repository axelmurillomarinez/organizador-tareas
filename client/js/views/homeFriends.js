import { api } from '../api.js';
import { h } from '../ui.js';
import { userMessage } from '../errors.js';
import { person } from '../socialDialogs.js';

// Tarjeta de amigos del inicio: tú arriba con tu rango y, debajo, los 3 amigos más cercanos a tu
// rango. «Cercano» se mide por el nivel de rango (no por el número exacto de tareas, eso es del
// ranking). A igual distancia manda el orden alfabético por apodo; quien no tiene apodo va al final.

export const NEAREST_COUNT = 3;
const collator = new Intl.Collator('es', { sensitivity: 'base' });

// Devuelve hasta `count` amigos ordenados de más cerca a más lejos de `myRankId`.
export function nearestFriends(friends, myRankId, count = NEAREST_COUNT) {
  const distance = (friend) => (friend.rank_id == null || myRankId == null ? Infinity : Math.abs(friend.rank_id - myRankId));
  return [...friends]
    .sort((a, b) => {
      const byDistance = distance(a) - distance(b);
      if (byDistance !== 0 && !(Number.isNaN(byDistance))) return byDistance;
      if (a.nickname && !b.nickname) return -1;
      if (!a.nickname && b.nickname) return 1;
      return collator.compare(a.nickname ?? '', b.nickname ?? '');
    })
    .slice(0, count);
}

// getMine() devuelve { nickname, avatar, rank_id, rank_name } con los datos actuales de la persona.
// La carga no bloquea el inicio: si falla, solo la tarjeta muestra el error con «Reintentar».
// onState(state) avisa con el estado del modo online ({ enabled, notice_version, ... }) o con null si no
// se pudo saber: las tarjetas de Grupos y Ranking del inicio lo usan para no pedirlo otra vez.
export function buildFriendsCard({ getMine, onState }) {
  const el = h('section', { class: 'card stack', 'aria-label': 'Tus amigos' });
  let status = 'loading'; // loading | off | ready | error
  let friends = [];
  let errorMessage = '';

  const chip = (name) => h('span', { class: 'chip chip-accent' }, name ?? 'Sin rango');

  function mineRow() {
    const mine = getMine();
    return h(
      'li',
      { class: 'person-item person-me' },
      person({ nickname: mine.nickname ?? 'Tú', avatar: mine.avatar, photo: mine.photo }, chip(mine.rank_name)),
    );
  }

  function render() {
    const mine = getMine();
    const open = h('a', { class: 'btn btn-primary btn-block', href: '#/friends' }, 'Agregar amigos');
    let body;

    if (status === 'loading') {
      body = [h('p', { class: 'muted' }, 'Cargando tus amigos…')];
    } else if (status === 'error') {
      body = [
        h('p', { class: 'muted', role: 'alert' }, errorMessage),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: load }, 'Reintentar'),
      ];
    } else if (status === 'off') {
      body = [
        h('p', { class: 'muted' }, 'Activa el modo online para agregar amigos y ver cómo van de rango. Es opcional.'),
        h('a', { class: 'btn btn-primary btn-block', href: '#/friends' }, 'Ver amigos'),
      ];
    } else {
      const near = nearestFriends(friends, mine.rank_id);
      body = [
        h(
          'ul',
          { class: 'people' },
          mineRow(),
          near.map((friend) =>
            h('li', { class: 'person-item' }, person(friend, chip(friend.rank_name))),
          ),
        ),
        friends.length === 0 && h('p', { class: 'muted small' }, 'Aún no tienes amigos. Toca «Agregar amigos» para invitar a alguien.'),
        open,
      ];
    }

    // filter: replaceChildren escribe el texto «false» si recibe false (por ejemplo, de `cond && h(...)`)
    el.replaceChildren(h('h2', {}, 'Amigos'), ...body.filter(Boolean));
  }

  async function load() {
    status = 'loading';
    render();
    let known = false; // si falla solo la lista de amigos, Grupos y Ranking siguen su camino
    try {
      const state = await api.get('/online');
      known = true;
      onState?.(state);
      if (!state.enabled) {
        status = 'off';
      } else {
        friends = await api.get('/online/friends');
        status = 'ready';
      }
    } catch (error) {
      if (!known) onState?.(null);
      status = 'error';
      errorMessage = userMessage(error);
    }
    render();
  }

  load();
  return { el, refresh: render };
}
