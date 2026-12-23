import { api } from './api.js';
import { userMessage } from './errors.js';
import { h, toast } from './ui.js';
import { openDialog } from './onlineDialogs.js';

// «Reportar un error» (menú Configuración, fase 3 del rediseño). Guarda el texto, la pantalla donde estabas y tu
// cuenta (POST /api/error-reports → tabla error_reports, que se lee en el panel de Supabase). Solo con cuenta.

export const ERROR_REPORT_MAX = 1000; // mismo tope que db/schema.sql (error_reports.message)

export function openErrorReport() {
  const screen = location.hash || '#/'; // la pantalla de donde se abrió, no la que haya al enviar
  return openDialog({
    title: 'Reportar un error',
    build: (close) => {
      const area = h('textarea', {
        id: 'error-report',
        rows: 6,
        maxlength: ERROR_REPORT_MAX,
        spellcheck: 'true',
        'aria-describedby': 'error-report-count error-report-error',
        oninput: update,
      });
      const count = h('p', { class: 'muted small', id: 'error-report-count' });
      const error = h('p', { class: 'form-error', id: 'error-report-error', role: 'alert', hidden: true });
      const send = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Enviar reporte');
      let busy = false;
      function update() {
        count.textContent = `${area.value.length} de ${ERROR_REPORT_MAX} caracteres`;
        send.disabled = busy || !area.value.trim();
        error.hidden = true;
      }
      async function submit(event) {
        event.preventDefault();
        if (busy || !area.value.trim()) return;
        busy = true;
        send.textContent = 'Enviando…';
        update();
        try {
          await api.post('/error-reports', { message: area.value, screen });
          toast('Reporte enviado. Gracias por avisar.', 'success');
          close(true);
        } catch (err) {
          error.textContent = userMessage(err); // el texto se queda: no se pierde lo escrito
          error.hidden = false;
        } finally {
          busy = false;
          send.textContent = 'Enviar reporte';
          send.disabled = !area.value.trim();
        }
      }
      update();
      return h(
        'form',
        { class: 'stack', novalidate: true, onsubmit: submit },
        h('p', { class: 'muted small' }, 'Cuéntanos qué pasó y qué estabas haciendo. Se guarda tu mensaje, la pantalla donde estás y tu cuenta, para poder revisarlo. No escribas contraseñas ni datos privados.'),
        h('div', { class: 'field' }, h('label', { for: 'error-report' }, 'Qué pasó'), area, count, error),
        send,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
    },
  });
}
