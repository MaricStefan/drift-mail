// Builds the MIME bytes for sending, for the Sent copy and for drafts.
import { randomUUID } from 'node:crypto';
import addressparser from 'nodemailer/lib/addressparser';

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const flat = (list) => list.flatMap((a) => a.group ?? [a]);

export function parseRecipients(text, label) {
  const list = flat(addressparser(String(text ?? '').replace(/;/g, ',')));
  for (const a of list) {
    if (!/^[^\s@]+@[^\s@]+$/.test(a.address)) throw new Error(`"${a.address || a.name}" in ${label} is not an email address.`);
  }
  return list;
}

function describe(original) {
  const who = original.from.name ? `${original.from.name} <${original.from.address}>` : original.from.address;
  const when = original.date ? new Date(original.date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return { who, when, to: original.to.map((a) => a.address).join(', ') };
}

function quote(mode, original) {
  const { who, when, to } = describe(original);
  const head = mode === 'forward'
    ? ['---------- Forwarded message ----------', `From: ${who}`, `Date: ${when}`, `Subject: ${original.subject}`, `To: ${to}`]
    : [`On ${when}, ${who} wrote:`];
  const plain = original.text ?? '';
  const body = mode === 'forward' ? `\n${plain}` : plain.replace(/^/gm, '> ');
  const source = original.html ?? `<div style="white-space:pre-wrap">${escape(plain)}</div>`;
  const inner = mode === 'forward' ? source : `<blockquote style="margin:0 0 0 8px;padding-left:12px;border-left:2px solid #c5cfdd">${source}</blockquote>`;
  return { text: `\n\n${head.join('\n')}\n${body}`, html: `<br><br><div>${head.map(escape).join('<br>')}</div>${inner}` };
}

/**
 * draft: { to, cc, bcc, subject, text }
 * pgp: { keyring, encrypt, sign } to protect the message with OpenPGP
 * original: the message being answered, as returned by MailAccount.read()
 */
export async function buildMessage(account, draft, { pgp = null, original = null, previous = null, mode = null, includeQuote = true, attachments = [], lenient = false } = {}) {
  const recipients = {};
  for (const [field, label] of [['to', 'To'], ['cc', 'Cc'], ['bcc', 'Bcc']]) {
    recipients[field] = lenient ? flat(addressparser(draft[field] ?? '')).filter((a) => a.address) : parseRecipients(draft[field], label);
  }
  const everyone = [...recipients.to, ...recipients.cc, ...recipients.bcc].map((a) => a.address);
  if (!lenient && !everyone.length) throw new Error('Add at least one recipient.');

  if (pgp?.encrypt && !lenient && recipients.bcc.length) throw new Error('An encrypted message shows which keys can open it, so Bcc would not stay hidden. Remove Bcc or turn off encryption.');

  const messageId = `<${randomUUID()}@${account.email.split('@')[1]}>`;
  const quoted = original && includeQuote ? quote(mode, original) : { text: '', html: '' };
  const threading = original && mode !== 'forward' && original.messageId
    ? { inReplyTo: original.messageId, references: [...original.references, original.messageId] }
    : previous?.inReplyTo ? { inReplyTo: previous.inReplyTo, references: previous.references } : {};
  const text = draft.text ?? '';
  const mail = {
    from: { name: account.name, address: account.email },
    ...recipients,
    subject: draft.subject ?? '',
    messageId,
    date: new Date(),
    text: text + quoted.text,
    html: `<div style="white-space:pre-wrap;font-family:sans-serif;font-size:14px">${escape(text)}</div>${quoted.html}`,
    attachDataUrls: true,
    attachments,
    // Attachments are handed over as buffers, so message content can never pull in files or URLs.
    disableFileAccess: true,
    disableUrlAccess: true,
    ...threading,
  };
  if (pgp?.encrypt || pgp?.sign) return protect(account, mail, everyone, pgp, lenient);
  const compile = async (keepBcc) => {
    const node = new (await import('nodemailer/lib/mail-composer')).default({ ...mail }).compile();
    node.keepBcc = keepBcc;
    return node.build();
  };
  const [raw, copy] = [await compile(false), await compile(true)];
  return { envelope: { from: account.email, to: everyone }, raw, copy, messageId };
}

const build = async (mail) => new (await import('nodemailer/lib/mail-composer')).default(mail).compile().build();
const isContent = (line) => /^(content-|mime-version:)/i.test(line);
const headerLines = (bytes) => {
  const text = bytes.toString('latin1');
  return text.slice(0, text.indexOf('\r\n\r\n')).split(/\r\n(?![ \t])/);
};

/** Everything is quoted-printable or base64 by now; this removes the last things mail servers rewrite. */
const steady = (bytes) => Buffer.from(bytes.toString('latin1').replace(/\r?\n/g, '\r\n').replace(/^From /gm, '=46rom '), 'latin1');

/** Wraps the message in PGP/MIME. The real subject travels inside when encrypted. */
async function protect(account, mail, everyone, { keyring, encrypt, sign }, draft) {
  const { subject, text, html, attachDataUrls, disableFileAccess, disableUrlAccess, messageId } = mail;
  // Attached emails would travel as raw text, which servers may rewrap and so break the signature.
  const attachments = mail.attachments.map((a) => (/^message\//i.test(a.contentType ?? '') || /\.eml$/i.test(a.filename) ? { ...a, contentType: 'application/octet-stream' } : a));
  const publicKey = sign && !draft ? keyring.publicKeyFor(account.email) : null;
  // Sending the public key along lets the other person answer encrypted.
  if (publicKey) attachments.push({ filename: `${account.email}.asc`, content: publicKey, contentType: 'application/pgp-keys' });

  const inside = await build({ subject, text, html, attachments, attachDataUrls, disableFileAccess, disableUrlAccess, encoding: 'quoted-printable' });
  const kept = headerLines(inside).filter((l) => /^content-/i.test(l) || (encrypt && /^subject:/i.test(l))).map((l) => (encrypt && /^content-type:/i.test(l) ? `${l}; protected-headers="v1"` : l));
  const entity = Buffer.concat([Buffer.from(`${kept.join('\r\n')}\r\n\r\n`), steady(inside.subarray(inside.indexOf('\r\n\r\n') + 4))]);

  const boundary = `drift-${randomUUID()}`;
  const { type, body } = encrypt
    ? await keyring.encrypt(entity, { from: account.email, to: draft ? [] : everyone, sign: sign && !draft, boundary })
    : await keyring.sign(entity, { from: account.email, boundary });

  const { attachments: _files, html: _html, ...outer } = mail;
  const wrap = async (keepBcc) => {
    const node = new (await import('nodemailer/lib/mail-composer')).default({ ...outer, text: '', subject: encrypt ? '...' : subject }).compile();
    node.keepBcc = keepBcc;
    const lines = headerLines(await node.build()).filter((l) => !isContent(l));
    return Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\nMIME-Version: 1.0\r\nContent-Type: ${type}\r\n\r\n`), body]);
  };
  return { envelope: { from: account.email, to: everyone }, raw: await wrap(false), copy: await wrap(true), messageId };
}
