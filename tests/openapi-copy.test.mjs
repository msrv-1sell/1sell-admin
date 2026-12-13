import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../contracts/', import.meta.url);
const openapi = 'http/core.openapi.yaml';
const dto = 'schemas/dto';
const lock = JSON.parse(readFileSync(new URL('core-openapi.lock.json', root), 'utf8'));

test('Core OpenAPI copy matches the pinned version and files', () => {
  const contents = readFileSync(new URL(openapi, root), 'utf8');
  const info = contents.match(/^info:\r?\n((?: +[^\r\n]*\r?\n)*)/m)?.[1];
  const version = info?.match(/^ {2}version: ['"]?(\d+\.\d+\.\d+)['"]? *$/m)?.[1];
  assert.match(lock.version, /^\d+\.\d+\.\d+$/);
  assert.equal(version, lock.version, 'Core OpenAPI info.version differs from the lock file');

  const schemas = readdirSync(new URL(dto, root), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map(entry => relative(fileURLToPath(root), join(entry.parentPath, entry.name)).split(sep).join('/'));
  const files = [openapi, ...schemas].sort();
  assert.deepEqual(files, Object.keys(lock.sha256).sort(), 'The local DTO list differs from the lock file');
  for (const file of files) {
    const digest = createHash('sha256').update(readFileSync(new URL(file, root))).digest('hex');
    assert.equal(digest, lock.sha256[file], 'Stale or modified Core contract file: ' + file);
  }
});
