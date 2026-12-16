import { buildNativeBlueprint, blockDefinitionFromConfig, segmentBlockIndex, collectStarMadeLodBlockInstances, createStarMadeCubeAtlasLayout, type SegmentBlockDataLike } from "../src";
import { ShaderMaterial } from "three";
import { describe, it, expect, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, OrthographicCamera, PerspectiveCamera, Scene, Vector3 } from 'three';
import { StarMadeViewer, InspectionResourceManager, type ViewerLoad } from '../src';

function fixture(camera = new PerspectiveCamera() as PerspectiveCamera | OrthographicCamera) {
  const scene = new Scene(), target = new Vector3();
  const render = vi.fn(), onProgress = vi.fn();
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const clock = {
    requestAnimationFrame(fn: FrameRequestCallback) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key: number) { frames.delete(key); }
  };
  const viewer = new StarMadeViewer({ scene, target, camera, renderer: {render} as unknown as import("three").WebGLRenderer, clock, onProgress });
  function tick(time = 0) {
    for (const [key, fn] of [...frames]) {
      frames.delete(key);
      fn(time);
    }
  }
  return { viewer, frames, scene, camera, target, render, tick, onProgress, clock };
}

describe('StarMadeViewer', () => {
  it('coalesces requests, updates animations and detaches the scene on disposal', async () => {
    const {viewer, frames, render, tick, scene} = fixture();
    const update = vi.fn(), afterRender = vi.fn();
    const inspectLighting = vi.fn();
    expect(viewer.inspectLighting([0,0,0],[1,0,0],[0,0,0])).toBeUndefined();
    const ship = await viewer.loadBlueprint(async () => ({root:new Mesh(new BoxGeometry()), update, afterRender, inspectLighting}));
    viewer.focus(ship);
    viewer.inspectLighting([1,2,3],[1,0,0],[1,2,3]);
    expect(inspectLighting).toHaveBeenCalledWith([1,2,3],[1,0,0],[1,2,3]);
    tick();
    tick(16);
    expect(render).toHaveBeenCalledTimes(1);
    expect(afterRender).toHaveBeenCalledOnce();
    viewer.setAnimated(true);
    tick(500);
    tick(550);
    expect(update).toHaveBeenLastCalledWith(.05);
    viewer.setAnimated(false);
    tick(600);
    expect(frames.size).toBe(0);
    viewer.invalidate();
    viewer.dispose();
    viewer.dispose();
    viewer.invalidate();
    expect(frames.size).toBe(0);
    expect(scene.children).toEqual([]);
    await expect(viewer.loadPreview({entities:[],regions:[]})).rejects.toThrow('disposed');
  });

  it('shares an asset through replacement and rolls back failed or cancelled builds', async () => {
    const { viewer, scene, tick, onProgress } = fixture();
    const destroy = vi.fn();
    const manager = new InspectionResourceManager(vi.fn(async () => 42), destroy);
    const build = async (load: ViewerLoad) => {
      const value = await load.acquire(manager, 'atlas');
      return {root: new Group(), value};
    };
    const first = await viewer.loadBlueprint(build);
    expect(first.value).toBe(42);
    expect(onProgress).toHaveBeenCalledWith('atlas', {loaded:0,total:null});
    await expect(viewer.loadBlueprint(async load => {
      await build(load);
      throw Error('failed');
    })).rejects.toThrow('failed');
    expect(scene.children).toEqual([first.root]);
    const cleanup = vi.fn();
    const late = viewer.loadBlueprint(async load => {
      await Promise.resolve();
      load.defer(cleanup);
      load.progress('stale',{loaded:1,total:1});
      return {root:new Group()};
    });
    const next = viewer.loadBlueprint(build);
    await expect(late).rejects.toMatchObject({name:'AbortError'});
    expect(cleanup).toHaveBeenCalledOnce();
    expect(onProgress.mock.calls.flat()).not.toContain('stale');
    const second = await next;
    expect(scene.children).toEqual([second.root]);
    expect(destroy).not.toHaveBeenCalled();
    tick();
    await viewer.loadPreview({entities:[],regions:[]});
    tick();
    expect(destroy).toHaveBeenCalledExactlyOnceWith(42);
    viewer.dispose();
  });

  it('uses the browser clock, supports attached roots and cancellation', async () => {
    const {clock, scene, camera, target, tick} = fixture();
    vi.stubGlobal('window', clock);
    try {
      const viewer = new StarMadeViewer({scene, camera, target, renderer:{render:vi.fn()} as unknown as import("three").WebGLRenderer});
      tick();
      viewer.invalidate();
      tick();
      const root = new Group();
      scene.add(root);
      await viewer.loadBlueprint(async load => {
        load.progress('test',{loaded:0,total:1});
        return {root};
      });
      const pending = viewer.loadPreview({entities:[],regions:[]});
      viewer.cancel();
      await expect(pending).rejects.toMatchObject({name:'AbortError'});
      expect(scene.children).toEqual([root]);
      viewer.dispose();
    } finally { vi.unstubAllGlobals(); }
  });

  for (const initial of [new PerspectiveCamera(),new OrthographicCamera()]) {
    it('round-trips '+initial.type+' and validates before mutation', () => {
      const {viewer,camera,target} = fixture(initial);
      camera.position.set(1,2,3);
      target.set(4,5,6);
      camera.lookAt(target);
      const state = {selection:['ship'],cut:1};
      const saved = viewer.saveView('ship:1',state);
      camera.position.setScalar(0);
      target.setScalar(0);
      const invalid = {version:2,documentId:'foreign',type:'invalid',position:null,rotation:[],up:[],target:[],clip:[],lens:[]};
      for (const [key,value] of Object.entries(invalid)) {
        const view = {...JSON.parse(saved),[key]:value};
        expect(()=>viewer.restoreView(JSON.stringify(view),'ship:1')).toThrow();
      }
      for (const clip of [[3,2,1],[1,2,0]]) {
        expect(()=>viewer.restoreView(JSON.stringify({...JSON.parse(saved),clip}),'ship:1')).toThrow();
      }
      for (const patch of [{up:[0,0,0]}, {rotation:[0,0,0,0]}, {lens:'fov' in camera ? [180] : [1,1,1,1]}]) {
        expect(()=>viewer.restoreView(JSON.stringify({...JSON.parse(saved),...patch}),'ship:1')).toThrow();
      }
      expect(camera.position.length()).toBe(0);
      expect(viewer.restoreView(saved,'ship:1')).toEqual(state);
      expect(viewer.saveView('ship:1',state)).toBe(saved);
      viewer.dispose();
    });
  }
});

it('builds native segments and LODs, releases owned resources and preserves supplied materials', async () => {
  const { viewer } = fixture();
  const definitions = [
    {id:1,name:'Glass',transparent:true,animated:true},
    {id:2,name:'Slab',slab:2},
    {id:3,name:'Ice Crystal',lightSource:true,lightSourceColor:[0,1,1,1]},
    {id:4,name:'Lamp',lightSource:true,lightSourceColor:[1,0,0,1]},
    {id:5,name:'Grate',lodShape:'Grate',blockStyle:6 as const,lodCollisionPhysical:true}
  ].map(data => blockDefinitionFromConfig({...data, textureIds:[33]}));
  const blockDefinitions = new Map(definitions.map(d => [d.id,d]));
  const blocks: SegmentBlockDataLike[] = [];
  for (const {id} of definitions) blocks[segmentBlockIndex(14+id,16,16)] = {type:id,hp:100,orientation:0,active:true};
  const segment = {x:0,y:0,z:0,blocks};
  const entity = {name:'ship',offset:[0,0,0] as const,segments:[segment,{x:32,y:0,z:0,blocks:[]}]};
  const entities = [entity];
  const lodBlocks = collectStarMadeLodBlockInstances({entities,blockDefinitions,registry:new Map(),modelBaseUrl:''});
  const materials = [new ShaderMaterial(),new ShaderMaterial()] as const;
  const prototypes = new Map([['Grate',new Mesh(new BoxGeometry())]]);
  const options = {entities,blockDefinitions,lodBlocks,prototypes,materials,sun:{occlusionFloor:0},layout:createStarMadeCubeAtlasLayout(256)};
  const ship = await viewer.loadBlueprint(async load => buildNativeBlueprint(load,options));
  expect(ship.lodStats.instanceCount).toBe(1);
  expect(ship.segmentMeshCount).toBe(2);
  expect(ship.lighting.occupiedBlocks).toBe(5);
  const texture = [...ship.fineLightTextures][0];
  ship.root.position.set(1,2,3);
  ship.root.updateMatrixWorld(true);
  const group = ship.entityRoots.get('ship')!;
  const lod = group.children.find(child => child.name.startsWith('lod:'))!;
  const point = new Vector3(4,2,3);
  const face = { a:0,b:1,c:2,materialIndex:0,normal:new Vector3(1,0,0) };
  const hit = {point, distance:1, object:lod.children[0],face,faceIndex:0};
  const sampled = ship.inspectHit(hit)!;
  expect(sampled.cell).toEqual(ship.lighting.occupied.find(b=>b.block.type===5)!.gridPosition);
  expect(sampled.entity).toBe('entity:ship');
  expect(sampled.triangle).toBe(0);
  expect(ship.inspectHit({...hit,object:new Group()})).toBeUndefined();
  expect(ship.inspectHit({...hit,face:null})).toBeUndefined();
  expect(ship.inspectHit({...hit,object:new Mesh()})).toBeUndefined();
  const foreign = new Mesh();
  group.add(foreign);
  expect(ship.inspectHit({...hit,object:foreign})).toBeUndefined();
  const dispose = vi.spyOn(texture,'dispose');
  const borrowed = vi.spyOn(materials[0],'dispose');
  const mesh = ship.entityRoots.get('ship')!.children[0] as Mesh<BoxGeometry,ShaderMaterial>;
  const cubeHit = ship.inspectHit({...hit,object:mesh,normal:face.normal})!;
  expect(cubeHit.normal).toEqual([1,0,0]);
  expect(ship.lighting.occupied.some(b=>b.gridPosition.join()===cubeHit.cell.join())).toBe(true);
  mesh.material.uniforms.starMadeFaceLightMap = {value:null};
  Reflect.apply(mesh.onBeforeRender,mesh,[]);
  expect(mesh.material.uniforms.starMadeFaceLightMap.value).toBe(texture);
  await expect(viewer.loadBlueprint(async load => buildNativeBlueprint(load,{...options,entities:[entity,entity]}))).rejects.toThrow('Duplicate');
  const native = await viewer.loadNative({
    ...options,
    textures:{layout:options.layout, layers:new Map()}
  });
  const depth = vi.spyOn(native.shadows, 'render').mockImplementation(() => {});
  native.update(.25);
  expect(depth).toHaveBeenCalledOnce();
  expect(native.materials[0].uniforms.uTime.value).toBe(.25);
  const staticShip = await viewer.loadNative({
    ...options, sun:{occlusionFloor:0,direction:new Vector3(1,2,3)},
    entities:[{...entity, segments:[{...segment,blocks:blocks.map(b => ({...b,type:2}))}]}],
    lodBlocks:[], textures:{layout:options.layout, layers:new Map()}
  },{cache:false});
  const staticDepth = vi.spyOn(staticShip.shadows, 'render').mockImplementation(() => {});
  staticShip.update(0);
  expect(staticDepth.mock.calls[0][1]).toBe(0);
  viewer.dispose();
  expect(dispose).toHaveBeenCalledOnce();
  expect(borrowed).not.toHaveBeenCalled();
});

import { bakeTransfers, createViewerInspection, dockingOffsets, prepareNativeBake, viewerCellBounds, computeStarMadeBlockLightVolume } from '../src';

it('animates, cancels and bounds camera history for both lenses', () => {
  for (const lens of [new PerspectiveCamera(),new OrthographicCamera(-3,3,2,-2)]) {
    const {viewer,target,tick,camera} = fixture(lens);
    camera.position.set(0,0,20);
    const bounds = viewerCellBounds(new Vector3(3,0,0));
    expect(()=>viewer.focusBounds(bounds,-1)).toThrow('duration');
    viewer.focusBounds(bounds,200);
    tick(0); tick(100);
    expect(target.x).toBe(1.5);
    tick(200);
    expect(target.x).toBe(3);
    expect(viewer.back()).toBe(true);
    expect(camera.position.z).toBe(20);
    expect(viewer.back()).toBe(false);
    for(let i=0;i<33;i++) viewer.focusBounds(bounds,0,new Vector3(1,1,1));
    tick();
    expect(target.x).toBe(3);
    viewer.dispose();
  }
});

it('preserves caps, LOD visibility and recursive absolute dock transforms',()=>{
  const roots=new Map(['ship','module','child'].map(name=>[name,new Group()]));
  const [ship,module,child]=[...roots.values()];
  module.position.x=child.position.x=3;
  const nodes=[{id:'3',name:'child',parentId:'2'},{id:'2',name:'module',parentId:'1'},{id:'1',name:'ship'}];
  expect(()=>dockingOffsets([{id:'1',name:'ship',parentId:'1'}],roots)).toThrow('hierarchy');
  expect(()=>dockingOffsets([{id:'1',name:'ship',parentId:'0'}],roots)).toThrow('hierarchy');
  expect(()=>dockingOffsets([nodes[0],nodes[0]],roots)).toThrow('identity');
  expect(()=>dockingOffsets([{id:'1',name:'missing'}],roots)).toThrow('identity');
  expect(()=>dockingOffsets([],roots)).toThrow('Ambiguous');
  const lod=new Group(),original=new Mesh();
  lod.name='lod:grate';lod.position.x=1;ship.add(original,lod);
  const defs=[{id:1,name:'Hull'},{id:2,name:'Light',lightSource:true},{id:3,name:'Logic',logicBlock:true},{id:4,name:'Switch',canActivate:true}]
    .map(d=>blockDefinitionFromConfig({...d,textureIds:[33]}));
  const blocks:SegmentBlockDataLike[]=[];
  for(let i=0;i<5;i++) blocks[segmentBlockIndex(16+i,16,16)]={type:i+1,hp:100,orientation:0,active:true};
  const options={entities:[{name:'ship',offset:[0,0,0] as const,segments:[{x:0,y:0,z:0,blocks}]}],blockDefinitions:new Map(defs.map(d=>[d.id,d])),layout:createStarMadeCubeAtlasLayout(256)};
  const view=createViewerInspection(options,roots,new Set(),nodes,vi.fn());
  expect(()=>view.apply({axis:0,limit:NaN})).toThrow('section');
  expect(()=>view.explode(Infinity)).toThrow('separation');
  view.apply({axis:0,limit:0});
  expect(lod.visible).toBe(false);
  expect((ship.children[2] as Mesh).geometry.index!.count).toBe(36);
  view.apply({axis:1,limit:0},true);
  expect(lod.visible).toBe(true);
  expect(original.visible).toBe(false);
  expect((ship.children[4] as Mesh).geometry.index!.count).toBeGreaterThan(0);
  view.apply(undefined,true);
  view.explode(4);view.explode(4);
  expect(child.position.toArray()).toEqual([7,4,0]);
  view.dispose();
  expect(ship.children).toEqual([original,lod]);
  expect(child.position.toArray()).toEqual([3,0,0]);
});

it('falls back to sparse light traversal for out-of-bounds inputs',()=>{
  for(const size of [[3,3,3],[2000001,1,1]] as const) {
    for(const x of [-1,.5]){
      const source={grid:[0,0] as const,position:[x,0,0] as const,color:[1,0,0,1] as const};
      for(const solids of [[{position:[x,0,0] as const}],[]]) {
        const volume=computeStarMadeBlockLightVolume({size,solids,sources:[source],rayCount:2});
        expect(volume.size).toEqual(size);
      }
    }
  }
});

it('persists exact buffers, invalidates changed content and handles cancellation and storage failure',async()=>{
  const def=blockDefinitionFromConfig({id:1,name:'Hull',textureIds:[33]});
  const blocks: SegmentBlockDataLike[]=[];
  blocks[segmentBlockIndex(16,16,16)]={type:1,hp:100,orientation:0,active:true};
  const entities=[{name:'ship',offset:[0,0,0] as const,segments:[{x:0,y:0,z:0,blocks}]}];
  const options={entities,layout:createStarMadeCubeAtlasLayout(256),blockDefinitions:new Map([[1,def]]),lodBlocks:[],prototypes:new Map(),sun:{occlusionFloor:0}};
  const controller=new AbortController();
  const saved=new Map<string,unknown>();
  let failure='';
  const database={close:vi.fn(),createObjectStore:vi.fn(),transaction:(_store:string,mode:string)=>{
    const tx={oncomplete:vi.fn(),onabort:vi.fn(),objectStore:()=>({
      get:(key:string)=>({result:structuredClone(saved.get(key))}),
      put:(value:unknown,key:string)=>{if(!failure)saved.set(key,structuredClone(value));return {result:key};}
    })};
    queueMicrotask(()=>failure==='write' && mode==='readwrite' ? tx.onabort():tx.oncomplete());
    return tx;
  }};
  const factory={open:()=>{
    const req={result:database,onupgradeneeded:vi.fn(),onsuccess:vi.fn(),onerror:vi.fn()};
    queueMicrotask(()=>{req.onupgradeneeded();if(failure==='open')req.onerror();else req.onsuccess()});
    return req;
  }};
  vi.stubGlobal('indexedDB',factory);
  try {
    const first=await prepareNativeBake(options,controller.signal);
    expect(first.cacheStatus).toBe('miss');
    const hit=await prepareNativeBake(options,controller.signal);
    expect(hit.cacheStatus).toBe('hit');
    expect(hit.bake).toEqual(first.bake);
    const compact=await prepareNativeBake(options,controller.signal,{renderOnly:true});
    expect(compact.bake.lighting.volume.cells).toEqual([]);
    expect(compact.bake.batches).toEqual(first.bake.batches);
    expect(hit.bake.lighting.volume.cells.length).toBeGreaterThan(0);
    expect(bakeTransfers(hit).length).toBeGreaterThan(1);
    options.sun.occlusionFloor=.2;
    expect((await prepareNativeBake(options,controller.signal)).cacheStatus).toBe('miss');
    saved.clear();failure='write';
    expect((await prepareNativeBake(options,controller.signal)).cacheStatus).toBe('unavailable');
    failure='open';
    expect((await prepareNativeBake(options,controller.signal)).cacheStatus).toBe('unavailable');
    const task={terminate:vi.fn(),onmessage:vi.fn(),postMessage:()=>queueMicrotask(()=>task.onmessage({data:first}))};
    const worker=()=>task as unknown as Worker;
    expect(await prepareNativeBake(options,controller.signal,{worker})).toBe(first);
    expect(task.terminate).toHaveBeenCalledOnce();
    expect((await prepareNativeBake(options,controller.signal,{worker:()=>{throw Error('blocked')},cache:false})).cacheStatus).toBe('disabled');
    const pending=prepareNativeBake(options,controller.signal,{worker});
    controller.abort();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
    expect(task.terminate).toHaveBeenCalledTimes(2);
  } finally {vi.unstubAllGlobals()}
});

it('reuses section buffers across empty layers and invalidates adjacent caps and changed cells', () => {
  const root = new Group();
  const segments = [0,32,96].map(x => {
    const blocks: SegmentBlockDataLike[] = [];
    blocks[0] = {type:0, orientation:0, hp:0, active:false};
    blocks[segmentBlockIndex(x === 0 ? 31 : 0,16,16)] = {type:1,hp:100,orientation:0,active:true};
    return {x,y:0,z:0,blocks};
  });
  const entity = {name:'ship',offset:[0,0,0] as const,segments};
  const hull = blockDefinitionFromConfig({id:1,name:'Hull',textureIds:[33]});
  const options = {entities:[entity],blockDefinitions:new Map([[1,hull]]),layout:createStarMadeCubeAtlasLayout(256)};
  const view = createViewerInspection(options,new Map([['ship',root]]),new Set(),[{name:'ship',id:'ship'}],vi.fn());
  view.apply({axis:0,limit:15});
  const first = root.children.slice() as Mesh[];
  expect(first[0].geometry.index!.count).toBe(36);
  const disposed = vi.fn();
  first[0].geometry.addEventListener('dispose',disposed);
  view.apply({axis:0,limit:16});
  expect(disposed).toHaveBeenCalledOnce();
  expect((root.children[0] as Mesh).geometry.index!.count).toBe(30);
  expect(root.children[4]).toBe(first[4]);
  const next = root.children.slice();
  view.apply({axis:0,limit:17});
  expect(root.children.every((m,i)=>m===next[i])).toBe(true);
  view.dispose();
  expect(root.children).toHaveLength(0);
});

it('culls off-screen native segments only during the color pass and restores visibility on failure', () => {
  const {scene,camera,clock,tick,render,target} = fixture();
  const viewer = new StarMadeViewer({scene,camera,target,clock,cullSegments:true,
    renderer:{render} as unknown as import('three').WebGLRenderer});
  const inside = new Mesh(new BoxGeometry()), outside = new Mesh(new BoxGeometry());
  for (const mesh of [inside,outside]) {
    mesh.position.z = -5;
    mesh.geometry.computeBoundingBox();
    mesh.userData.starMadeGridOrigin = [0,0,0];
    scene.add(mesh);
  }
  scene.add(new Mesh(),new Group());
  outside.position.x = 100;
  render.mockImplementation(() => {
    expect(inside.visible).toBe(true);
    expect(outside.visible).toBe(false);
    throw Error('draw failed');
  });
  viewer.invalidate();
  expect(()=>tick()).toThrow('draw failed');
  expect(outside.visible).toBe(true);
  viewer.dispose();
});
