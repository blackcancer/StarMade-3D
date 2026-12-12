import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createTagFactories, streamBlueprintFolder } from 'starmade-decoder';
import { BlueprintGeometryHost, GeometryView, applyInspectionUpdate } from '../../src/node/geometry.js';
import { encodeStarMadeInspectionFrame, streamStarMadeInspection, streamStarMadePackedInspection } from '../../src/index.js';
import { requireStarMadeDirectory } from '../helpers/gameInstallation';

it.each([
  ['blueprints/Isanth Type-PNR-25-B', 4, 3200],
  ['blueprints-stations/shop/Trade Outpost', 20, 29992]
] as const)('preserves metadata, packed grids and unchanged revisions for %s', async (path, count, blocks) => {
  const source = join(requireStarMadeDirectory(), path);
  const cache = await mkdtemp(join(tmpdir(), '3d-grids-'));
  const host = new BlueprintGeometryHost(cache);
  try {
    const expected: Buffer[] = [], actual: Buffer[] = [];
    const legacy = streamBlueprintFolder(source, {tagFactories:createTagFactories()});
    for await (const event of streamStarMadeInspection(legacy)) expected.push(Buffer.from(encodeStarMadeInspectionFrame(event)));
    const view = new GeometryView();
    view.focus({x:40,y:20,z:40});
    for await (const event of streamStarMadePackedInspection(host.stream(source,{view,parallel:true}))) {
      actual.push(Buffer.from(encodeStarMadeInspectionFrame(event)));
    }
    expect(actual.length).toBe(expected.length);
    expected.sort(Buffer.compare);
    actual.sort(Buffer.compare).forEach((frame,i) => expect(frame.equals(expected[i])).toBe(true));
    const first = await host.refresh(source,null,null);
    const current = applyInspectionUpdate(null,first.update)!;
    expect(current.segments.size).toBe(count);
    expect([...current.segments.values()].reduce((n,s)=>n+s.blockCount!,0)).toBe(blocks);
    const next = await host.refresh(source,first.revision,current.revision.id,{view});
    expect(next.update).toMatchObject({kind:'delta',entities:[],removedEntities:[],removedSegments:[],patches:[],replacements:[]});
    const result = applyInspectionUpdate(current,next.update)!;
    for (const [key,grid] of current.segments) expect(result.segments.get(key)).toBe(grid);
    expect(host.cache.hits).toBe(count*2);
  } finally { await host.close(); await rm(cache,{recursive:true,force:true}); }
}, 20000);
