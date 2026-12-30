import { h, api, errText } from './lib.js';

const mount = (app, ...kids) => app.replaceChildren(h('form', { class: 'login' }, ...kids));

export function forgotView(app, back) {
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const email = h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' });
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault(); msg.className = 'msg'; msg.textContent = 'Sending…';
    const r = await api('POST', '/api/admin/auth/password-reset/request', { email: email.value });
    if (r.status === 429) { msg.className = 'msg err'; msg.textContent = 'Too many requests. Wait a few minutes and try again.'; return; }
    msg.className = 'msg ok'; msg.textContent = r.ok ? 'If that is the owner address and email sending is set up, a link was sent. It works once and expires in 30 minutes.' : errText(r);
  } }, h('h1', {}, 'Reset password'), h('label', {}, 'Owner email', email), msg,
  h('button', { class: 'primary', type: 'submit' }, 'Email me a reset link'), h('button', { type: 'button', onclick: back }, 'Back to sign in'));
  app.replaceChildren(form);
}

export function resetView(app, token, back) {
  const msg = h('p', { class: 'msg', role: 'alert' });
  const pw = h('input', { name: 'password', type: 'password', minlength: 12, required: true, autocomplete: 'new-password' });
  const code = h('input', { name: 'totp', autocomplete: 'one-time-code', maxlength: 11, spellcheck: 'false', autocapitalize: 'none' });
  const codeLabel = h('label', { hidden: true }, 'Authenticator or recovery code', code);
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault(); msg.className = 'msg'; msg.textContent = '';
    const body = { token, newPassword: pw.value, ...(code.value ? { totp: code.value.trim() } : {}) };
    const r = await api('POST', '/api/admin/auth/password-reset/confirm', body);
    if (r.ok) { pw.value = ''; return mount(app, h('h1', {}, 'Password changed'), h('p', { class: 'msg ok', role: 'status' }, 'Every signed-in session was ended. Sign in with your new password.'), h('button', { class: 'primary', type: 'button', onclick: back }, 'Sign in')); }
    msg.className = 'msg err';
    if (r.error?.code === 'TOTP_REQUIRED') { codeLabel.hidden = false; code.focus(); msg.textContent = 'Enter your authenticator or recovery code to continue.'; return; }
    if (r.error?.code === 'TOTP_INVALID') { code.value = ''; code.focus(); msg.textContent = 'That code was not accepted. Too many wrong codes cancel the link.'; return; }
    msg.textContent = r.error?.code === 'RESET_INVALID' ? 'This link is invalid, already used, or expired. Request a new one.' : errText(r);
  } }, h('h1', {}, 'Choose a new password'), h('label', {}, 'New password (12+ characters)', pw), codeLabel, msg,
  h('button', { class: 'primary', type: 'submit' }, 'Change password'), h('button', { type: 'button', onclick: back }, 'Back to sign in'));
  app.replaceChildren(form);
}
