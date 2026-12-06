import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStore } from '../store.mjs';

test('migration keeps the post URL, timestamps, exact Markdown and later edits', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'postmark-import-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = join(directory, 'journal.sqlite');
  const posts = join(directory, 'posts');
  const original = {
    id: 17, kind: 'letter', title: 'A "quoted" title',
    published_at: '2026-10-10T01:00:00.000Z', updated_at: '2026-10-11T02:00:00.000Z',
    body: '\n## Saturday\n\n---\n\nTea & toast.\n',
  };
  const db = new DatabaseSync(source);
  db.exec('CREATE TABLE entries (id INTEGER PRIMARY KEY, kind TEXT, title TEXT, published_at TEXT, updated_at TEXT, body TEXT)');
  db.prepare('INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?)').run(...Object.values(original));
  db.close();

  const store = openStore(posts, source);
  assert.deepEqual({ ...store.get(17) }, original);
  const file = join(posts, '17.md');
  const markdown = readFileSync(file, 'utf8');
  assert.ok(markdown.endsWith(original.body));
  writeFileSync(file, markdown.replace('Tea & toast.', 'After breakfast.'));
  const reopened = openStore(posts, source);
  assert.equal(reopened.get(17).body, original.body.replace('Tea & toast.', 'After breakfast.'));
});
