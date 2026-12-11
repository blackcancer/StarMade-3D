import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCompactAtlas, resolveCustomAtlas } from './atlas-transfer-cache.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');

test('only serves a complete matching atlas derivative and invalidates when the source changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-transfer-test-'));
  try {
    const source = { path: join(root, 'native.png'), encoding: 'png-file' };
    await writeFile(source.path, 'original');
    const info = await stat(source.path, { bigint: true });
    const key = hash(JSON.stringify(['starmade-atlas-webp-exact-v1', source.path, source.encoding,
      ...[info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)]));
    const path = join(root, `${key}.webp`);
    const bytes = Buffer.from('cached validated bytes');
    await writeFile(path, bytes);
    assert.equal(await readCompactAtlas(root, source), undefined);
    await writeFile(`${path}.json`, JSON.stringify({ bytes: bytes.length, sha256: hash(bytes) }));
    assert.deepEqual(await readCompactAtlas(root, source), bytes);
    await writeFile(path, Buffer.alloc(bytes.length));
    assert.equal(await readCompactAtlas(root, source), undefined);
    await writeFile(path, bytes);
    await writeFile(source.path, 'changed atlas');
    assert.equal(await readCompactAtlas(root, source), undefined);
  } finally { await rm(root, { force: true, recursive: true }); }
});

test('custom atlas preparation selects the live override or installed fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-custom-test-'));
  try {
    const fallback = join(root, 'data/textures/customTemplates/256');
    const custom = join(root, 'customBlockTextures/256');
    await mkdir(fallback, { recursive: true });
    await mkdir(custom, { recursive: true });
    await writeFile(join(fallback, 'custom.png'), 'template');
    assert.equal((await resolveCustomAtlas(root, '/256/custom.png')).path, join(fallback, 'custom.png'));
    await writeFile(join(custom, 'custom.png'), 'override');
    assert.equal((await resolveCustomAtlas(root, '/256/custom.png')).path, join(custom, 'custom.png'));
    assert.equal(await resolveCustomAtlas(root, '/256/../custom.png'), undefined);
  } finally { await rm(root, { force: true, recursive: true }); }
});
