// OpenPGP keys: one per account of yours, plus the public keys of people you write to.
import { avatar, h, icon, iconButton } from './dom.js';
import { modal } from './modal.js';

const { mail } = window;

export function openKeys({ accounts, source, pill, onchange }) {
  const { el, close, swap, show, shake } = modal({ label: 'Encryption keys', source });
  el.classList.add('keys');
  const error = h('p', { class: 'error', role: 'alert' });
  const header = (title, back) => h('header', { 'data-in': true }, back ? iconButton('chevron-left', 'Back', back) : null, h('h2', {}, title), back ? null : iconButton('x', 'Close', close));

  const attempt = async (job) => {
    error.textContent = '';
    try {
      return await job();
    } catch (err) {
      error.textContent = err.message;
      shake();
      return undefined;
    }
  };
  const saved = (name) => { if (name) pill.show({ icon: 'check', title: 'Saved', sub: name }); };
  const changed = async () => {
    onchange();
    await main();
  };

  const twice = (label, sure, job) => {
    const button = h('button', { type: 'button', class: 'quiet', onclick: () => {
      if (button.dataset.sure) {
        job();
        return;
      }
      button.dataset.sure = '1';
      button.classList.add('danger');
      button.textContent = sure;
    } }, label);
    return button;
  };
  const card = (address, key, ...actions) => h('div', { class: 'key', 'data-in': true },
    avatar({ address, name: '' }),
    h('div', {}, h('b', {}, address), key ? h('code', { title: 'Fingerprint' }, key.fingerprint) : h('small', {}, 'No key yet'), h('div', { class: 'key-actions' }, actions)));

  const phrase = ({ title, lead, confirm, button, back, job }) => {
    const input = h('input', { type: 'password', name: 'phrase', required: true, autocomplete: 'off' });
    const again = confirm ? h('input', { type: 'password', name: 'again', required: true, autocomplete: 'off' }) : null;
    error.textContent = '';
    swap(header(title, back), h('p', { class: 'lead', 'data-in': true }, lead), h('form', { novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      attempt(async () => {
        if (again && input.value !== again.value) throw new Error('The two passphrases do not match.');
        await job(input.value);
      });
    } }, h('label', { class: 'field', 'data-in': true }, h('span', {}, 'Passphrase'), input), again ? h('label', { class: 'field', 'data-in': true }, h('span', {}, 'Repeat passphrase'), again) : null, error, h('button', { class: 'primary' }, button)));
    input.focus();
  };

  const done = async (result) => {
    await changed();
    pill.show({ icon: 'key-round', title: 'Key saved', sub: result.addresses[0], tone: 'good' });
  };
  const importFile = () => attempt(async () => {
    const result = await mail.importKey();
    if (!result) return;
    if (!result.locked) {
      await done(result);
      return;
    }
    phrase({ title: 'Unlock key', lead: 'This private key is locked. Enter the passphrase it was saved with.', button: 'Import key', back: main, job: async (value) => done(await mail.unlockKey(value)) });
  });
  const backup = (key) => phrase({
    title: 'Back up key',
    lead: 'Choose a passphrase to lock the backup file. You will need both to read encrypted mail on another computer.',
    confirm: true, button: 'Save backup', back: main,
    job: async (value) => {
      const name = await mail.backupKey(key.id, value);
      if (!name) return;
      saved(name);
      await main();
    },
  });

  async function main() {
    const { own, contacts } = await mail.keys();
    error.textContent = '';
    const cards = accounts.flatMap((a) => {
      const keys = own.filter((k) => k.addresses.includes(a.email.toLowerCase()));
      if (!keys.length) return [card(a.email, null, h('button', { type: 'button', class: 'quiet', onclick: () => attempt(async () => { await mail.createKey(a.id); await changed(); }) }, icon('plus'), 'Create key'))];
      return keys.map((k) => card(a.email, k,
        h('button', { type: 'button', class: 'quiet', onclick: () => attempt(async () => saved(await mail.exportKey(k.id))) }, 'Save public key'),
        h('button', { type: 'button', class: 'quiet', onclick: () => backup(k) }, 'Back up'),
        twice('Delete', 'Old mail becomes unreadable. Delete?', () => attempt(async () => { await mail.removeKey(k.id); await changed(); }))));
    });
    swap(header('Encryption keys'),
      h('p', { class: 'lead', 'data-in': true }, 'Give people your public key so they can write to you. Import theirs to write back. Back up your own key: without it, encrypted mail cannot be opened again.'),
      h('h3', { 'data-in': true }, 'Yours'), ...cards,
      h('h3', { 'data-in': true }, 'People'),
      ...(contacts.length ? contacts.map((k) => card(k.addresses.join(', '), k, twice('Remove', 'Remove this key?', () => attempt(async () => { await mail.removeKey(k.id); await changed(); })))) : [h('p', { class: 'lead', 'data-in': true }, 'No keys yet. Import a key file, or save one attached to a message.')]),
      error,
      h('button', { type: 'button', class: 'quiet wide', 'data-in': true, onclick: importFile }, icon('plus'), 'Import key file'));
  }

  main().then(show, (err) => pill.show({ icon: 'triangle-alert', title: 'Keys could not load', sub: err.message, tone: 'bad' }));
}
