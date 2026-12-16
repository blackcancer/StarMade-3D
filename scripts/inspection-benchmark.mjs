import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseBlueprintFolder, registerAllFactories } from 'starmade-decoder';
import {
  inspectionBlueprintEntities, inspectionDocumentFromBlueprint,
  buildInspectionSegments, blockDefinitionFromElementInfo
} from '../dist/index.js';
import { loadStarMadeGeometryResources } from '../dist/node/geometry.js';

const root = process.env.STARMADE_DIR;
if (!root) throw new Error('Set STARMADE_DIR to the local game installation');
registerAllFactories();
const { catalogue, segmentOptions } = loadStarMadeGeometryResources(root);
const definitions = new Map(Array.from(catalogue, block =>
  [block.id, blockDefinitionFromElementInfo(catalogue.getElementInfoById(block.id))]));

for (const folder of ['blueprints/Isanth Type-PNR-25-B', 'blueprints-stations/shop/Trade Outpost']) {
  const blueprint = parseBlueprintFolder(join(root, folder), { segmentOptions });
  const nodes = inspectionBlueprintEntities(blueprint.root, 'root');
  const make = () => inspectionDocumentFromBlueprint(nodes, definitions, 'bench').document;
  const doc = make();
  const changes = doc.query().slice(0, 32).map(({ ref, state }) =>
    ({ kind: 'block', ref, state: { ...state, hp: 1 } }));
  if (changes.length !== 32) throw new Error('Expected at least 32 occupied cells');
  const cases = {
    make,
    one: () => doc.apply(0, [changes[0]]),
    batch: () => doc.apply(0, changes),
    mesh: () => buildInspectionSegments(doc, 'root', undefined, { blockDefinitions: definitions })
  };
  const hash = createHash('sha256');
  const medianMs = {};
  for (const [name, run] of Object.entries(cases)) {
    const times = [];
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      const output = run();
      if (i >= 2) times.push(performance.now() - start);
      // Keep checksums and disposal outside the measured interval.
      if (name === 'mesh') {
        for (const { batches } of output) {
          for (const geometry of [batches.opaque, batches.blended]) {
            if (i === 0) {
              for (const attribute of [...Object.values(geometry.attributes), geometry.index]) {
                if (attribute) hash.update(attribute.array);
              }
            }
            geometry.dispose();
          }
        }
      } else if (i === 0) hash.update(JSON.stringify(output.entities));
    }
    medianMs[name] = times.sort((a, b) => a - b)[3];
  }
  console.log(JSON.stringify({ folder, medianMs, sha256: hash.digest('hex') }));
}
