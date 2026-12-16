import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { emptySegment, emptySmd3File, setBlock, writeSmd3 } from 'starmade-decoder';
import { loadStarMadeGeometryResources, BlueprintGeometryHost, GeometryView, applyInspectionUpdate } from '../src/node/geometry.js';

it('ranks regions and slots in blueprint coordinates and retains unknown addresses', () => {
  const view = new GeometryView();
  const target = { entityPath: 'child', regionPath: 'r' };
  const origin = { x: 0, y: 0, z: 0 };
  view.focus({ ...origin, x: 100 });
  expect(view.selection.priority(target)).toBe(0);
  expect(view.selection.priority({ ...target, origin, slot: 1 })).toBe(-68);
  view.offsets.set('child', { ...origin, x: 90 });
  view.focus({ ...origin, x: 100 }, 5);
  expect(view.selection.priority({ ...target, origin, slot: 1 })).toEqual(-0);
  expect(view.selection.priority({ ...target, origin: { ...origin, y: 6 } })).toBe(false);
});

it('decodes concurrently, refocuses, reopens disk grids, applies changes and rejects incomplete or stale updates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'viewer-'));
  const source = join(dir, 'ship'), cache = join(dir, 'cache');
  const host = new BlueprintGeometryHost(cache);
  try {
    await mkdir(join(source, 'DATA'), { recursive: true });
    await writeFile(join(source, 'header.smbph'), Buffer.alloc(36));
    const a = emptySegment(), b = emptySegment(64), c = emptySegment(128);
    const block = { type: 479, active: true, hp: 100, orientation: 2, extra: 63 };
    for (const s of [a,b,c]) setBlock(s, 1, 0, 0, block);
    const save = (...segments: typeof a[]) => writeFile(join(source, 'DATA', 'ship.0.0.0.smd3'),
      writeSmd3({ ...emptySmd3File(), segments, usedSlots: segments.length }));
    await save(a,b,c);
    const view = new GeometryView();
    view.focus({ x: 129, y: 1, z: 1 });
    const first = host.stream(source, { parallel: true, view });
    expect((await first.next()).value).toMatchObject({kind:'entity'});
    const initial = await host.refresh(source, null, null, {parallel:true});
    expect(initial.update.kind).toBe('full');
    const base = applyInspectionUpdate(null, initial.update)!;
    expect(base.segments.size).toBe(3);
    expect((await first.next()).value).toMatchObject({kind:'segment', x:128});
    view.focus({ x: 1, y: 1, z: 1 }, 3);
    expect((await first.next()).value).toMatchObject({kind:'segment', x:0});
    expect((await first.next()).value).toMatchObject({status:'partial'});
    await first.return(undefined);
    expect(host.cache.hits).toBeGreaterThan(0);
    await expect(host.refresh(source,null,null,{view})).rejects.toThrow(/complete/);
    const disk = new BlueprintGeometryHost(cache, 1, 0, 1024 ** 2);
    try {
      expect((await disk.refresh(source,initial.revision,'stale')).update.kind).toBe('full');
      expect(disk.cache.hits).toBe(3);
    } finally { await disk.close(); }
    setBlock(a, 2, 0, 0, block);
    await save(a,b);
    const next = await host.refresh(source,initial.revision,initial.revision.id,{parallel:true});
    expect(next.update.kind).toBe('delta');
    if (next.update.kind !== 'delta') throw Error();
    expect(next.update.removedSegments).toHaveLength(1);
    expect(next.update.patches[0].pairs).toHaveLength(2);
    expect(applyInspectionUpdate(null,next.update)).toBeNull();
    const result = applyInspectionUpdate(base,structuredClone(next.update))!;
    expect(result.segments.size).toBe(2);
    const [changed, unchanged] = [...result.segments.keys()];
    expect(result.segments.get(unchanged)).toBe(base.segments.get(unchanged));
    expect(result.segments.get(changed)?.blocks[2]).toEqual(block);
    expect(base.segments.get(changed)?.blocks[2]).toBeUndefined();
    const events = [];
    for await (const event of host.stream(source)) events.push(event);
    expect(events.at(-1)).toMatchObject({kind:'end', status:'complete', segments:2});
    await expect(host.refresh(source,null,null,{signal:AbortSignal.abort()})).rejects.toThrow(/complete/);
  } finally { await host.close(); await rm(dir,{recursive:true,force:true}); }
}, 15000);

it('loads installed, retired and custom styles with optional edge normals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'geometry-config-'));
  const config = join(root, 'data/config');
  const xml = (type: string, style: number) =>
    `<Config><Block name="test" type="${type}"><BlockStyle>${style}</BlockStyle></Block></Config>`;
  try {
    await mkdir(join(config, 'BACKUP'), { recursive: true });
    await mkdir(join(root, 'customBlockConfig'));
    await writeFile(join(config, 'BlockTypes.properties'), 'HULL=1\nDAMAGE_PULSE_MODULE=417');
    await writeFile(join(config, 'BlockConfig.xml'), xml('HULL', 0));
    await writeFile(join(config, 'BACKUP/BlockConfig.xml'), xml('DAMAGE_PULSE_MODULE_0', 2));
    await writeFile(join(root, 'customBlockConfig/BlockConfigImport.xml'), xml('10', 6));
    const { catalogue, segmentOptions } = loadStarMadeGeometryResources(root);
    expect(catalogue.resolveReference(417).status).toBe('retired');
    expect([1, 417, 10].map(id => segmentOptions.orientationContext.styleAt(id))).toEqual([0, 2, 6]);
    expect(segmentOptions.sideNormals).toBeUndefined();
    const vectors = Buffer.alloc(36);
    for (const offset of [0, 16, 32]) vectors.writeFloatBE(1, offset);
    await writeFile(join(root, 'data/IcoVectors.bin'), vectors);
    expect(loadStarMadeGeometryResources(root).segmentOptions.sideNormals).toBeDefined();
  } finally { await rm(root, { recursive: true, force: true }); }
});
