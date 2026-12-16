import {afterEach,expect,it,vi} from 'vitest';
import {createStarMadeSurfaceLightSampler,computeStarMadeBlockLightVolume,traceNativeVolume,type StarMadeBlockLightVolumeOptions} from '../src/starmade/blockLighting.js';
import {traceRays,rayBatch,type RayGrid} from '../src/starmade/lightRays.js';

afterEach(()=>vi.unstubAllGlobals());

it('preserves the full ordered light volume with directional filters, triangles and passable emitters',async()=>{
  const occlusionTriangles=[[[0,0,0],[0,1,0],[0,0,1]]] as const;
  const input:StarMadeBlockLightVolumeOptions={
    size:[9,7,8],rayCount:128,
    sources:[{grid:[2,2],color:[1,.5,.1,1],rayPassable:true},{grid:[4,3],color:[.2,.3,.4,1]}],
    solids:[{position:[3,2,2],occlusionTriangles},{position:[2,2,3],occlusionTriangles},
      {position:[3,2,4],innerLightSides:[1,3]}, {position:[1,1,1],rayPassable:true}]};
  for(const options of [input,{...input,blockers:[]},{...input,rayCount:16},{...input,rayLength:4},
    {...input,size:[1024,1024,1024] as const},{...input,solids:[{position:[-1,2,1] as const}]},
    {...input,solids:[{position:[.5,2,1] as const}]}]){
    const result=await traceNativeVolume(options,'cpu');
    expect(result.volume).toEqual(computeStarMadeBlockLightVolume(options));
    const sampler=createStarMadeSurfaceLightSampler(result.volume,{bounceAlbedo:.65});
    expect(sampler([1,1,1],[1,0,0],[1,1,1]).every(Number.isFinite)).toBe(true);
  }
});

const grid:RayGrid={size:[1,1,1],voxels:new Uint32Array(1),shapes:new Uint32Array(128),
  offsets:new Int32Array(128*88),origins:new Uint32Array(1)};
function mockDevice(fail=0,software=false){
  let scopes=0;
  const destroy=vi.fn();
  const pass={setPipeline:vi.fn(),setBindGroup:vi.fn(),dispatchWorkgroups:vi.fn(),end:vi.fn()};
  const device={destroy,pushErrorScope:vi.fn(),popErrorScope:()=>++scopes===fail,
    createBuffer:()=>({mapAsync:vi.fn(),getMappedRange:(_:number,n:number)=>new ArrayBuffer(n),unmap:vi.fn()}),
    createCommandEncoder:()=>({beginComputePass:()=>pass,copyBufferToBuffer:vi.fn(),finish:vi.fn()}),
    createBindGroup:vi.fn(),createShaderModule:vi.fn(),createComputePipelineAsync:()=>({getBindGroupLayout:vi.fn()}),
    queue:{writeBuffer:vi.fn(),submit:vi.fn()}};
  vi.stubGlobal('GPUBufferUsage',{STORAGE:1,COPY_SRC:2,COPY_DST:4,UNIFORM:8,MAP_READ:16});
  vi.stubGlobal('GPUMapMode',{READ:1});
  vi.stubGlobal('navigator',{gpu:{requestAdapter:()=>({info:{isFallbackAdapter:software},requestDevice:()=>device})}});
  return destroy;
}
it('resumes only unread batches on GPU failure, releases devices and propagates consumer failures',async()=>{
  for(const fail of [0,1,2,3,4]){
    const destroy=mockDevice(fail);
    const starts:number[]=[];
    const actual=await traceRays({...grid,origins:new Uint32Array(fail===4?rayBatch+1:1)},'auto',(start,hits)=>{
      starts.push(start);
      expect(hits.some(Boolean)).toBe(false);
    });
    expect(actual).toBe(fail?'cpu':'webgpu');
    expect(starts).toEqual(fail===4?[0,rayBatch]:[0]);
    expect(destroy).toHaveBeenCalledOnce();
  }
  mockDevice(0,true);
  expect(await traceRays(grid,'auto',vi.fn())).toBe('cpu');
  await expect(traceRays(grid,'webgpu',()=>{throw Error('consumer')})).rejects.toThrow('consumer');
  vi.stubGlobal('navigator',{gpu:{requestAdapter:()=>null}});
  expect(await traceRays(grid,'auto',vi.fn())).toBe('cpu');
  expect(await traceRays({...grid,origins:new Uint32Array()},'auto',vi.fn())).toBe('cpu');
});
