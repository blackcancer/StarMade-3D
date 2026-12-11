import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import { transform } from 'esbuild';
import { computeStarMadeBlockLightVolume } from '../dist/starmade/blockLighting.js';

// Compile only the previous lighting module beside its existing dependencies.
// This compares the two algorithms without checking out or changing a worktree.
const reference = process.argv[2] ?? 'v1.1.0';
const temporary = new URL(`../dist/starmade/.block-light-reference-${randomUUID()}.mjs`, import.meta.url);
const source = execFileSync('git', ['show', `${reference}:src/starmade/blockLighting.ts`], { encoding: 'utf8' });
const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022' });
try {
  await writeFile(temporary, code, { flag: 'wx' });
  const { computeStarMadeBlockLightVolume: baseline } = await import(temporary.href);
  const fixtures = {
    dense: {
      size: [32, 12, 32],
      solids: Array.from({ length: 900 }, (_, i) => ({ position: [1 + i % 30, 5, 1 + Math.floor(i / 30)] })),
      sources: [
        { grid: [10, 10], position: [10, 6, 10], color: [1, 0, 0, 1] },
        { grid: [20, 20], position: [20, 6, 20], color: [0, 0, 1, 1] }
      ]
    },
    sparse: {
      size: [128, 128, 128],
      solids: [{ position: [4, 4, 4] }, { position: [124, 123, 122] }],
      sources: [{ grid: [3, 4], position: [3, 4, 4], color: [1, 0, 0, 1] }]
    }
  };
  const algorithms = [baseline, computeStarMadeBlockLightVolume];
  const measures = [];
  for (const [label, fixture] of Object.entries(fixtures)) {
    const expected = JSON.stringify(baseline(fixture));
    assert.equal(JSON.stringify(computeStarMadeBlockLightVolume(fixture)), expected, `Lighting output differs on ${label}`);
    const samples = [[], []];
    for (let trial = 0; trial < 7; trial++) {
      for (const index of [trial % 2, 1 - trial % 2]) {
        const start = performance.now();
        algorithms[index](fixture);
        samples[index].push(performance.now() - start);
      }
    }
    const [baselineMs, updatedMs] = samples.map(values => [...values].sort((a, b) => a - b)[3]);
    measures.push({ label, cells: JSON.parse(expected).cells.length,
      sha256: createHash('sha256').update(expected).digest('hex'), baselineMs, updatedMs,
      speedup: baselineMs / updatedMs, samples });
  }
  console.log(JSON.stringify({ ok: true, reference, node: process.version, measures }, null, 2));
} finally {
  await rm(temporary, { force: true });
}
