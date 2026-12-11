import { resolve } from 'node:path';
import { isanthAtlasSources, prepareCompactAtlas } from './atlas-transfer-cache.mjs';

if (!process.env.STARMADE_DIR) throw new Error('STARMADE_DIR is required');
const cache = resolve(process.env.STARMADE_ATLAS_CACHE ?? 'validation/atlas-transfer-cache');
const sources = await isanthAtlasSources(resolve(process.env.STARMADE_DIR));
const started = performance.now();
const entries = [];
// Two local encodes strike a balance between CPU throughput and RGBA memory use.
for (let index = 0; index < sources.length; index += 2) {
  const batch = await Promise.allSettled(sources.slice(index, index + 2).map(source => prepareCompactAtlas(cache, source)));
  for (const entry of batch) entries.push(entry.status === 'fulfilled' ? entry.value : { error: entry.reason.message });
}
const ok = entries.every(entry => !entry.error);
console.log(JSON.stringify({ ok, cache, elapsedMs: performance.now() - started, entries }, null, 2));
if (!ok) process.exitCode = 1;
