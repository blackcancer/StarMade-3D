import {readFile,writeFile} from 'node:fs/promises';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';

const dir=process.env.VIEWER_OUTPUT ?? 'validation/v1.4.0';
const paired=process.env.PAIRED==='1';
const read=async file=>JSON.parse(await readFile(dir+'/'+file+'.json','utf8'));
const before=await read('before'), after=await read('after');
const result={};
for(const name of ['isanth','outpost']){
  const baseline=before.filter(item=>item.name===name);
  const measured=after.filter(item=>item.name===name);
  const hashes={};
  for(const view of ['overview','close']){
    const reference=await readFile(dir+'/before-0-'+name+'-'+view+'.png');
    hashes[view]=createHash('sha256').update(reference).digest('hex');
    for(const [mode,rows] of [['before',baseline],['after',measured]]) {
      for(const row of rows) {
        const file=mode+'-'+row.i+'-'+name+'-'+view+'.png';
        assert((await readFile(dir+'/'+file)).equals(reference),file);
        for(const count of ['blocks','lods','vertices']) assert.equal(row[count],baseline[0][count]);
      }
    }
  }
  const metrics={};
  for(const metric of paired ? ['bakeMs','readyMs','networkMs','wireBytes'] : ['bakeMs','readyMs']){
    function median(items) {
      assert.equal(items.length,3);
      return items.map(x=>x[metric]).sort((a,b)=>a-b)[1];
    }
    if (paired) {
      metrics[metric]={};
      for (const status of ['miss','hit']) {
        const original=median(baseline.filter(x=>x.cacheStatus===status));
        const updated=median(measured.filter(x=>x.cacheStatus===status));
        metrics[metric][status]={original,updated,reduction:100*(1-updated/original)};
      }
      continue;
    }
    const original=median(baseline), cold=median(measured.filter(x=>x.cacheStatus==='miss'));
    const warm=median(measured.filter(x=>x.cacheStatus==='hit'));
    metrics[metric]={original,cold,warm,coldReduction:100*(1-cold/original),warmReduction:100*(1-warm/original)};
  }
  result[name]={hashes,metrics};
}
await writeFile(dir+'/summary.json',JSON.stringify(result,null,2)+'\n');
console.log(result.isanth.metrics,result.outpost.metrics);
