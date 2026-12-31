// Local IMAP and SMTP servers with sample mail, shared by the tests and the demo.
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { SMTPServer } from 'smtp-server';
import MailComposer from 'nodemailer/lib/mail-composer';

const hoodiecrow = createRequire(import.meta.url)('hoodiecrow-imap');
const PLUGINS = ['ID', 'IDLE', 'SPECIAL-USE', 'UIDPLUS', 'MOVE', 'UNSELECT', 'ENABLE', 'NAMESPACE', 'SASL-IR', 'AUTH-PLAIN'];

export const mime = (mail) => new MailComposer(mail).compile().build();

export async function startServer({ user, password, token = null, messages = [], raw = [], folders = [] }) {
  const inbox = raw.map((bytes) => ({ raw: bytes.toString('latin1'), flags: [], internaldate: imapDate(new Date()) }));
  for (const { flags = [], ...mail } of [...messages].sort((a, b) => (a.date ?? 0) - (b.date ?? 0))) {
    inbox.push({ raw: (await mime(mail)).toString('latin1'), flags, internaldate: imapDate(mail.date ?? new Date()) });
  }
  const tree = Object.fromEntries(['Sent', 'Drafts', 'Trash', 'Junk', 'Archive'].map((n) => [n, { 'special-use': `\\${n}` }]));
  for (const f of folders) tree[f] = {};
  const imap = hoodiecrow({ plugins: token ? [...PLUGINS, 'XOAUTH2'] : PLUGINS, users: { [user]: token ? { password, xoauth2: token } : { password } }, storage: { INBOX: { messages: inbox }, '': { separator: '/', folders: tree } } });
  if (token) imap.users[user].xoauth2 = token; // the server copied it, but tests change it while running
  const imapPort = await new Promise((resolve) => { const s = imap.listen(0, '127.0.0.1', () => resolve((imap.server ?? s).address().port)); });

  const received = [];
  const smtp = new SMTPServer({
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    authMethods: token ? ['PLAIN', 'LOGIN', 'XOAUTH2'] : ['PLAIN', 'LOGIN'],
    onAuth: (auth, _s, done) => (auth.username === user && (auth.method === 'XOAUTH2' ? token.accessToken === auth.accessToken : auth.password === password) ? done(null, { user }) : done(new Error('Invalid login'))),
    onData(stream, sessionInfo, done) {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => {
        received.push({ raw: Buffer.concat(chunks).toString(), to: sessionInfo.envelope.rcptTo.map((r) => r.address) });
        done();
      });
    },
  });
  smtp.listen(0, '127.0.0.1');
  await once(smtp.server, 'listening');

  return {
    received,
    imap,
    account: { imap: { host: '127.0.0.1', port: imapPort, security: 'none' }, smtp: { host: '127.0.0.1', port: smtp.server.address().port, security: 'none' }, user, email: user },
    deliver: async (mail) => imap.appendMessage('INBOX', [], imapDate(new Date()), (await mime(mail)).toString('latin1')),
    deliverRaw: (bytes) => imap.appendMessage('INBOX', [], imapDate(new Date()), bytes.toString('latin1')),
    close: () => { smtp.close(); imap.close?.(); },
  };
}

function imapDate(d) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${String(d.getUTCDate()).padStart(2, ' ')}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}
