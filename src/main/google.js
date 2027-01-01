// Sign in with Google: the person signs in on Google's own page in their browser, and Stemail gets a
// permission it can renew, never the password. Follows Google's guide for installed apps (PKCE, loopback address).
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const MAIL = 'https://mail.google.com/';
const GOOGLE = { authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token' };
const WAIT_MS = 10 * 60 * 1000;
const EARLY_MS = 2 * 60 * 1000; // renew this long before a token runs out

/** Reads the file Google offers for download after registering a desktop app, or returns null. */
export function googleClient(file) {
  try {
    const { installed } = JSON.parse(readFileSync(file, 'utf8'));
    return installed.client_id && installed.client_secret ? { ...GOOGLE, id: installed.client_id, secret: installed.client_secret } : null;
  } catch {
    return null;
  }
}

const plain = (message, extra = {}) => Object.assign(new Error(message), { plain: true, ...extra });

async function ask(client, fields) {
  let reply;
  let data;
  try {
    reply = await fetch(client.tokenUrl, { method: 'POST', body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...fields }), redirect: 'error', signal: AbortSignal.timeout(20000) });
    data = await reply.json();
  } catch {
    throw plain('Could not reach Google. Check your connection.');
  }
  if (reply.ok && data.access_token) return data;
  if (data.error === 'invalid_grant') throw plain('Google needs you to sign in again.', { refused: true });
  throw plain(`Google did not accept the sign-in (${String(data.error ?? reply.status).slice(0, 80)}).`);
}

const until = (data) => Date.now() + (Number(data.expires_in) || 3600) * 1000;

function page(words, more) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Stemail</title><body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#0f1e3d;color:#f4f8ff;font:18px/1.5 'Segoe UI',system-ui,sans-serif"><h1 style="margin:0">${words}</h1><p>${more}</p></body></html>`;
}

/** Waits on this computer for the browser to come back from Google. */
async function listen(state, signal) {
  let settle;
  const answer = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  answer.catch(() => {});
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
    const ours = request.method === 'GET' && pathname === '/' && searchParams.get('state') === state;
    const code = ours && searchParams.get('code');
    const error = ours && searchParams.get('error');
    const headers = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", connection: 'close' };
    if (!code && !error) {
      response.writeHead(404, headers).end();
      return;
    }
    response.writeHead(200, headers).end(code ? page('Almost done', 'You can close this tab and go back to Stemail.') : page('Nothing was changed', 'You can close this tab and go back to Stemail.'));
    if (code) settle.resolve(code);
    else settle.reject(plain(error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google did not finish the sign-in (${error.slice(0, 80)}).`));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const stop = () => settle.reject(plain('Google sign-in was cancelled.', { cancelled: true }));
  const timer = setTimeout(() => settle.reject(plain('Google sign-in took too long. Try again.')), WAIT_MS);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  return {
    stop,
    redirect: `http://127.0.0.1:${server.address().port}`,
    answer: answer.finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      server.close();
    }),
  };
}

/** Opens Google in the browser and resolves with the address and a renewable permission. */
export async function signIn(client, { open, signal, hint }) {
  const secret = () => randomBytes(32).toString('base64url');
  const verifier = secret();
  const state = secret();
  const { redirect, answer, stop } = await listen(state, signal);
  const url = new URL(client.authUrl);
  url.search = new URLSearchParams({
    client_id: client.id, redirect_uri: redirect, response_type: 'code', scope: `openid email ${MAIL}`, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    access_type: 'offline', prompt: hint ? 'consent' : 'select_account consent', ...(hint ? { login_hint: hint } : {}),
  });
  const [code] = await Promise.all([answer, open(url.href).catch(() => {
    stop();
    throw plain('Your browser could not be opened.');
  })]);
  const data = await ask(client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  // Google lets people untick single permissions.
  if (!String(data.scope ?? '').split(' ').includes(MAIL)) throw plain('Stemail was not allowed to open your mail. Try again and tick the box for Gmail.');
  // The token came straight from Google over HTTPS, so its contents need no further check.
  const { email } = JSON.parse(Buffer.from(String(data.id_token).split('.')[1] ?? '', 'base64url').toString() || '{}');
  if (!email || !data.refresh_token) throw plain('Google did not finish the sign-in. Try again.');
  return { email, refresh: data.refresh_token, access: data.access_token, until: until(data) };
}

/** Hands out a valid access token, renewing it shortly before it runs out. */
export class GoogleToken {
  #client;
  #refresh;
  #access;
  #until;
  #renewing = null;

  constructor(client, { refresh, access = null, until: end = 0 }) {
    this.#client = client;
    this.#refresh = refresh;
    this.#access = access;
    this.#until = end;
  }

  async get() {
    if (!this.#client) throw plain('This copy of Stemail was built without Google sign-in.');
    if (this.#access && Date.now() < this.#until - EARLY_MS) return this.#access;
    this.#renewing ??= ask(this.#client, { grant_type: 'refresh_token', refresh_token: this.#refresh }).then((data) => {
      this.#access = data.access_token;
      this.#until = until(data);
      return this.#access;
    }).finally(() => { this.#renewing = null; });
    return this.#renewing;
  }

  /** The mail server refused the token, so the next one has to be new. */
  drop() { this.#access = null; }
}

/** Gmail ignores dots and treats its two domains as one. */
export const sameMailbox = (a, b) => {
  const [x, y] = [a, b].map((email) => {
    const [name, domain] = email.toLowerCase().split('@');
    return /^(gmail|googlemail)\.com$/.test(domain) ? name.replaceAll('.', '') : `${name}@${domain}`;
  });
  return x === y;
};
