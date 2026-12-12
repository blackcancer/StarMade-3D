import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
const out=process.env.STARMADE_ISANTH_OUTPUT ?? 'validation/v1/isanth';await mkdir(out,{recursive:true});
const dir=await mkdtemp('/tmp/starmade-isanth-close-');
const browser=spawn(process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',['--headless=new','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));let socket;const errors=[];
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(dir+'/DevToolsActivePort','utf8')).split('\n')[0];break}catch{await delay(100)}}
 await writeFile(out+'/endpoint.txt','http://127.0.0.1:'+port);
 const page=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>socket.onopen=r);let id=0;const pending=new Map();
 const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>reject(Error(method+' timeout')),120000);pending.set(n,{resolve,reject,timer});socket.send(JSON.stringify({id:n,method,params}))});
 socket.onmessage=async e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}
 if(m.method==='Runtime.exceptionThrown')errors.push(m.params);
 if(m.method==='Runtime.consoleAPICalled' && m.params.type==='error')errors.push(m.params);
 if(m.method==='Fetch.requestPaused'){try{
   const req=m.params;
   if (!req.responseStatusCode) {
     const url = new URL(req.request.url);
     url.searchParams.set('pngCompression', 'default');
     await send('Fetch.continueRequest', {requestId:req.requestId,url:url.href});
     return;
   }
   const body=await send('Fetch.getResponseBody',{requestId:req.requestId});const source=(body.base64Encoded?Buffer.from(body.body,'base64').toString():body.body).replace('new WebGLRenderer({','new WebGLRenderer({ preserveDrawingBuffer: true,')+'\nwindow.__CLOSE_AUDIT__={renderer,scene,camera,controls,viewer,phases,segmentRoot:ship.root,...ship};\n';await send('Fetch.fulfillRequest',{requestId:req.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/javascript'}],body:Buffer.from(source).toString('base64')});
 }catch(e){errors.push(String(e))}}
 };
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 const patterns = [{urlPattern:'*isanth.ts*',requestStage:'Response'}];
 if (process.env.STARMADE_ISANTH_LEGACY_PNG === '1') {
   patterns.push({urlPattern:'*/textures/block/*_NRM.png',requestStage:'Request'});
 }
 const mbps = Number(process.env.STARMADE_ISANTH_DOWNLOAD_MBPS ?? 0);
 const latency = Number(process.env.STARMADE_ISANTH_LATENCY_MS ?? 40);
 if (!Number.isFinite(mbps) || mbps < 0 || !Number.isFinite(latency) || latency < 0) throw Error('Invalid network profile');
 const network = mbps ? { offline: false, latency, downloadThroughput: mbps * 125000,
   uploadThroughput: 5 * 125000, connectionType: 'wifi' } : undefined;
 if (network) {
   await send('Network.enable');
   await send('Network.setCacheDisabled', { cacheDisabled: true });
   await send('Network.emulateNetworkConditions', network);
 }
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1400,height:950,deviceScaleFactor:1,mobile:false});await send('Fetch.enable',{patterns});await send('Page.navigate',{url:process.env.STARMADE_ISANTH_URL ?? 'http://127.0.0.1:8001/isanth.html'});
 let ready=false;for(let i=0;i<160;i++){ready=await ev('!!window.__CLOSE_AUDIT__&&!!window.__STARMADE_3D_READY__');if(ready)break;await delay(500)}if(!ready)throw Error('scene not ready: '+JSON.stringify(errors));
 const firstReadyMs = await ev('performance.now()');
 const viewerChecks = await ev(`(async () => {
   const {viewer,phases,renderer,scene,segmentRoot,controls,camera,isanthBlockLight,surfaceLight} = __CLOSE_AUDIT__;
   const next = () => new Promise(resolve => requestAnimationFrame(resolve));
   controls.enableDamping = false;
   if (!location.search.includes('animate=0')) window.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));
   viewer.setAnimated(false);
   await next();
   await next();
   const start = renderer.info.render.frame;
   await next();
   await next();
   const idle = renderer.info.render.frame - start;
   const state = {selection: ['root'], cut: [1,2,3]};
   const beforeBookmark = camera.position.clone();
   window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyB'}));
   camera.position.z += 10;
   window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyR'}));
   const bookmark = camera.position.equals(beforeBookmark);
   if (!bookmark) throw Error('Bookmark did not restore camera');
   const saved = viewer.saveView('Isanth', state);
   const initial = camera.position.clone();
   camera.position.x += 3;
   const restored = viewer.restoreView(saved, 'Isanth');
   viewer.invalidate();
   viewer.invalidate();
   await next();
   const redraws = renderer.info.render.frame - start;
   let direct = 0, blocked = 0, reflected = 0;
   for (const {gridPosition: cell} of isanthBlockLight.occupied) {
     for (const n of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
       const point = cell.map((x,i) => x + n[i]*.5);
       const result = viewer.inspectLighting(point,n,cell);
       if (result.total.some((x,i) => x !== surfaceLight(point,n,cell)[i])) throw Error('Light mismatch');
       if (result.direct[2] > 0) direct++;
       if (result.indirect[2] > 0) reflected++;
       if (result.rays.some(ray => ray.blocker)) blocked++;
     }
     if (direct && blocked && reflected) break;
   }
   if (!scene.children.includes(segmentRoot) || idle || redraws !== 1 || camera.position.distanceTo(initial)>1e-6 ||
       JSON.stringify(restored)!==JSON.stringify(state) || !direct || !blocked || !reflected ||
       !['Default-4K','display','lighting','segments'].every(key => phases.has(key))) {
     throw Error(JSON.stringify({idle,redraws,direct,blocked,reflected,restored,phases:[...phases]}));
   }
   const canvas = renderer.domElement;
   canvas.dispatchEvent(new MouseEvent('click',{shiftKey:true,clientX:innerWidth/2,clientY:innerHeight/2}));
   const panel = document.querySelector('output');
   if (!panel || panel.hidden || !panel.textContent.includes('Direct RGB')) throw Error('Surface inspection failed');
   const surface = panel.textContent;
   window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'}));
   if (!panel.hidden) throw Error('Diagnostic not dismissed');
   return {bookmark,idle,redraws,direct,blocked,reflected,surface,phases:[...phases]};
 })()`);
 await ev('window.requestAnimationFrame=()=>0;__CLOSE_AUDIT__.renderer.setAnimationLoop(null)');await delay(600);
 const views=[['overview',[32,10,35],[0,0,0]],['front',[17,2,20],[11,-1,14]],['slabs',[11,4,-.5],[7,1,-2.5]],['inner',[8,2,-.5],[7,1,-2.5]]];
 for(const [name,pos,target] of views){await ev(`(()=>{const {renderer,scene,camera,controls,shadowPipeline}=__CLOSE_AUDIT__;controls.enableDamping=false;controls.minDistance=.1;camera.position.set(...${JSON.stringify(pos)});controls.target.set(...${JSON.stringify(target)});controls.update();camera.updateMatrixWorld(true);shadowPipeline.render(renderer,1000001);renderer.render(scene,camera);})()`);await delay(500);const r=await send('Page.captureScreenshot',{format:'png'});await writeFile(out+'/'+name+'.png',Buffer.from(r.data,'base64'));}
 const steadyShadow=process.env.STARMADE_SHADOW_BENCHMARK === '1' ? await ev(`(() => {
   const {renderer,shadowPipeline,scene,camera}=__CLOSE_AUDIT__;
   const gl=renderer.getContext();
   const original=renderer.render;
   let draws=0;
   renderer.render=function(...args){draws++;return original.apply(this,args);};
   const samples={forced:[],reused:[]};
   const fullFrameMs={forced:[],reused:[]};
   const counts={forced:0,reused:0};
   try {
     for(let i=0;i<5;i++) {
       shadowPipeline.render(renderer,1000000);
       gl.finish();draws=0;
       let start=performance.now();
       for(let j=0;j<100;j++)shadowPipeline.render(renderer,1000000);
       gl.finish();samples.reused.push(performance.now()-start);counts.reused+=draws;
       draws=0;start=performance.now();
       for(let j=0;j<3;j++)shadowPipeline.render(renderer);
       gl.finish();samples.forced.push(performance.now()-start);counts.forced+=draws;
     }
     for(let i=0;i<5;i++) {
       shadowPipeline.render(renderer,1000000);
       gl.finish();
       for(const mode of i%2===0 ? ['reused','forced'] : ['forced','reused']) {
         if(mode==='reused') {shadowPipeline.render(renderer,1000000);gl.finish();}
         const start=performance.now();
         for(let j=0;j<3;j++) {
           shadowPipeline.render(renderer,mode==='reused'?1000000:undefined);
           renderer.render(scene,camera);
           gl.finish();
         }
         fullFrameMs[mode].push((performance.now()-start)/3);
       }
     }
   } finally {renderer.render=original;}
   return {samples,counts,reusedPerSample:100,forcedPerSample:3,fullFrameMs};
 })()`) : undefined;
 if (steadyShadow && (steadyShadow.counts.reused !== 0 || steadyShadow.counts.forced !== 15)) throw Error('Incorrect steady shadow draw count');
 await writeFile(out+'/lights.json',JSON.stringify(await ev(`__CLOSE_AUDIT__.isanthBlockLight.occupied.filter(o=>o.blockDefinition.lightSource||o.blockDefinition.slab>0).map(o=>({name:o.blockDefinition.name,slab:o.blockDefinition.slab,position:o.worldPosition,orientation:o.block.orientation,active:o.block.active}))`),null,2));
 const streaming=await ev('window.__STARMADE_STREAMING__');
 const transport=await ev(`(() => {
   const entry=performance.getEntriesByName(location.origin+'/starmade-assets/blueprints/isanth.stream').at(-1);
   return entry?.toJSON();
 })()`);
 const shaderPreparation=await ev('window.__STARMADE_SHADER_PREPARATION__');
 const atlasPixels = process.env.STARMADE_ISANTH_ATLAS_PIXELS === '1' ? await ev(`(async () => {
   const { renderer, texturePack } = __CLOSE_AUDIT__;
   const gl = renderer.getContext();
   const framebuffer = gl.createFramebuffer();
   const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
   const entries = [...texturePack.layers].map(([layer, texture]) => ['color:'+layer, texture]);
   entries.push(...[...texturePack.normalLayers].map(([layer, texture]) => ['normal:'+layer, texture]), ['overlay', texturePack.overlay]);
   const result = {};
   try {
     gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
     const rgba = new Uint8Array(4096 * 4096 * 4);
     for (const [name, texture] of entries) {
       if (texture.image.width !== 4096 || texture.image.height !== 4096) throw Error('Atlas resolution changed: '+name);
       const gpu = renderer.properties.get(texture).__webglTexture;
       if (!gpu) throw Error('Atlas not uploaded: '+name);
       gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gpu, 0);
       if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Atlas readback incomplete');
       gl.readPixels(0, 0, 4096, 4096, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
       if (gl.getError() !== gl.NO_ERROR) throw Error('Atlas readback error: '+name);
       const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', rgba));
       result[name] = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
     }
   } finally {
     gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
     gl.deleteFramebuffer(framebuffer);
   }
   return result;
 })()`) : undefined;
 const coldStart = await ev(`(() => {
   const atlases = performance.getEntriesByType('resource').filter(entry =>
     /\\/starmade-assets\\/(textures\\/block|custom-block-textures)\\//.test(entry.name));
   return { lodMs: window.__STARMADE_LOD_READY__?.firstVisibleMs,
     atlasBytes: atlases.reduce((sum, entry) => sum + entry.encodedBodySize, 0),
     atlases: atlases.map(entry => ({ name: new URL(entry.name).pathname,
       startMs: entry.startTime, finishMs: entry.responseEnd, bytes: entry.encodedBodySize })) };
 })()`);
 if(!shaderPreparation || (shaderPreparation.enabled && shaderPreparation.phases.map(p=>p.name).join(',')!=='preview,final')) throw Error('Shader preparation incomplete');
 if(shaderPreparation.textureWarmupEnabled && (shaderPreparation.textureInitCallsMs.length!==11 || shaderPreparation.textureInitCallsMs.some(t=>!Number.isFinite(t)||t<0))) throw Error('Texture preparation incomplete');
 if(!streaming || streaming.status!=='complete' || streaming.segments!==4 || streaming.transferredBytes>=600*1024 || !(streaming.firstVisibleMs<streaming.totalMs)) throw Error('Streaming regression: '+JSON.stringify(streaming));
 const disposal = await ev(`(() => {
   const {viewer,scene,segmentRoot,texturePack,shadowPipeline} = __CLOSE_AUDIT__;
   let released = 0;
   const watch = resource => resource.addEventListener('dispose', () => released++);
   watch(texturePack.layers.values().next().value);
   watch(shadowPipeline.renderTarget);
   viewer.dispose();
   viewer.dispose();
   return {released, cleaned: !document.querySelector('output') && !window.starMadeShip && !window.starMadeViewer, detached: !scene.children.includes(segmentRoot)};
 })()`);
 if (disposal.released!==2 || !disposal.cleaned || !disposal.detached) throw Error('Scene disposal failed');
 await writeFile(out+'/result.json',JSON.stringify({ok:errors.length===0,errors,viewerChecks,disposal,streaming,transport,shaderPreparation,steadyShadow,network,atlasPixels,coldStart:{firstReadyMs,...coldStart},readyState:await ev('window.__STARMADE_3D_READY__')},null,2));
 if (errors.length) throw Error('Isanth runtime exceptions');
 // The owned process is stopped in finally: Chrome may close CDP before acknowledging Browser.close.
}catch(e){await writeFile(out+'/error.txt',String(e.stack??e));throw e}finally{socket?.close();const stopped=new Promise(resolve=>browser.once('exit',resolve));browser.kill();await Promise.race([stopped,delay(2000)]);await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{})}
