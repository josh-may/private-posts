import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('write, save a draft, publish and revise a post', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'postmark-test-'));
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: '0', DATA_DIR: directory },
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
  const origin = String(message).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const page = async (path) => {
    const response = await fetch(origin + path, { redirect: 'manual' });
    assert.equal(response.status, 200);
    return response.text();
  };
  const save = (fields) => fetch(origin + '/save', {
    method: 'POST', headers: { origin }, body: new URLSearchParams(fields), redirect: 'manual',
  });

  assert.match(await page('/write'), /<textarea/);
  const title = 'Saturday morning';
  const body = '## A quiet morning\n\nFirst paragraph.\n\nTea & toast.';
  const draft = await save({ title, body, action: 'draft' });
  assert.equal(draft.status, 303);
  const editPath = draft.headers.get('location');
  assert.match(editPath, /^\/edit\/\d+$/);
  const id = editPath.split('/').at(-1);
  assert.ok((await page('/')).includes(title));
  assert.ok((await page(editPath)).includes('Tea &amp; toast.'));

  const published = await save({ id, title, body, action: 'publish' });
  assert.equal(published.status, 303);
  assert.equal(published.headers.get('location'), '/posts/' + id);
  const article = await page('/posts/' + id);
  assert.match(article, /<h1[^>]*>Saturday morning<\/h1>/);
  assert.match(article, /<h2>A quiet morning<\/h2>/);
  assert.match(article, /<p>First paragraph\.<\/p>\s*<p>Tea &amp; toast\.<\/p>/);
  assert.ok((await page('/')).includes('/posts/' + id));
  const revised = await save({ id, title, body: 'One more thought.', action: 'publish' });
  assert.equal(revised.headers.get('location'), '/posts/' + id);
  assert.ok((await page('/posts/' + id)).includes('One more thought.'));
});
