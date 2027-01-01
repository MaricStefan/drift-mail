// Adding an account: pick a provider, then sign in.
import { h, icon } from './dom.js';
import { modal } from './modal.js';
import { stagger } from './motion.js';

const { mail } = window;
const MARK = { gmail: 'G', icloud: 'i', yahoo: 'Y', aol: 'A', fastmail: 'F', custom: '@' };
const HUE = { gmail: 8, icloud: 212, yahoo: 272, aol: 190, fastmail: 232, custom: 158 };

const field = (label, props) => h('label', { class: 'field', 'data-in': true }, h('span', {}, label), h('input', { spellcheck: 'false', autocomplete: 'off', ...props }));

function server(prefix, title, port) {
  return h('fieldset', { class: 'server', 'data-in': true },
    h('legend', {}, title),
    h('input', { name: `${prefix}Host`, 'aria-label': `${title} name`, required: true, spellcheck: 'false' }),
    h('input', { name: `${prefix}Port`, 'aria-label': `${title} port`, required: true, inputmode: 'numeric', value: String(port) }),
    h('select', { name: `${prefix}Security`, 'aria-label': `${title} security` },
      h('option', { value: 'tls' }, 'SSL/TLS'), h('option', { value: 'starttls' }, 'STARTTLS'), h('option', { value: 'none' }, 'None (this computer only)')));
}

export function openSheet({ providers, source, first, onadded }) {
  const { el, close, swap, show, shake } = modal({ label: 'Add account', source, closable: !first });

  const choose = () => swap(
    h('header', { 'data-in': true }, h('h2', {}, first ? 'Welcome to Stemail' : 'Add an account'), first ? null : h('button', { type: 'button', class: 'round', 'aria-label': 'Close', onclick: close }, icon('x'))),
    h('p', { class: 'lead', 'data-in': true }, 'Choose where your mail lives.'),
    h('div', { class: 'tiles' }, Object.entries(providers).map(([id, p]) => h('button', { type: 'button', class: 'tile', 'data-in': true, onclick: () => (p.google ? withGoogle(id) : signIn(id)) },
      h('span', { class: 'mark', style: `--hue:${HUE[id]}` }, MARK[id]), p.name))),
  );

  const withGoogle = (id) => {
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = h('button', { class: 'primary' }, h('span', {}, 'Sign in with Google'));
    const other = h('button', { type: 'button', class: 'quiet' }, 'Use an app password instead');
    let waiting = false;
    const settle = (on) => {
      waiting = on;
      submit.disabled = on;
      submit.classList.toggle('busy', on);
      submit.firstChild.textContent = on ? 'Waiting for your browser…' : 'Sign in with Google';
      other.textContent = on ? 'Cancel' : 'Use an app password instead';
    };
    other.addEventListener('click', () => (waiting ? mail.cancelGoogle() : signIn(id)));
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (waiting) return;
      error.textContent = '';
      settle(true);
      try {
        const account = await mail.addGoogle(form.elements.name.value);
        close();
        onadded(account);
      } catch (err) {
        settle(false);
        if (/cancelled/.test(err.message)) return;
        error.textContent = err.message;
        shake();
      }
    } }, field('Your name', { name: 'name', placeholder: 'Shown to people you write to' }), error, submit, other);
    swap(
      h('header', { 'data-in': true }, h('button', { type: 'button', class: 'round', 'aria-label': 'Back', onclick: () => { mail.cancelGoogle(); choose(); } }, icon('chevron-left')), h('h2', {}, providers[id].name)),
      h('p', { class: 'lead', 'data-in': true }, 'Your browser opens Google’s own page. Sign in there as usual, then choose Allow. Stemail never sees your password.'),
      form,
    );
    form.elements.name.focus();
  };

  const signIn = (id) => {
    const p = providers[id];
    const custom = id === 'custom';
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = h('button', { class: 'primary' }, h('span', {}, 'Add account'));
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const input = { provider: id, name: data.name, email: data.email, password: data.password, user: data.user };
      if (custom) {
        input.imap = { host: data.imapHost, port: data.imapPort, security: data.imapSecurity };
        input.smtp = { host: data.smtpHost, port: data.smtpPort, security: data.smtpSecurity };
      }
      error.textContent = '';
      submit.disabled = true;
      submit.classList.add('busy');
      submit.firstChild.textContent = 'Signing in…';
      try {
        const account = await mail.addAccount(input);
        close();
        onadded(account);
      } catch (err) {
        error.textContent = err.message;
        shake();
        submit.disabled = false;
        submit.classList.remove('busy');
        submit.firstChild.textContent = 'Add account';
      }
    } },
    field('Your name', { name: 'name', placeholder: 'Shown to people you write to' }),
    field('Email address', { name: 'email', type: 'email', required: true, placeholder: `you@${p.domains[0] ?? 'yourdomain.com'}` }),
    field(custom ? 'Password' : 'App password', { name: 'password', type: 'password', required: true }),
    custom ? [field('Username, if it is not your address', { name: 'user' }), server('imap', 'Incoming server (IMAP)', 993), server('smtp', 'Outgoing server (SMTP)', 465)] : null,
    error, submit);

    if (custom) {
      // Most hosts use imap. and smtp. names, so suggest those until the person edits them.
      const { email, imapHost, smtpHost, user } = form.elements;
      for (const input of [imapHost, smtpHost]) input.addEventListener('input', () => { input.dataset.edited = '1'; });
      email.addEventListener('input', () => {
        const domain = email.value.split('@')[1] ?? '';
        if (!imapHost.dataset.edited) imapHost.value = domain && `imap.${domain}`;
        if (!smtpHost.dataset.edited) smtpHost.value = domain && `smtp.${domain}`;
      });
      // Then ask the domain itself, which knows for certain.
      email.addEventListener('change', async () => {
        const asked = email.value.trim();
        const found = await mail.discover(asked).catch(() => null);
        if (!found || email.value.trim() !== asked || imapHost.dataset.edited || smtpHost.dataset.edited) return;
        for (const kind of ['imap', 'smtp']) {
          form.elements[`${kind}Host`].value = found[kind].host;
          form.elements[`${kind}Port`].value = found[kind].port;
          form.elements[`${kind}Security`].value = found[kind].security;
        }
        if (!user.value && found.imap.user && found.imap.user !== asked) user.value = found.imap.user;
        stagger(form.querySelectorAll('.server'));
      });
    }
    swap(
      h('header', { 'data-in': true }, h('button', { type: 'button', class: 'round', 'aria-label': 'Back', onclick: () => (p.google ? withGoogle(id) : choose()) }, icon('chevron-left')), h('h2', {}, custom ? 'Other mailbox' : p.name)),
      h('p', { class: 'lead', 'data-in': true }, p.note, p.help ? [' ', h('a', { href: p.help, target: '_blank' }, 'Create an app password')] : null),
      form,
    );
    form.elements.name.focus();
  };

  choose();
  show();
}
