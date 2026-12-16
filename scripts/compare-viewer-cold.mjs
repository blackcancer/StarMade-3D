import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.argv[2];
if (!directory) throw Error('Provide the directory containing both COLD_ONLY=1 runs');
const read = file => readFile(join(directory, file));
const load = async mode => JSON.parse(await read(mode + '.json'));
const [before, after] = await Promise.all([load('before'), load('after')]);

function stats(rows) {
  const ms = rows.map(row => row.readyMs);
  const sorted = [...ms].sort((a,b) => a-b);
  const middle = Math.floor(ms.length / 2);
  return { ms, min: sorted[0], median: (sorted[middle] + sorted[ms.length-1-middle])/2, max: sorted.at(-1) };
}

for (const name of ['isanth','outpost']) {
  const [base, candidate] = [before,after].map(rows => rows.filter(row => row.name === name));
  assert(base.length >= 5 && base.length === candidate.length, 'Expected at least five complete pairs per scene');
  for (const [i, row] of base.entries()) {
    for (const sample of [row,candidate[i]]) {
      assert.equal(sample.i,i);
      assert.equal(sample.cacheStatus,'miss');
      assert.equal(sample.stream.status,'complete');
      assert(Number.isFinite(sample.readyMs) && sample.readyMs > 0);
      for (const field of ['blocks','lods','vertices']) assert.equal(sample[field],base[0][field]);
      assert.equal(sample.stream.segments,base[0].stream.segments);
    }
    for (const view of ['overview','close']) {
      const file = name + '-' + view + '.png';
      const reference = await read('before-0-' + file);
      for (const mode of ['before','after']) {
        const path = mode + '-' + i + '-' + file;
        assert(reference.equals(await read(path)), 'Image mismatch in ' + path);
      }
    }
  }
  const baseline = stats(base), optimized = stats(candidate);
  console.log(JSON.stringify({name, baseline, optimized, reductionPercent: 100*(1-optimized.median/baseline.median)}));
}
