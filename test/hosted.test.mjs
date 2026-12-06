import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const publicOrigin = 'https://journal.example';
const credentials = {
  POSTMARK_USERNAME: 'writer',
  POSTMARK_PASSWORD: 'example-password',
};

test('hosted mode guards all routes and requires its HTTPS origin for saves', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'postmark-hosted-'));
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: '0', DATA_DIR: directory, PUBLIC_ORIGIN: publicOrigin, ...credentials },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill();
    await exited;
    await rm(directory, { recursive: true, force: true });
  });
  const [message] = await Promise.race([
    once(child.stdout, 'data'), exited.then(() => { throw Error('Startup failed'); }),
  ]);
  const port = Number(String(message).match(/http:\/\/0\.0\.0\.0:(\d+)/)[1]);
  const authorization = 'Basic ' + Buffer.from(
    credentials.POSTMARK_USERNAME + ':' + credentials.POSTMARK_PASSWORD,
  ).toString('base64');

  const send = (path, { method = 'GET', headers, body } = {}) => new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port, path, method, headers: { Host: 'journal.example', ...headers },
    }, (response) => {
      response.resume();
      response.on('end', () => resolve(response));
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });

  for (const path of ['/', '/style.css', '/write', '/posts/1', '/edit/1', '/missing']) {
    const response = await send(path);
    assert.equal(response.statusCode, 401, path);
    assert.match(response.headers['www-authenticate'], /^Basic /);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-robots-tag'], 'noindex');
  }

  assert.equal((await send('/', { headers: { authorization: 'Basic aW52YWxpZA==' } })).statusCode, 401);
  assert.equal((await send('/', {
    headers: { Host: 'other.example', 'X-Forwarded-Host': 'journal.example', authorization },
  })).statusCode, 403);
  assert.equal((await send('/style.css', { headers: { authorization } })).statusCode, 200);

  const save = (origin, auth = authorization) => send('/save', {
    method: 'POST',
    headers: { origin, authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'title=Hosted+test&body=Private+entry&action=publish',
  });

  assert.equal((await save(publicOrigin, 'Basic aW52YWxpZA==')).statusCode, 401);
  assert.equal((await save('http://journal.example')).statusCode, 403);
  assert.equal((await save('https://other.example')).statusCode, 403);
  const saved = await save(publicOrigin);
  assert.equal(saved.statusCode, 303);
  assert.equal((await send(saved.headers.location, { headers: { authorization } })).statusCode, 200);
  const [setCookie] = saved.headers['set-cookie'];
  assert.match(setCookie, /; Path=\/; Max-Age=7776000; Secure; HttpOnly; SameSite=Lax$/);
  const cookie = setCookie.split(';')[0];
  assert.equal((await send(saved.headers.location, { headers: { cookie } })).statusCode, 200);
  const modified = cookie.slice(0, -1) + (cookie.endsWith('0') ? '1' : '0');
  assert.equal((await send(saved.headers.location, { headers: { cookie: modified } })).statusCode, 401);
  assert.equal((await send(saved.headers.location)).statusCode, 401);
});

test('invalid hosted configuration prevents startup', () => {
  for (const overrides of [
    { POSTMARK_PASSWORD: '' },
    { PUBLIC_ORIGIN: '' },
    { PUBLIC_ORIGIN: 'http://journal.example' },
    { PUBLIC_ORIGIN: 'https://journal.example/path' },
  ]) {
    const result = spawnSync(process.execPath, ['server.mjs'], {
      env: { ...process.env, PORT: '0', PUBLIC_ORIGIN: publicOrigin, ...credentials, ...overrides },
      encoding: 'utf8', timeout: 3000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Hosted mode requires/);
  }
});
