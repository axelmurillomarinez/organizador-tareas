import { api } from '../api.js';
import { userMessage } from '../errors.js';
import { h, toast } from '../ui.js';
import { copyText } from '../invite.js';
import { person, askReportReason, askCreateGroup, askRenameGroup } from '../socialDialogs.js';
import { rankingRow, monthLabel } from './rankingView.js';

// Pestaña «Grupos» de la pantalla Amigos: grupos o clases con código. Entre miembros solo se ve el
// apodo, el avatar y el nombre de rango y, en el ranking del grupo, cuántas tareas completó cada quien
// en el mes. El código solo lo ve el creador, y solo él puede renombrar (una vez cada 24 horas) o
// borrar el grupo. Estar en un grupo no hace amigos a sus miembros.

const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
const plural = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
const RENAME_EVERY_MS = 24 * 60 * 60 * 1000;

// Cuándo puede volver a renombrar el creador (Date), o null si ya puede.
function nextRenameAt(group) {
  if (!group.renamed_at) return null;
  const next = new Date(new Date(group.renamed_at).getTime() + RENAME_EVERY_MS);
  return Number.isNaN(next.getTime()) || next <= new Date() ? null : next;
}

const whenText = (date) =>
  date.toLocaleString('es', { weekday: 'long', hour: 'numeric', minute: '2-digit' });

// Devuelve { el, createGroup }: createGroup lo usa el botón «Crear grupo» de la barra superior.
export async function buildGroupsPanel() {
  let groups = await api.get('/groups'); // si falla, main.js ofrece «Reintentar»
  let openId = null; // grupo con los miembros desplegados
  let members = [];
  let rankingId = null; // grupo con el ranking desplegado
  let ranking = null;
  let busy = false;
  const el = h('div', { class: 'stack' });

  async function reload() {
    groups = await api.get('/groups');
    if (openId && groups.some((g) => g.id === openId)) {
      try {
        members = await api.get(`/groups/${openId}/members`);
      } catch {
        openId = null;
        members = [];
      }
    } else {
      openId = null;
      members = [];
    }
    if (rankingId && groups.some((g) => g.id === rankingId)) {
      try {
        ranking = await api.get(`/groups/${rankingId}/ranking`);
      } catch {
        rankingId = null;
        ranking = null;
      }
    } else {
      rankingId = null;
      ranking = null;
    }
  }

  // Ejecuta una acción de la API: se desactiva mientras trabaja, avisa si falla y al terminar
  // recarga los grupos (también si falla, porque quizá otra persona ya cambió algo).
  async function run(task, success) {
    if (busy) return;
    busy = true;
    el.setAttribute('aria-busy', 'true');
    try {
      await task();
      if (success) toast(success, 'success');
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    try {
      await reload();
    } catch (error) {
      toast(userMessage(error), 'error');
    } finally {
      busy = false;
      el.removeAttribute('aria-busy');
    }
    render();
  }

  function button(label, { kind = 'btn-ghost', ariaLabel, onclick }) {
    return h('button', { type: 'button', class: `btn ${kind}`, 'aria-label': ariaLabel, onclick }, label);
  }

  async function toggleMembers(group) {
    if (busy) return;
    if (openId === group.id) {
      openId = null;
      members = [];
      render();
      return;
    }
    busy = true;
    try {
      members = await api.get(`/groups/${group.id}/members`);
      openId = group.id;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  async function toggleRanking(group) {
    if (busy) return;
    if (rankingId === group.id) {
      rankingId = null;
      ranking = null;
      render();
      return;
    }
    busy = true;
    try {
      ranking = await api.get(`/groups/${group.id}/ranking`);
      rankingId = group.id;
    } catch (error) {
      toast(userMessage(error), 'error');
    }
    busy = false;
    render();
  }

  function rankingBlock() {
    if (!ranking.joined) {
      return h(
        'div',
        { class: 'stack' },
        h('h3', { class: 'card-sub' }, 'Ranking del grupo'),
        h('p', { class: 'muted small' }, 'Saliste del ranking: no ves el de tus grupos y nadie ve tu número. Puedes volver en la pestaña «Ranking».'),
      );
    }
    return h(
      'div',
      { class: 'stack', 'aria-label': 'Ranking del grupo' },
      h('h3', { class: 'card-sub' }, `Ranking de ${monthLabel(ranking.month).toLowerCase()}`),
      h('p', { class: 'muted small' }, `Tareas completadas en el mes. Cuentan hasta ${ranking.daily_cap} por día y se reinicia el día 1 (hora de Ciudad de México).`),
      h('ul', { class: 'people' }, ranking.rows.map(rankingRow)),
      ranking.rows.length <= 1 &&
        h('p', { class: 'muted small' }, 'Aún no hay más miembros en el ranking. Aparecen quienes tienen el modo online activo, aceptaron el aviso de privacidad actual y no salieron del ranking.'),
    );
  }

  function adminRow(group) {
    const next = nextRenameAt(group);
    return h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            disabled: Boolean(next),
            'aria-label': `Cambiar el nombre del grupo ${group.name}`,
            onclick: async () => {
              if (busy) return;
              const renamed = await askRenameGroup({ name: group.name, onRename: (name) => api.patch(`/groups/${group.id}`, { name }) });
              if (!renamed) return;
              toast(`El grupo ahora se llama «${renamed.name}»`, 'success');
              await run(async () => {});
            },
          },
          'Cambiar nombre',
        ),
        button('Borrar grupo', {
          kind: 'btn-danger',
          ariaLabel: `Borrar el grupo ${group.name}`,
          onclick: () => {
            if (!confirm(`¿Seguro que quieres borrar «${group.name}»? Se borra para todos los miembros y no se puede deshacer.`)) return;
            run(() => api.delete(`/groups/${group.id}`), 'Grupo borrado');
          },
        }),
      ),
      next && h('p', { class: 'muted small' }, `Podrás cambiar el nombre otra vez el ${whenText(next)}.`),
    );
  }

  function memberRow(group, m) {
    const name = m.nickname ?? 'esta persona';
    const tags = [
      h('span', { class: 'chip chip-accent' }, m.rank_name ?? 'Sin rango'),
      m.is_creator && h('span', { class: 'chip' }, 'Creador'),
      m.is_me && h('span', { class: 'chip' }, 'Tú'),
    ];
    return h(
      'li',
      { class: `person-item${m.is_me ? ' person-me' : ''}` },
      person(m, h('span', { class: 'tags' }, tags)),
      !m.is_me &&
        h(
          'div',
          { class: 'person-actions' },
          button('Reportar', {
            ariaLabel: `Reportar a ${name}`,
            onclick: async () => {
              const reason = await askReportReason({ nickname: m.nickname });
              if (reason) await run(() => api.post(`/groups/members/${m.id}/report`, { reason }), 'Reporte enviado. Gracias por avisar.');
            },
          }),
          button('Bloquear', {
            kind: 'btn-danger',
            ariaLabel: `Bloquear a ${name}`,
            onclick: () => {
              if (!confirm(`¿Bloquear a ${name}? No se verán en los grupos y, si son amigos, dejarán de serlo. No se entera de que la bloqueaste. Puedes desbloquearla en «Configuración de amigos».`)) return;
              run(() => api.post(`/groups/members/${m.id}/block`), 'Persona bloqueada');
            },
          }),
          group.is_creator &&
            button('Expulsar', {
              kind: 'btn-danger',
              ariaLabel: `Expulsar a ${name} del grupo`,
              onclick: () => {
                if (!confirm(`¿Expulsar a ${name} del grupo? No podrá volver a entrar con el código.`)) return;
                run(() => api.post(`/groups/members/${m.id}/expel`), 'Persona expulsada');
              },
            }),
        ),
    );
  }

  function groupCard(group) {
    const open = openId === group.id;
    const showRanking = rankingId === group.id && ranking;
    return h(
      'section',
      { class: 'card stack', 'aria-label': `Grupo ${group.name}` },
      h(
        'div',
        { class: 'card-head' },
        h('h2', { class: 'group-name' }, group.name),
        group.is_creator && h('span', { class: 'chip' }, 'Creador'),
      ),
      h('p', { class: 'muted small' }, plural(group.member_count)),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          { type: 'button', class: 'btn btn-primary', 'aria-expanded': String(open), onclick: () => toggleMembers(group) },
          open ? 'Ocultar miembros' : 'Ver miembros',
        ),
        h(
          'button',
          { type: 'button', class: 'btn btn-ghost', 'aria-expanded': String(Boolean(showRanking)), onclick: () => toggleRanking(group) },
          showRanking ? 'Ocultar ranking' : 'Ver ranking',
        ),
        button('Salir del grupo', {
          ariaLabel: `Salir del grupo ${group.name}`,
          onclick: () => {
            const text = group.is_creator
              ? `Eres el creador de «${group.name}». Si sales, el grupo pasará a la persona que lleva más tiempo en él (o se borrará si no queda nadie). ¿Salir?`
              : `¿Salir de «${group.name}»? Podrás volver con el código del grupo.`;
            if (!confirm(text)) return;
            run(() => api.post(`/groups/${group.id}/leave`), 'Saliste del grupo');
          },
        }),
      ),
      open &&
        (members.length === 0
          ? h('p', { class: 'muted' }, 'No hay miembros que mostrar.')
          : h('ul', { class: 'people' }, members.map((m) => memberRow(group, m)))),
      showRanking && rankingBlock(),
      group.is_creator && group.code && codeBlock(group),
      group.is_creator && adminRow(group),
    );
  }

  function codeBlock(group) {
    return h(
      'div',
      { class: 'stack group-code' },
      h('h3', { class: 'card-sub' }, 'Código del grupo'),
      h('code', { class: 'friend-code', 'aria-label': `Código del grupo: ${group.code.split('').join(' ')}` }, formatCode(group.code)),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: async () => toast((await copyText(group.code)) ? 'Código copiado' : 'No se pudo copiar. Mantén presionado el código para copiarlo.'),
          },
          'Copiar',
        ),
        button('Cambiar código', {
          onclick: () => {
            if (!confirm('El código anterior dejará de funcionar. Los miembros actuales se quedan. ¿Cambiarlo?')) return;
            run(() => api.post(`/groups/${group.id}/code`), 'Código nuevo listo');
          },
        }),
      ),
      h('p', { class: 'muted small' }, 'Compártelo solo con quienes quieras en el grupo. Quien lo tenga puede entrar; tú puedes expulsar a quien quieras.'),
    );
  }

  function joinForm() {
    const input = h('input', {
      type: 'text',
      id: 'group-code',
      maxlength: 12,
      autocomplete: 'off',
      autocapitalize: 'characters',
      spellcheck: 'false',
      placeholder: 'ABCD-2345',
      'aria-describedby': 'group-code-error',
      oninput: () => (error.hidden = true),
    });
    const error = h('p', { class: 'form-error', id: 'group-code-error', role: 'alert', hidden: true });
    const send = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Unirme');

    async function submit(event) {
      event.preventDefault();
      if (busy) return;
      busy = true;
      send.disabled = true;
      error.hidden = true;
      try {
        const joined = await api.post('/groups/join', { code: input.value });
        toast(`Entraste a «${joined.name}»`, 'success');
        input.value = '';
        openId = joined.id;
        await reload();
        busy = false;
        render();
        return;
      } catch (err) {
        error.textContent = userMessage(err);
        error.hidden = false;
      }
      busy = false;
      send.disabled = false;
    }

    return h(
      'form',
      { class: 'card stack', novalidate: true, onsubmit: submit },
      h('h2', {}, 'Unirme a un grupo'),
      h('div', { class: 'field' }, h('label', { for: 'group-code' }, 'Código del grupo'), input, error),
      send,
    );
  }

  function render() {
    el.replaceChildren(
      ...(groups.length === 0
        ? [h('section', { class: 'card stack' }, h('h2', {}, 'Grupos'), h('p', { class: 'muted' }, 'Aún no estás en ningún grupo. Crea uno con «Crear grupo» o únete con el código de tu clase.'))]
        : groups.map(groupCard)),
      joinForm(),
      h('p', { class: 'muted small' }, 'Puedes crear hasta 3 grupos y estar en hasta 5, con un máximo de 40 personas por grupo. Los miembros ven tu apodo, tu avatar y tu rango.'),
    );
  }

  async function createGroup() {
    if (busy) return;
    const created = await askCreateGroup({ onCreate: (name) => api.post('/groups', { name }) });
    if (!created) return;
    openId = created.id;
    toast(`Grupo «${created.name}» creado`, 'success');
    await run(async () => {});
  }

  render();
  return { el, createGroup };
}
