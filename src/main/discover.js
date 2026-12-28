// Finds a domain's mail servers the way Thunderbird does, but only by asking the domain itself.
// Mozilla's central database is left out so that no third party learns which domain you use.
import { resolveSrv } from 'node:dns/promises';

const LIMIT = 100_000;

export function parseAutoconfig(xml, email) {
  const pick = (tag, type) => {
    for (const [, body] of xml.matchAll(new RegExp(`<${tag}[^>]*type=["']${type}["'][^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))) {
      const value = (name) => body.match(new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`, 'i'))?.[1] ?? '';
      const security = { ssl: 'tls', starttls: 'starttls' }[value('socketType').toLowerCase()];
      const port = Number(value('port'));
      const host = value('hostname').replace('%EMAILDOMAIN%', email.split('@')[1]);
      if (!security || !port || !/^[a-z0-9.-]+$/i.test(host)) continue;
      const user = value('username').replace('%EMAILADDRESS%', email).replace('%EMAILLOCALPART%', email.split('@')[0]).replace('%EMAILDOMAIN%', email.split('@')[1]);
      return { host, port, security, user };
    }
    return null;
  };
  const imap = pick('incomingServer', 'imap');
  const smtp = pick('outgoingServer', 'smtp');
  return imap && smtp ? { imap, smtp } : null;
}

async function fromAutoconfig(url, email) {
  const reply = await fetch(url, { signal: AbortSignal.timeout(6000), credentials: 'omit', headers: { 'User-Agent': 'mail-client' } });
  if (!reply.ok) throw new Error('No autoconfig');
  const found = parseAutoconfig((await reply.text()).slice(0, LIMIT), email);
  if (!found) throw new Error('No usable servers');
  return found;
}

async function fromDns(domain) {
  const first = async (name) => (await resolveSrv(name)).filter((r) => r.name && r.name !== '.').sort((a, b) => a.priority - b.priority)[0];
  const [imap, smtps, submission] = (await Promise.allSettled([`_imaps._tcp.${domain}`, `_submissions._tcp.${domain}`, `_submission._tcp.${domain}`].map(first))).map((r) => r.value);
  if (!imap || !(smtps || submission)) throw new Error('No service records');
  return {
    imap: { host: imap.name, port: imap.port, security: 'tls' },
    smtp: smtps ? { host: smtps.name, port: smtps.port, security: 'tls' } : { host: submission.name, port: submission.port, security: 'starttls' },
  };
}

/** Returns { imap, smtp } or null. The person still sees and can edit the result. */
export async function discover(email) {
  const domain = String(email).split('@')[1]?.toLowerCase() ?? '';
  if (!/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(domain)) return null;
  return Promise.any([
    fromAutoconfig(`https://autoconfig.${domain}/mail/config-v1.1.xml`, email),
    fromAutoconfig(`https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`, email),
    fromDns(domain),
  ]).catch(() => null);
}
