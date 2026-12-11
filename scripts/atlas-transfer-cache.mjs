import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { resolveBlockTextureAsset } from './block-texture-asset.mjs';

const run = promisify(execFile);
const hash = data => createHash('sha256').update(data).digest('hex');
const atlasSize = 4096 * 4096 * 4;
const maxBytes = 128 * 1024 * 1024;
const runBinary = { encoding: 'buffer', maxBuffer: maxBytes, timeout: 180_000 };
const keyVersion = 'starmade-atlas-webp-exact-v1';

function customAtlasSources(root, requestPath) {
  if (!/^\/256\/custom(?:_NRM)?\.png$/.test(requestPath)) return undefined;
  return [join(root, 'customBlockTextures', requestPath), join(root, 'data/textures/customTemplates', requestPath)];
}

export async function resolveCustomAtlas(root, requestPath) {
  for (const path of customAtlasSources(root, requestPath) ?? []) {
    try {
      if ((await stat(path)).isFile()) return { path, encoding: 'png-file' };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return undefined;
}

async function sourceIdentity(source) {
  const info = await stat(source.path, { bigint: true });
  if (!info.isFile() || info.size > maxBytes) throw new Error('Unsupported atlas source');
  return hash(JSON.stringify([keyVersion, resolve(source.path), source.encoding,
    ...[info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)]));
}

/** Read only a complete, validated derivative of the current native atlas. */
export async function readCompactAtlas(cache, source) {
  try {
    const identity = await sourceIdentity(source);
    const path = join(cache, `${identity}.webp`);
    const expected = JSON.parse(await readFile(`${path}.json`, 'utf8'));
    if (!Number.isSafeInteger(expected.bytes) || expected.bytes <= 0 || expected.bytes > atlasSize ||
        (await stat(path)).size !== expected.bytes) return undefined;
    const bytes = await readFile(path);
    if (hash(bytes) !== expected.sha256 || await sourceIdentity(source) !== identity) return undefined;
    return bytes;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Prepare from the original PNG or TGA, then verify every byte before publishing. */
export async function prepareCompactAtlas(cache, source) {
  const identity = await sourceIdentity(source);
  const cached = await readCompactAtlas(cache, source);
  if (cached) return { source: source.path, bytes: cached.length, reused: true };
  await mkdir(cache, { recursive: true });
  const temporary = join(cache, `${randomUUID()}.tmp`);
  const input = source.encoding === 'png-file' ? source.path : `${temporary}.${source.encoding}`;
  const encoded = `${temporary}.webp`;
  const metadata = `${temporary}.json`;
  try {
    if (source.encoding !== 'png-file') {
      const { stdout } = await run('unzip', ['-p', source.path], runBinary);
      await writeFile(input, stdout, { flag: 'wx' });
    }
    await run('magick', [input, '-define', 'webp:lossless=true', '-define', 'webp:exact=true',
      '-define', 'webp:method=2', '-quality', '100', encoded], runBinary);
    const rgba = async path => {
      const { stdout } = await run('magick', [path, '-depth', '8', 'rgba:-'], runBinary);
      return stdout;
    };
    const expected = await rgba(input);
    if (expected.length !== atlasSize || !(await rgba(encoded)).equals(expected)) {
      throw new Error(`RGBA verification failed for ${source.path}`);
    }
    const bytes = await readFile(encoded);
    if (await sourceIdentity(source) !== identity) throw new Error(`Atlas changed during preparation: ${source.path}`);
    const destination = join(cache, `${identity}.webp`);
    await writeFile(metadata, JSON.stringify({ bytes: bytes.length, sha256: hash(bytes) }), { flag: 'wx' });
    await rename(encoded, destination);
    await rename(metadata, `${destination}.json`);
    return { source: source.path, bytes: bytes.length, rgbaSHA256: hash(expected), reused: false };
  } finally {
    const temporaryFiles = source.encoding === 'png-file' ? [encoded, metadata] : [input, encoded, metadata];
    await Promise.all(temporaryFiles.map(path => rm(path, { force: true })));
  }
}

export async function isanthAtlasSources(root) {
  const blockRoot = join(root, 'data/textures/block');
  const names = ['t000', 't001', 't002', 't003', 't000_NRM', 't001_NRM', 't002_NRM', 't003_NRM', 'overlays'];
  const sources = names.map(name => resolveBlockTextureAsset(blockRoot, `/Default/256/${name}.png`));
  sources.push(await resolveCustomAtlas(root, '/256/custom.png'), await resolveCustomAtlas(root, '/256/custom_NRM.png'));
  if (sources.some(source => !source)) throw new Error('Isanth 4K atlas pack is incomplete');
  return sources;
}
