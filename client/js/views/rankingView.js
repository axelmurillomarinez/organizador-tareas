import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast } from '../ui.js';
import { person } from '../socialDialogs.js';

// Pestaña «Ranking» de la pantalla Amigos: cuántas tareas completó cada quien en el mes (tú y tus
// amigos). Se reinicia el día 1 (hora de Ciudad de México) y cuentan hasta 10 tareas por día. Solo
// aparecen quienes aceptaron el aviso vigente y no salieron del ranking; si sales, tampoco ves a
// nadie. De cada persona solo se ve el apodo, el avatar, el rango y ese número, nunca sus tareas.

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// 'AAAA-MM' → «Diciembre 2026»
export function monthLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(typeof month === 'string' ? month : '');
  const name = match ? MONTHS[Number(match[2]) - 1] : null;
  return name ? `${name[0].toUpperCase()}${name.slice(1)} ${match[1]}` : 'Este mes';
}

export const tasksText = (count) => `${count} ${count === 1 ? 'tarea' : 'tareas'}`;

// Una fila del ranking: puesto, avatar, apodo (el tuyo con «(tú)»), rango y cuántas tareas. También
// la usa el ranking de cada grupo (groupsView.js).
export function rankingRow(entry) {
  const name = entry.is_me ? (entry.nickname ? `${entry.nickname} (tú)` : 'Tú') : entry.nickname;
  return h(
    'li',
    { class: `person-item ranking-item${entry.is_me ? ' person-me' : ''}` },
    h('span', { class: 'rank-pos', 'aria-label': `Puesto ${entry.position}` }, String(entry.position)),
    person({ nickname: name, avatar: entry.avatar }, h('span', { class: 'chip chip-accent' }, entry.rank_name ?? 'Sin rango')),
    h('span', { class: 'rank-count', 'aria-label': tasksText(entry.tasks) }, h('strong', {}, String(entry.tasks)), h('span', { class: 'muted small' }, entry.tasks === 1 ? 'tarea' : 'tareas')),
  );
}

// Devuelve { el }. state es el estado del modo online ({ show_in_rankings, ... }); onState se llama
// con el estado nuevo cuando la persona sale del ranking o vuelve.
export async function buildRankingPanel({ onState } = {}) {
  let ranking = await api.get('/online/ranking'); // si falla, main.js ofrece «Reintentar»
  let busy = false;
  const el = h('div', { class: 'stack' });

  async function change(visible, success) {
    if (busy) return;
    busy = true;
    el.setAttribute('aria-busy', 'true');
    try {
      const next = await api.put('/online/ranking/visibility', { visible });
      onState?.(next);
      toast(success, 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    try {
      ranking = await api.get('/online/ranking');
    } catch (error) {
      toast(userMessage(error), 'error');
    } finally {
      busy = false;
      el.removeAttribute('aria-busy');
    }
    render();
  }

  function renderList() {
    const alone = ranking.rows.length <= 1;
    return h(
      'section',
      { class: 'card stack', 'aria-label': 'Ranking del mes' },
      h('h2', {}, `Ranking de ${monthLabel(ranking.month).toLowerCase()}`),
      h(
        'p',
        { class: 'muted small' },
        `Tareas completadas en el mes. Cuentan hasta ${ranking.daily_cap} por día y se reinicia el día 1 (hora de Ciudad de México).`,
      ),
      h('ul', { class: 'people' }, ranking.rows.map(rankingRow)),
      alone &&
        h(
          'p',
          { class: 'muted small' },
          'Aún no hay amigos en el ranking. Aparecen tus amigos que tienen el modo online activo, aceptaron el aviso de privacidad actual y no salieron del ranking.',
        ),
    );
  }

  function renderSwitch() {
    if (ranking.joined) {
      return h(
        'section',
        { class: 'card stack' },
        h('h2', {}, 'Tu lugar en el ranking'),
        h('p', { class: 'muted small' }, 'Tus amigos y los miembros de tus grupos que están en el ranking ven tu apodo, avatar, rango y cuántas tareas completaste este mes. Si sales, sales también del ranking de tus grupos: ya nadie ve tu número y tú dejas de ver el de los demás.'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              if (confirm('¿Salir del ranking? Sales del ranking de amigos y del de todos tus grupos: nadie verá cuántas tareas completas y tú dejarás de ver las de los demás. Puedes volver cuando quieras.')) {
                change(false, 'Saliste del ranking');
              }
            },
          },
          'Salir del ranking',
        ),
      );
    }
    return h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Ranking de amigos'),
      h('p', {}, 'Saliste del ranking: ni tus amigos ni tus grupos ven cuántas tareas completas, y tú no ves las suyas.'),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: () => change(true, 'Volviste al ranking') }, 'Volver al ranking'),
    );
  }

  function render() {
    el.replaceChildren(...(ranking.joined ? [renderList(), renderSwitch()] : [renderSwitch()]));
  }

  render();
  return { el };
}
