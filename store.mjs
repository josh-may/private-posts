import {
  linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const metadata = ['title', 'kind', 'published_at', 'updated_at'];
const filenamePattern = /^([1-9][0-9]*)\.md$/;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function validId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

function serialize(entry) {
  const isText = (value) => typeof value === 'string' && value.isWellFormed();
  if (!isText(entry.title) || !['letter', 'post'].includes(entry.kind)
      || (entry.published_at !== null && !isText(entry.published_at))
      || !isText(entry.updated_at) || !isText(entry.body)) {
    throw new Error('Invalid journal entry.');
  }
  const header = metadata.map((key) => `${key}: ${JSON.stringify(entry[key])}`).join('\n');
  return `---\n${header}\n---\n${entry.body}`;
}

function readEntry(path, id) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }

  try {
    const document = decoder.decode(bytes);
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(document);
    if (!match) throw new Error('Missing front matter.');
    const entry = { id, body: document.slice(match[0].length) };
    for (const line of match[1].split(/\r?\n/)) {
      const field = /^([a-z_]+): ([\s\S]*)$/.exec(line);
      if (!field || !metadata.includes(field[1]) || Object.hasOwn(entry, field[1])) {
        throw new Error('Invalid front matter field.');
      }
      entry[field[1]] = JSON.parse(field[2]);
    }
    serialize(entry);
    return entry;
  } catch (error) {
    throw new Error(`Could not read journal entry ${path}.`, { cause: error });
  }
}

function exists(path) {
  try {
    statSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function writeAtomically(directory, path, contents, replace = false) {
  const temporaryDirectory = mkdtempSync(join(directory, '.writing-'));
  const temporary = join(temporaryDirectory, 'entry');
  try {
    writeFileSync(temporary, contents, { mode: 0o600, flush: true });
    if (replace) renameSync(temporary, path);
    else linkSync(temporary, path);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function migrate(directory, legacyDbPath, pathFor, get) {
  const marker = join(directory, '.sqlite-migrated');
  if (!legacyDbPath || exists(marker) || !exists(legacyDbPath)) return;

  const database = new DatabaseSync(legacyDbPath, { readOnly: true });
  let entries;
  try {
    entries = database.prepare('SELECT id, kind, title, body, published_at, updated_at FROM entries ORDER BY id').all();
  } finally {
    database.close();
  }

  const pending = [];
  for (const entry of entries) {
    if (!validId(entry.id)) throw new Error(`Invalid SQLite entry ID ${entry.id}.`);
    const contents = serialize(entry);
    const existing = get(entry.id);
    if (!existing) pending.push({ id: entry.id, contents });
    else if (serialize(existing) !== contents) {
      if (exists(marker)) return;
      throw new Error(`SQLite migration conflicts with journal entry ${entry.id}.`);
    }
  }

  for (const { id, contents } of pending) {
    if (exists(marker)) return;
    try {
      writeAtomically(directory, pathFor(id), contents);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (exists(marker)) return;
      const existing = get(id);
      if (!existing || serialize(existing) !== contents) {
        throw new Error(`SQLite migration conflicts with journal entry ${id}.`);
      }
    }
  }

  try {
    writeAtomically(directory, marker, 'Imported journal.sqlite entries.\n');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

export function openStore(directory, legacyDbPath) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });

  const pathFor = (id) => join(directory, `${id}.md`);
  const get = (id) => validId(id) ? readEntry(pathFor(id), id) : undefined;
  const ids = () => readdirSync(directory).flatMap((name) => {
    const match = filenamePattern.exec(name);
    if (!match) return [];
    const id = Number(match[1]);
    if (!validId(id)) throw new Error(`Invalid journal filename ${name}.`);
    return [id];
  });

  migrate(directory, legacyDbPath, pathFor, get);

  return {
    list() {
      return ids().map(get).filter(Boolean).sort((left, right) => {
        const leftDate = left.published_at ?? left.updated_at;
        const rightDate = right.published_at ?? right.updated_at;
        if (leftDate === rightDate) return right.id - left.id;
        return leftDate < rightDate ? 1 : -1;
      });
    },
    get,
    save(entry) {
      const contents = serialize(entry);
      if (entry.id !== undefined) {
        if (!get(entry.id)) throw new Error(`Journal entry ${entry.id} does not exist.`);
        writeAtomically(directory, pathFor(entry.id), contents, true);
        return entry.id;
      }

      let id = ids().reduce((maximum, current) => Math.max(maximum, current), 0) + 1;
      while (validId(id)) {
        try {
          writeAtomically(directory, pathFor(id), contents);
          return id;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          id += 1;
        }
      }
      throw new Error('No journal entry IDs are available.');
    },
  };
}
