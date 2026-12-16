import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import {
  Smd3OrientationContext, parseSmd3, writeSmd3, emptySegment, emptySmd3File, setBlock,
  type GeometryOptions
} from 'starmade-decoder';
import { BlueprintGeometryHost, applyInspectionUpdate } from '../../src/node/geometry.js';
import { encodeStarMadeInspectionFrame, readStarMadeInspectionStream } from '../../src/index.js';

const styles = Array.from({ length: 7 }, (_, blockStyle) => ({ id: blockStyle + 1, blockStyle }));
const orientationContext = Smd3OrientationContext.fromCatalogue(styles);

// A single record at the origin. Encode old layouts independently of the v7 writer.
function region(version: number, kind: number, payload: Buffer = Buffer.alloc(0)) {
  const offset = 4 + 4096 * 4;
  const bytes = Buffer.alloc(offset + 22 + payload.length);
  bytes[0] = 7;
  bytes.writeUInt16BE(1, 4 + 2184 * 4);
  bytes.writeUInt16BE(22 + payload.length, 6 + 2184 * 4);
  bytes[offset] = version;
  bytes[offset + 21] = kind;
  payload.copy(bytes, offset + 22);
  return bytes;
}

function zlibRegion(version: number, words: number[]) {
  const width = version === 7 ? 4 : 3;
  const plain = Buffer.alloc(32768 * width);
  words.forEach((word, i) => {
    if (version === 2 || version === 7) plain.writeUIntBE(word, i * width, width);
    else plain.writeUIntLE(word, i * width, width);
  });
  const compressed = deflateSync(plain);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(compressed.length);
  return region(version, 1, Buffer.concat([size, compressed]));
}

async function fixture(bytes: Buffer, run: (host: BlueprintGeometryHost, file: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'compat-'));
  const host = new BlueprintGeometryHost(join(dir, 'cache'));
  try {
    const file = join(dir, 'ship.0.0.0.smd3');
    await writeFile(file, bytes);
    await run(host, file);
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }); }
}

async function checkGrid(bytes: Buffer, segmentOptions: GeometryOptions['segmentOptions'], count: number) {
  const [expected] = parseSmd3(bytes, segmentOptions).segments;
  expect(expected.blockCount).toBe(count);
  await fixture(bytes, async (host, file) => {
    const frames: Uint8Array[] = [];
    for await (const event of host.stream(file, { parallel: true, segmentOptions })) {
      if (event.kind === 'segment') {
        frames.push(encodeStarMadeInspectionFrame({
          kind: 'segment', entityId: 'ship', headerVersion: event.headerVersion, segment: event
        }));
      } else if (event.kind === 'end') {
        expect(event.status).toBe('complete');
        frames.push(encodeStarMadeInspectionFrame({ kind: 'end', status: 'complete' }));
      }
    }
    expect(frames).toHaveLength(2);
    const { update } = await host.refresh(file, null, null, { segmentOptions });
    const [warm] = applyInspectionUpdate(null, update)!.segments.values();
    expect(host.cache.hits).toBe(1);
    async function* chunks() { yield* frames; }
    for await (const event of readStarMadeInspectionStream(chunks())) {
      if (event.kind !== 'segment') continue;
      for (const grid of [event.segment, warm]) {
        expect(grid.version).toBe(expected.version);
        expect(grid.blockCount).toBe(count);
        const mismatch = expected.blocks.findIndex((b, i) => {
          const value = grid.blocks[i];
          if (!value) return !!(b.type || b.hp || b.active || b.orientation || b.extra);
          return b.type !== value.type || b.hp !== value.hp || b.active !== value.active ||
            b.orientation !== value.orientation || (b.extra ?? 0) !== value.extra;
        });
        expect(mismatch).toBe(-1);
      }
    }
  });
  return expected;
}

it.each([2, 3, 4, 5, 6, 7])('preserves every dense v%i orientation through workers, transport and cache', async version => {
  const segment = emptySegment();
  const raw: number[] = [];
  const expected = [];
  for (const { id, blockStyle } of styles) for (const active of [false, true]) {
    for (let angle = 0; angle < (version === 2 ? 16 : 32); angle++) {
      const orientation = version === 2 && !active && [2, 4, 5, 6].includes(blockStyle) ? (angle + 16) % 24 : angle;
      const block = { type: version === 7 ? 8192 - id : id, hp: 127, active, orientation };
      const index = expected.length;
      if (version === 7) setBlock(segment, index % 32, index >> 5, 0, { ...block, extra: 63 });
      else raw.push(version === 2
        ? id | (255 << 11) | (Number(!active) << 19) | (angle << 20)
        : id | (127 << 11) | (Number(active) << 18) | (angle << 19));
      expected.push(version === 7 ? { ...block, extra: 63 } : block);
    }
  }
  const bytes = version === 7 ? writeSmd3({ ...emptySmd3File(), segments: [segment], usedSlots: 1 }) : zlibRegion(version, raw);
  const grid = await checkGrid(bytes, { orientationContext, strictOrientations: true }, expected.length);
  expect(grid.blocks.slice(0, expected.length)).toMatchObject(expected);
  if (version < 6) expect(() => writeSmd3(parseSmd3(bytes))).toThrow(/source segment/);
  else expect(parseSmd3(writeSmd3(parseSmd3(bytes))).segments[0].version).toBe(7);
}, 20000);

it('only reads legacy big-endian v7 zlib when explicitly enabled', async () => {
  const bytes = zlibRegion(7, [0xffffffff]);
  expect(() => parseSmd3(bytes)).toThrow();
  const grid = await checkGrid(bytes, { legacyV7ZlibBigEndian: true }, 1);
  expect(grid.blocks[0]).toMatchObject({ type: 8191, orientation: 31, extra: 63 });
});

it.each([3, 4, 5, 6, 7])('reads explicit empty v%i records', async version => {
  await checkGrid(region(version, 2), {}, 0);
});

it.each([6, 7])('handles v%i uniform, side planes and every bitmap width', async version => {
  const single = Buffer.alloc(4);
  single.writeUInt32BE(3 | (19 << (version === 6 ? 19 : 21)));
  const uniform = await checkGrid(region(version, 3, single), {}, 32768);
  expect(uniform.blocks[32767].orientation).toBe(19);
  const edge = region(version, 5, single);
  expect(() => parseSmd3(edge)).toThrow(/sideNormals/);
  const sideNormals = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }] as const;
  const clipped = await checkGrid(edge, { sideNormals }, 15 ** 3);
  expect(clipped.blocks[32767].orientation).toBe(19);
  for (const shift of [3, 4, 5]) {
    const bitmap = Buffer.alloc(16 + (32768 >> shift) * 4);
    bitmap.writeUInt32BE(shift);
    bitmap.writeUInt32BE(2, 4);
    single.copy(bitmap, 12);
    bitmap.writeUInt32BE(1, 16);
    const grid = await checkGrid(region(version, 4, bitmap), {}, 1);
    expect(grid.blocks[0].orientation).toBe(19);
  }
}, 20000);

it('rejects unsupported segment versions and optimized historical records', () => {
  for (const version of [1, 8]) expect(() => parseSmd3(region(version, 2))).toThrow(/version/);
  expect(() => parseSmd3(region(2, 2))).toThrow(/dense/);
  for (const version of [3, 4, 5]) for (const kind of [3, 4, 5]) {
    expect(() => parseSmd3(region(version, kind, Buffer.alloc(8)))).toThrow(/Pre-v6/);
  }
});

it('replays ambiguous v2 diagnostics from cache and invalidates grids when a style becomes known', async () => {
  await fixture(zlibRegion(2, [0x380003]), async (host, file) => {
    const missing = Smd3OrientationContext.fromCatalogue([]);
    for (const parallel of [true, false]) {
      const issues: string[] = [];
      const { update } = await host.refresh(file, null, null, { parallel, segmentOptions: {
        orientationContext: missing, onOrientationIssue: issue => issues.push(issue.reason)
      } });
      expect(issues).toEqual(['unknown-type']);
      expect([...applyInspectionUpdate(null, update)!.segments.values()][0].blocks[0].orientation).toBe(3);
    }
    expect(host.cache.hits).toBe(1);
    await expect(host.refresh(file, null, null, { segmentOptions: {
      orientationContext: missing, strictOrientations: true
    } })).rejects.toThrow();
    const { update } = await host.refresh(file, null, null, { segmentOptions: { orientationContext, strictOrientations: true } });
    expect([...applyInspectionUpdate(null, update)!.segments.values()][0].blocks[0].orientation).toBe(19);
  });
});

it('migrates only the v2 segment of a mixed-version blueprint, including cache refresh', async () => {
  const offset = 4 + 4096 * 4;
  const sector = 48 * 1024;
  const mixed = Buffer.alloc(offset + 6 * sector);
  mixed[0] = 7;
  for (const [i, version] of [2, 3, 4, 5, 6, 7].entries()) {
    const segment = emptySegment();
    setBlock(segment, 0, 0, 0, { type: 3, hp: 0, active: false, orientation: 3 });
    const input = version === 7
      ? writeSmd3({ ...emptySmd3File(), segments: [segment], usedSlots: 1 })
      : zlibRegion(version, [version === 2 ? 0x380003 : 3 | (3 << 19)]);
    const length = input.readUInt16BE(6 + 2184 * 4);
    mixed.writeUInt16BE(i + 1, 4 + (2184 + i) * 4);
    mixed.writeUInt16BE(length, 6 + (2184 + i) * 4);
    input.copy(mixed, offset + i * sector, offset, offset + length);
    mixed.writeInt32BE(i * 32, offset + i * sector + 9);
  }
  await fixture(mixed, async (host, file) => {
    const segmentOptions = { orientationContext, strictOrientations: true };
    const first = await host.refresh(file, null, null, { segmentOptions, parallel: true });
    const current = applyInspectionUpdate(null, first.update)!;
    const grids = [...current.segments.values()].sort((a, b) => a.x - b.x);
    expect(grids.map(s => s.version)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(grids.map(s => s.blocks[0].orientation)).toEqual([19, 3, 3, 3, 3, 3]);
    const next = await host.refresh(file, first.revision, current.revision.id, { segmentOptions });
    expect(next.update).toMatchObject({ kind: 'delta', patches: [], replacements: [], removedSegments: [] });
    expect(host.cache.hits).toBe(6);
  });
});
