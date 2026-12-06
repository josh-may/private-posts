import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { archivePage, editorPage, errorPage, postPage } from './views.mjs';

const {
  PORT: port = '5178', DATA_DIR, PUBLIC_ORIGIN, POSTMARK_USERNAME, POSTMARK_PASSWORD,
} = process.env;
const hosted = [PUBLIC_ORIGIN, POSTMARK_USERNAME, POSTMARK_PASSWORD].some((value) => value !== undefined);
let publicUrl;
let credentialDigest;
let sessionKey;
const sessionLifetime = 90 * 24 * 60 * 60;
const cookieName = '__Host-postmark';
if (hosted) {
  publicUrl = URL.parse(PUBLIC_ORIGIN ?? '');
  if (!publicUrl || PUBLIC_ORIGIN !== PUBLIC_ORIGIN.trim()
      || !/^https:\/\/[^/\\?#\s@]+\/?$/.test(PUBLIC_ORIGIN)) {
    throw new Error('Hosted mode requires PUBLIC_ORIGIN to be an HTTPS origin.');
  }
  if (!POSTMARK_USERNAME?.trim() || !POSTMARK_PASSWORD?.trim()
      || /[:\x00-\x1f\x7f]/.test(POSTMARK_USERNAME) || /[\x00-\x1f\x7f]/.test(POSTMARK_PASSWORD)) {
    throw new Error('Hosted mode requires valid POSTMARK_USERNAME and POSTMARK_PASSWORD credentials.');
  }
  sessionKey = scryptSync(POSTMARK_PASSWORD, JSON.stringify(['postmark-session', publicUrl.origin, POSTMARK_USERNAME]), 32);
  credentialDigest = digest(Buffer.from(`${POSTMARK_USERNAME}:${POSTMARK_PASSWORD}`).toString('base64'));
}

const directory = DATA_DIR || join(homedir(), '.local', 'share', 'postmark');
const legacyDirectory = DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
const host = hosted ? '0.0.0.0' : '127.0.0.1';
const style = readFileSync(new URL('./style.css', import.meta.url));

const posts = openStore(join(directory, 'posts'), join(legacyDirectory, 'journal.sqlite'));

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function sessionSignature(expiry) {
  return createHmac('sha256', sessionKey).update(expiry).digest('hex');
}

function remembered(request) {
  const cookie = request.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1);
  const match = /^(\d{10})\.([0-9a-f]{64})$/.exec(token ?? '');
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  return timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(sessionSignature(match[1]), 'hex'));
}

function html(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(body);
}

function redirect(response, location) {
  response.writeHead(303, { Location: location });
  response.end();
}

function fail(response, status, error) {
  html(response, status, errorPage({ error, status }));
}

class FormError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readForm(request) {
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/x-www-form-urlencoded') {
    request.resume();
    throw new FormError(415, 'Submit this form from the journal.');
  }

  const limit = 512 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new FormError(413, 'This form is too large.');
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function save(response, form) {
  const id = form.get('id');
  const title = (form.get('title') ?? '').trim();
  const body = (form.get('body') ?? '').replace(/\r\n?/g, '\n');
  const action = form.get('action');
  const existing = id && validId(id) ? posts.get(Number(id)) : undefined;
  if (id && !existing) return fail(response, 404, 'Entry not found.');
  const kind = existing?.kind ?? 'post';

  let error;
  if (!title || title.length > 200) error = 'Enter a title between 1 and 200 characters.';
  else if (body.length > 50_000) error = 'Keep the entry under 50,000 characters.';
  else if (action !== 'draft' && action !== 'publish') error = 'Choose how to save the entry.';
  else if ((action === 'publish' || existing?.published_at) && !body.trim()) {
    error = 'Write something before publishing.';
  }
  if (error) {
    const entry = { ...existing, kind, title, body };
    return html(response, 422, editorPage({ entry, error }));
  }

  const timestamp = new Date().toISOString();
  const publication = action === 'publish' ? timestamp : null;
  const savedId = posts.save({
    id: existing?.id, title, body, kind,
    published_at: existing?.published_at ?? publication,
    updated_at: timestamp,
  });

  const page = publication || existing?.published_at ? 'posts' : 'edit';
  redirect(response, `/${page}/${savedId}`);
}

function validId(id) {
  return /^[1-9][0-9]*$/.test(id) && Number.isSafeInteger(Number(id));
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (hosted) response.setHeader('X-Robots-Tag', 'noindex');
  response.setHeader('Content-Security-Policy',
    "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const authority = request.headers.host;
  const localPort = request.socket.localPort;
  const portSuffix = localPort === 80 ? '' : `:${localPort}`;

  try {
    const allowedHost = hosted
      ? authority?.toLowerCase() === publicUrl.host
      : authority === `${host}${portSuffix}` || authority === `localhost${portSuffix}`;
    if (!allowedHost) {
      request.resume();
      const message = hosted ? 'Open the journal from its configured address.' : 'Open the journal from its local address.';
      return fail(response, 403, message);
    }

    if (hosted && !remembered(request)) {
      const basic = /^Basic +([A-Za-z0-9+/=]+)$/i.exec(request.headers.authorization ?? '');
      if (!basic || !timingSafeEqual(digest(basic[1]), credentialDigest)) {
        response.setHeader('WWW-Authenticate', 'Basic realm="Postmark", charset="UTF-8"');
        request.resume();
        return fail(response, 401, 'Sign in to open the journal.');
      }
      const expiry = String(Math.floor(Date.now() / 1000) + sessionLifetime);
      response.setHeader('Set-Cookie',
        `${cookieName}=${expiry}.${sessionSignature(expiry)}; Path=/; Max-Age=${sessionLifetime}; Secure; HttpOnly; SameSite=Lax`);
    }

    const [path] = request.url.split('?', 1);
    if (request.method === 'GET') {
      if (path === '/style.css') {
        response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        return response.end(style);
      }
      if (path === '/') return html(response, 200, archivePage({ entries: posts.list() }));
      if (path === '/write') return html(response, 200, editorPage({}));

      const match = /^\/(edit|posts)\/([0-9]+)$/.exec(path);
      if (match && validId(match[2])) {
        const entry = posts.get(Number(match[2]));
        if (entry) {
          const page = match[1] === 'edit' ? editorPage : postPage;
          return html(response, 200, page({ entry }));
        }
      }
      return fail(response, 404, 'Entry not found.');
    }

    if (request.method === 'POST') {
      if (path === '/save') {
        if (request.headers.origin === (publicUrl?.origin ?? `http://${authority}`)) {
          return save(response, await readForm(request));
        }
        request.resume();
        return fail(response, 403, 'Submit this form from the journal.');
      }
      request.resume();
      return fail(response, 404, 'Page not found.');
    }

    response.setHeader('Allow', 'GET, POST');
    return fail(response, 405, 'Method not allowed.');
  } catch (error) {
    if (error instanceof FormError) return fail(response, error.status, error.message);
    console.error(error);
    if (!response.headersSent && !response.destroyed) {
      return fail(response, 500, 'Something went wrong. Try again.');
    }
    response.end();
  }
});

server.listen(Number(port), host, () => {
  console.log(`Journal listening on http://${host}:${server.address().port}`);
});
