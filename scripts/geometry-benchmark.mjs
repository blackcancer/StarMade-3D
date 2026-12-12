import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { streamStarMadeInspection, streamStarMadePackedInspection, encodeStarMadeInspectionFrame } from '../dist/index.js';
import { BlueprintGeometryHost, GeometryView, applyInspectionUpdate } from '../dist/node/geometry.js';

const baseline = await import('../validation/decoder240-dependency/node_modules/starmade-decoder/dist/index.js');
const dir = process.env.VIEWER_OUTPUT ?? 'validation/v1.4.0/decoder250';
await mkdir(dir, {recursive:true});
const results = {};
const median = values => values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
for (const [name, path, parallel] of [
  ['isanth','blueprints/Isanth Type-PNR-25-B',false],
  ['outpost','blueprints-stations/shop/Trade Outpost',true]
]) {
  const source = join(process.env.STARMADE_DIR,path);
  const cache = await mkdtemp(join(tmpdir(),'geometry-'));
  const host = new BlueprintGeometryHost(cache);
  try {
    async function run(legacy) {
      const start = performance.now();
      const stream = legacy
        ? streamStarMadeInspection(baseline.streamBlueprintFolder(source,{tagFactories:baseline.createTagFactories()}))
        : streamStarMadePackedInspection(host.stream(source,{parallel}));
      const frames = [];
      for await (const event of stream) frames.push(encodeStarMadeInspectionFrame(event));
      return {ms:performance.now()-start,frames};
    }
    const original = await run(true), cold = await run(false);
    // Compare by full metadata and payload independent of metadata-first scheduling.
    const canonical = frames => frames.map(b=>Buffer.from(b.buffer,b.byteOffset,b.byteLength)).sort(Buffer.compare);
    const reference = canonical(original.frames);
    function verify(frames) {
      const sorted = canonical(frames);
      assert.equal(sorted.length,reference.length);
      sorted.forEach((frame,i)=>assert(frame.equals(reference[i]),name+' frame '+i));
    }
    verify(cold.frames);
    const before=[],after=[];
    for (let i=0;i<21;i++) {
      for (const legacy of [i%2===0,i%2!==0]) {
        const sample=await run(legacy);
        (legacy?before:after).push(sample.ms);
        verify(sample.frames);
      }
    }
    const initial = await host.refresh(source,null,null);
    const base=applyInspectionUpdate(null,initial.update);
    const next=await host.refresh(source,initial.revision,initial.revision.id);
    assert.equal(next.update.kind,'delta');
    for (const key of ['removedEntities','removedSegments','replacements','patches','entities']) assert.equal(next.update[key].length,0);
    const current=applyInspectionUpdate(base,next.update);
    for(const [key,grid] of current.segments) assert.equal(grid,base.segments.get(key));
    const view=new GeometryView();
    view.focus({x:40,y:20,z:40});
    const prioritized=await host.refresh(source,initial.revision,initial.revision.id,{view,parallel});
    assert.equal(prioritized.update.kind,'delta');
    assert.equal(prioritized.update.patches.length+prioritized.update.replacements.length+prioritized.update.removedSegments.length,0);
    const segments=current.segments.size;
    assert.equal(segments,name==='isanth'?4:20);
    const summary={segments,firstBefore:original.ms,firstAfter:cold.ms,medianBefore:median(before),medianAfter:median(after),
      reduction:100*(1-median(after)/median(before)),hits:host.cache.hits,misses:host.cache.misses};
    console.log(name,summary);
    results[name]={summary,before,after};
  } finally { await host.close(); await rm(cache,{recursive:true,force:true}); }
}
await writeFile(join(dir,'geometry.json'),JSON.stringify(results,null,2)+'\n');
