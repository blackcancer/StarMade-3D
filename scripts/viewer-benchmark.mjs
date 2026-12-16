import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {strict as assert} from 'node:assert';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const cold = process.env.COLD_ONLY === '1';
const mode=process.argv[2] ?? 'interactions';
assert(['before','after','interactions'].includes(mode));
const dir=process.env.VIEWER_OUTPUT ?? 'validation/v1.4.0';
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const results=[];
try {
 for(const name of (process.env.SCENES ?? 'isanth,outpost').split(',')){
  const context=await browser.newContext({viewport:{width:900,height:850}});
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
  page.on('pageerror',err=>console.error(err.message));
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,350))});
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('worker',worker=>console.log('worker',worker.url()));
  const url=(process.env.VIEWER_URL ?? 'http://127.0.0.1:8014/isanth.html')+'?animate=0&blueprint='+name+(process.env.INSTANCE_SHADOWS==='0'?'&instanceShadows=0':'');
  for(let i=0;i<Number(process.env.RUNS??({before:3,after:6,interactions:1})[mode]);i++){
   if(cold || ((mode==='after'||process.env.PAIRED==='1') && i%2===0)) await cdp.send('Storage.clearDataForOrigin',{origin:new URL(url).origin,storageTypes:'indexeddb'});
   await page.goto(url,{waitUntil:'commit'});
   await page.waitForFunction(()=>window.starMadeShip && window.__STARMADE_3D_READY__,null,{timeout:240000});
   const data=await page.evaluate(()=>{
    const {bakeMs,renderer,cacheStatus}=starMadeShip, ready=__STARMADE_3D_READY__;
    renderer.getContext().finish();
    const entry=performance.getEntriesByType('resource').find(e=>e.name.includes('.stream'));
    return {marks:performance.getEntriesByType('mark').map(m=>[m.name,m.startTime]),stream:window.__STARMADE_STREAMING__,networkMs:entry.duration,wireBytes:entry.encodedBodySize,bakeMs,readyMs:performance.getEntriesByName('native-ready')[0].startTime,cacheStatus,blocks:ready.totalBlocks,lods:ready.lodBlocks,vertices:ready.renderedVertices};
   });
   assert.equal(data.blocks,name==='isanth'?3200:29992);
   for(const view of ['overview','close']){
    if(view==='close')await page.evaluate(async()=>{
     const {camera,controls}=starMadeShip;
     if(__STARMADE_3D_READY__.totalBlocks===3200){camera.position.set(11,4,-.5);controls.target.set(7,1,-2.5)}
     else camera.position.multiplyScalar(.56);
     controls.enableDamping=false;controls.minDistance=.1;controls.update();starMadeViewer.invalidate();
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    const pixels=await page.locator('canvas').first().screenshot({timeout:60000});
    const key=name+'-'+view;
    await writeFile(dir+'/'+mode+'-'+i+'-'+key+'.png',pixels);
    data[view]=mode==='interactions'||mode==='before'&&i===0||pixels.equals(await readFile(dir+'/before-0-'+key+'.png'));
   }
   if(process.env.MEASURE_SHADOWS==='1') {
     data.shadow = await page.evaluate(() => {
       const {renderer,shadowPipeline} = starMadeShip;
       const original = renderer.render;
       let instances = 0, batches = 0;
       renderer.render = function(scene,camera) {
         scene.traverseVisible(obj => {
           if(obj.isInstancedMesh) { instances += obj.count; batches++; }
         });
         return original.call(this,scene,camera);
       };
       try {
         shadowPipeline.render(renderer);
         return { calls:renderer.info.render.calls, instances, batches, casters:shadowPipeline.casterMeshCount };
       } finally { renderer.render = original; }
     });
   }
   assert.deepEqual(errors,[]);
   if(cold||mode==='after'||process.env.PAIRED==='1') assert.equal(data.cacheStatus,!cold && i%2 ? 'hit':'miss');
   if (mode==='interactions') {
     const canvas=page.locator('canvas').first();
     const snap=async label=>{
       await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
       return canvas.screenshot({path:dir+'/'+name+'-'+label+'.png'});
     };
     const original=await snap('normal');
     for(const [key,label] of [['x','xray'],['c','cut'],['e','exploded']]){
       await page.keyboard.press(key);
       const changed=await snap(label);
       assert(!changed.equals(original),label+' unchanged');
       if(key==='c') {
         await page.keyboard.press('ArrowDown');
         assert(!changed.equals(await snap('layer')),'unchanged layer');
       }
       await page.keyboard.press('Escape');
       assert((await snap(label+'-off')).equals(original),label+' not restored');
     }
     await canvas.dblclick({position:{x:450,y:425}});
     await page.waitForTimeout(1000);
     assert(!(await snap('focus')).equals(original),'focus unchanged');
     await page.keyboard.press('Backspace');
     assert((await snap('back')).equals(original),'camera not restored');
     assert.deepEqual(errors,[]);
   }
   results.push({name,i,...data});console.log(results.at(-1));
   await writeFile(dir+'/'+mode+'.json',JSON.stringify(results,null,2));
   await page.goto('about:blank');
  }
  await context.close();
 }
} finally {await browser.close()}
assert(results.every(r=>r.overview&&r.close),'Compare differing captures with ImageMagick AE');
