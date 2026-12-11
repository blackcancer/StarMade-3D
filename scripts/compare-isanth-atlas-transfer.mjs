import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.argv[2];
if (!directory) throw new Error('Provide the directory containing the paired Isanth receipts');
const read = async (mode, profile, trial) => {
  const path = join(directory, `${mode}-${profile}-${trial}`);
  return { path, report: JSON.parse(await readFile(join(path, 'result.json'), 'utf8')) };
};
const median = values => [...values].sort((a, b) => a - b)[1];
const measures = {};
for (const profile of ['slow', 'fast']) {
  const pairs = [];
  for (let trial = 1; trial <= 3; trial++) {
    const [reference, updated] = await Promise.all([read('png', profile, trial), read('webp', profile, trial)]);
    assert(reference.report.ok && updated.report.ok, 'Both recordings must be successful');
    assert.deepEqual(reference.report.network, updated.report.network, 'Network conditions changed');
    assert.equal(profile === 'slow', Boolean(reference.report.network), 'Incorrect network profile');
    const pixels = reference.report.atlasPixels;
    assert.equal(Object.keys(pixels).length, 11, 'Expected eleven 4K readbacks');
    assert.deepEqual(updated.report.atlasPixels, pixels, `Atlas bytes differ in ${profile} trial ${trial}`);
    for (const view of ['overview', 'front', 'slabs', 'inner']) {
      const files = await Promise.all([reference.path, updated.path].map(path => readFile(join(path, `${view}.png`))));
      assert(files[0].equals(files[1]), `Rendered view differs: ${profile} trial ${trial} ${view}`);
    }
    function measure({ coldStart, shaderPreparation }) {
      assert.equal(coldStart.atlases.length, 11);
      const atlasMs = Math.max(...coldStart.atlases.map(atlas => atlas.finishMs)) -
        Math.min(...coldStart.atlases.map(atlas => atlas.startMs));
      return { readyMs: coldStart.firstReadyMs, atlasMs, atlasBytes: coldStart.atlasBytes,
        initMs: shaderPreparation.textureInitCallsMs.reduce((sum, duration) => sum + duration, 0),
        firstShadowMs: shaderPreparation.firstFinalShadowCallMs };
    }
    const before = measure(reference.report);
    const after = measure(updated.report);
    assert(after.atlasBytes < before.atlasBytes, 'Expected actual transfer reduction');
    pairs.push({ trial, before, after });
  }
  const medians = Object.fromEntries(['before', 'after'].map(mode => [mode,
    Object.fromEntries(Object.keys(pairs[0][mode]).map(key => [key, median(pairs.map(pair => pair[mode][key]))]))]));
  measures[profile] = { pairs, medians };
}
const result = { ok: true, atlasReadbackMatches: 66, renderCaptureMatches: 24, measures };
await writeFile(join(directory, 'comparison.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
