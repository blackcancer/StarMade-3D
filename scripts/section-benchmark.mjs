import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Group } from 'three';
import { registerAllFactories, parseBlueprintFolder } from 'starmade-decoder';
import {
  inspectionBlueprintEntities, createViewerInspection, blockDefinitionFromElementInfo,
  createStarMadeCubeAtlasLayout, encodeStarMadeInspectionFrame, readStarMadePackedInspectionStream
} from '../dist/index.js';
import { loadStarMadeGeometryResources, BlueprintGeometryHost } from '../dist/node/geometry.js';

registerAllFactories();
const root = process.env.STARMADE_DIR;
if (!root) throw new Error('Set STARMADE_DIR before benchmarking');
const { catalogue, segmentOptions } = loadStarMadeGeometryResources(root);
const blockDefinitions = new Map(Array.from(catalogue, b =>
  [b.id, blockDefinitionFromElementInfo(catalogue.getElementInfoById(b.id))]));
const dir = mkdtempSync(join(tmpdir(), 'bench-grids-'));
const host = new BlueprintGeometryHost(dir);

try {
  for (const folder of ['blueprints/Isanth Type-PNR-25-B', 'blueprints-stations/shop/Trade Outpost']) {
    const file = join(root, folder);
    const nodes = inspectionBlueprintEntities(parseBlueprintFolder(file, { segmentOptions }).root, 'root');
    const roots = new Map(nodes.map(node => [node.name, new Group()]));
    const view = createViewerInspection({
      entities: nodes, blockDefinitions, layout: createStarMadeCubeAtlasLayout(256)
    }, roots, new Set(), nodes, () => {});
    const hash = createHash('sha256');
    const times = [];
    try {
      for (let limit = 0; limit <= 6; limit++) {
        const start = performance.now();
        view.apply({ axis: 1, limit });
        times.push(performance.now() - start);
        for (const group of roots.values()) for (const mesh of group.children) {
          for (const attribute of [...Object.values(mesh.geometry.attributes), mesh.geometry.index]) {
            if (attribute) hash.update(attribute.array);
          }
        }
      }
    } finally { view.dispose(); }

    const frames = [];
    for await (const event of host.stream(file, { segmentOptions })) {
      if (event.kind === 'segment') frames.push(encodeStarMadeInspectionFrame({
        kind: 'segment', entityId: 'x', segment: event, headerVersion: event.headerVersion
      }));
      if (event.kind === 'end' && event.status !== 'complete') throw Error('Incomplete geometry');
    }
    frames.push(encodeStarMadeInspectionFrame({ kind: 'end', status: 'complete' }));
    const decode = [];
    async function* source() { yield* frames; }
    for (let i = 0; i < 33; i++) {
      const start = performance.now();
      for await (const event of readStarMadePackedInspectionStream(source())) {
        if (i === 0 && event.kind === 'segment') hash.update(event.segment.words);
      }
      decode.push(performance.now() - start);
    }
    console.log(JSON.stringify({
      folder, times, decode: decode.slice(4).sort((a,b) => a-b)[14], hash: hash.digest('hex')
    }));
  }
} finally {
  await host.close();
  rmSync(dir, { recursive: true });
}
