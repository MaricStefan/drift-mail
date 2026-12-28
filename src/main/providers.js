// Server presets. Anything not listed here goes through the "custom" form.
export const PROVIDERS = {
  gmail: {
    name: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    help: 'https://myaccount.google.com/apppasswords',
    note: 'Google needs an app password here, not your normal one. Turn on 2-Step Verification, then create one.',
  },
  icloud: {
    name: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    help: 'https://account.apple.com/account/manage',
    note: 'Apple needs an app-specific password. Create one under Sign-In and Security.',
  },
  yahoo: {
    name: 'Yahoo',
    domains: ['yahoo.com', 'ymail.com', 'rocketmail.com'],
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    help: 'https://login.yahoo.com/account/security',
    note: 'Yahoo needs an app password. Generate one under Account Security.',
  },
  aol: {
    name: 'AOL',
    domains: ['aol.com'],
    imap: { host: 'imap.aol.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.aol.com', port: 465, security: 'tls' },
    help: 'https://login.aol.com/account/security',
    note: 'AOL needs an app password. Generate one under Account Security.',
  },
  fastmail: {
    name: 'Fastmail',
    domains: ['fastmail.com', 'fastmail.fm'],
    imap: { host: 'imap.fastmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.fastmail.com', port: 465, security: 'tls' },
    help: 'https://app.fastmail.com/settings/security/apps',
    note: 'Fastmail needs an app password with mail access.',
  },
  custom: { name: 'Other', domains: [], note: 'Works with any mailbox that offers IMAP and SMTP.' },
};

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

function checkServer(server, label) {
  const host = String(server?.host ?? '').trim();
  const port = Number(server?.port);
  const security = server?.security;
  if (!/^[a-z0-9.:-]+$/i.test(host)) throw new Error(`Enter the ${label} server name.`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`The ${label} port should be a number from 1 to 65535.`);
  if (!['tls', 'starttls', 'none'].includes(security)) throw new Error(`Choose how to secure the ${label} connection.`);
  // An unencrypted connection would put the password on the wire in the clear.
  if (security === 'none' && !LOOPBACK.has(host)) throw new Error(`Unencrypted ${label} is only allowed for a server on this computer.`);
  return { host, port, security };
}

/** Turns the add-account form into a stored account, without the password. */
export function buildAccount(input) {
  const email = String(input.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Enter a full email address.');
  const preset = Object.hasOwn(PROVIDERS, input.provider) ? PROVIDERS[input.provider] : null;
  if (!preset) throw new Error('Choose a provider.');
  return {
    provider: input.provider,
    email,
    name: String(input.name ?? '').trim(),
    user: String(input.user ?? '').trim() || email,
    imap: checkServer(preset.imap ?? input.imap, 'incoming'),
    smtp: checkServer(preset.smtp ?? input.smtp, 'outgoing'),
  };
}
