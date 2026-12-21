import { h } from '../ui.js';

// Campo de contraseña con el botón para ver u ocultar lo que se escribe.
// Recibe el <input type="password"> y devuelve el contenedor que se pone en el formulario.
export function passwordField(input) {
  let shown = false;
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'password-toggle',
      'aria-label': 'Mostrar contraseña',
      // Evita que el botón le quite el foco al campo (en el celular se cerraría el teclado)
      onmousedown: (event) => event.preventDefault(),
      onclick: () => {
        shown = !shown;
        input.type = shown ? 'text' : 'password';
        toggle.textContent = shown ? 'Ocultar' : 'Mostrar';
        toggle.setAttribute('aria-label', shown ? 'Ocultar contraseña' : 'Mostrar contraseña');
      },
    },
    'Mostrar',
  );
  return h('div', { class: 'password-field' }, input, toggle);
}
