import { h } from './lib.js';
import { iconButton } from './shell.js';

const STATES = { default: {}, hover: { class: 'is-hover' }, 'focus-visible': { class: 'is-focus' }, active: { class: 'is-active' }, disabled: { disabled: true },
  loading: { 'aria-busy': 'true' }, error: { 'data-state': 'error' }, success: { 'data-state': 'success' }, selected: { class: 'is-selected' } };
const button = (cls, text) => (a) => h('button', { type: 'button', ...a, class: `${cls} ${a.class ?? ''}` }, text);
const CONTROLS = {
  Button: button('', 'Save'), 'Primary button': button('primary', 'Save'), 'Danger button': button('danger', 'Delete'),
  'Icon button': (a) => iconButton('edit', 'Edit', a),
  'Text input': (a) => h('input', { value: 'Atlas', 'aria-label': 'Text input', ...a }),
  Select: (a) => h('select', { 'aria-label': 'Select', ...a }, h('option', {}, 'Draft')),
  Textarea: (a) => h('textarea', { 'aria-label': 'Textarea', rows: 2, ...a }, 'Notes'),
};
document.getElementById('matrix').append(h('table', { class: 'matrix' },
  h('thead', {}, h('tr', {}, h('th', {}, 'State'), Object.keys(CONTROLS).map((c) => h('th', { scope: 'col' }, c)))),
  h('tbody', {}, Object.entries(STATES).map(([state, attrs]) => h('tr', {}, h('th', { scope: 'row' }, state),
    Object.entries(CONTROLS).map(([name, make]) => h('td', { 'data-cell': `${name}:${state}` }, make(attrs))))))));
