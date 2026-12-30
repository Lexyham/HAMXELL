import { h, api, state, errText, field } from './lib.js';

export async function securityView(shell) {
  const s = (await api('GET', '/api/admin/auth/session')).data;
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const out = h('div', { class: 'panel' });
  const say = (text, cls = '') => { msg.className = 'msg ' + cls; msg.textContent = text; };

  const showCodes = (codes) => {
    out.replaceChildren(h('h2', { class: 'tight' }, 'Recovery codes'), h('p', { class: 'warn' }, 'Save these now. Each works once and they will not be shown again.'),
      h('pre', { class: 'codes', 'aria-label': 'Recovery codes' }, codes.join('\n')),
      h('button', { class: 'primary', onclick: () => { out.replaceChildren(); securityView(shell); } }, 'I have saved them'));
  };

  const totpSection = h('div', { class: 'panel' }, h('h2', { class: 'tight' }, 'Two-factor authentication'));
  if (!s.user.totpEnabled) {
    totpSection.append(h('p', { class: 'muted' }, 'Not enabled. Enabling it signs out every other session.'), h('button', { class: 'primary', onclick: async () => {
      const r = await api('POST', '/api/admin/auth/totp/setup'); if (!r.ok) return say(errText(r), 'err');
      const code = h('input', { name: 'code', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', required: true });
      out.replaceChildren(h('h2', { class: 'tight' }, 'Add to your authenticator app'), h('p', { class: 'muted' }, 'Enter this key manually in an authenticator app, then type the 6-digit code it shows.'),
        h('pre', { class: 'codes', 'aria-label': 'Authenticator key' }, r.data.secret),
        h('form', { onsubmit: async (e) => { e.preventDefault(); const c = await api('POST', '/api/admin/auth/totp/confirm', { code: code.value }); if (!c.ok) return say(errText(c), 'err'); showCodes(c.data.recoveryCodes); } }, field('6-digit code', code), h('button', { class: 'primary', type: 'submit' }, 'Confirm and enable')));
    } }, 'Enable two-factor'));
  } else {
    const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    totpSection.append(h('p', { class: 'ok' }, `Enabled. ${s.recoveryCodesRemaining ?? 0} recovery codes remaining.`),
      h('form', { onsubmit: async (e) => { e.preventDefault(); const r = await api('POST', '/api/admin/auth/recovery-codes', { password: pw.value }); pw.value = ''; if (!r.ok) return say(errText(r), 'err'); showCodes(r.data.recoveryCodes); } },
        field('Current password (to generate a new set; the old set stops working)', pw), h('button', { type: 'submit' }, 'Regenerate recovery codes')));
  }

  const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true }); const nw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 12, required: true });
  const pwSection = h('form', { class: 'panel', onsubmit: async (e) => { e.preventDefault(); const r = await api('POST', '/api/admin/auth/password', { currentPassword: cur.value, newPassword: nw.value }); cur.value = ''; nw.value = '';
    say(r.ok ? 'Password changed. Other sessions were signed out.' : errText(r), r.ok ? 'ok' : 'err'); } },
    h('h2', { class: 'tight' }, 'Change password'), field('Current password', cur), field('New password (12+ characters)', nw), h('button', { type: 'submit' }, 'Change password'));
  shell('security', [h('h1', {}, 'Security'), h('p', { class: 'muted' }, `Signed in as ${state.user.email}`), msg, totpSection, pwSection, out]);
}
