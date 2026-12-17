/// <reference types="@webgpu/types" />
/** Integer visibility only. Radiance is reduced on the host in SDK ray order. */
export interface RayGrid {
  size: readonly [number,number,number];
  voxels: Uint32Array;
  shapes: Uint32Array;
  offsets: Int32Array;
  origins: Uint32Array;
}
export type LightBackend = 'auto'|'cpu'|'webgpu';
export const rayBatch = 8192;
export const rayShader = `
@group(0) @binding(0) var<storage,read> grid: array<u32>;
@group(0) @binding(1) var<storage,read> shapes: array<u32>;
@group(0) @binding(2) var<storage,read> steps: array<vec4<i32>>;
@group(0) @binding(3) var<storage,read> cells: array<u32>;
@group(0) @binding(4) var<storage,read_write> result: array<u32>;
@group(0) @binding(5) var<uniform> dims: vec4<u32>;
@compute @workgroup_size(128)
fn trace(@builtin(global_invocation_id) id: vec3<u32>){
  let cell = cells[id.x >> 7u];
  let ray = id.x & 127u;
  let p = vec3<i32>(i32(cell % dims.x),i32(cell / dims.x % dims.y),i32(cell / (dims.x*dims.y)));
  let through = (grid[cell] & u32(steps[2816u+ray/4u][ray%4u])) != 0u;
  var hits = 0u;
  for(var d=0u;d<22u;d++){
    let delta=steps[ray*22u+d];
    if(any(vec3<u32>(p+delta.xyz)>=dims.xyz)){break;}
    let v=grid[cell+bitcast<u32>(delta.w)];
    if(v==0u){continue;}
    let bit=1u<<d;
    if((v&0x80000000u)!=0u){hits|=bit;}
    if(d==0u && through){continue;}
    if((shapes[(v&0xffffu)*128u+ray]&bit)!=0u){
      hits|=0x80000000u;
      break;
    }
  }
  result[id.x]=hits;
}`;

// The fallback traverses the same compact shape masks without a GPU adapter.
export function cpuRays({size:[sx,sy,sz],voxels,shapes,offsets,origins}:RayGrid,start:number,count:number){
  const out=new Uint32Array(count*128);
  for(let i=0;i<count;i++){
    const cell=origins[start+i], x=cell%sx,y=Math.floor(cell/sx)%sy,z=Math.floor(cell/(sx*sy));
    for(let r=0;r<128;r++){
      const pass=voxels[cell]&offsets[11264+r];
      let hits=0;
      for(let d=0,j=r*88;d<22;d++,j+=4){
        if(((x+offsets[j])>>>0)>=sx||((y+offsets[j+1])>>>0)>=sy||((z+offsets[j+2])>>>0)>=sz)break;
        const v=voxels[cell+offsets[j+3]];
        if(!v)continue;
        if(v>>>31)hits|=1<<d;
        if(d===0 && pass)continue;
        if(shapes[(v&0xffff)*128+r]&(1<<d)){hits|=0x80000000;break;}
      }
      out[i*128+r]=hits;
    }
  }
  return out;
}

export async function traceRays(grid:RayGrid,backend:LightBackend,consume:(start:number,hits:Uint32Array)=>void){
  const count=grid.origins.length;
  let consuming=false;
  let start=0,device:GPUDevice|undefined;
  if(backend!=='cpu'&&count){
    try{
      const adapter=await navigator.gpu.requestAdapter();
      if(adapter&&(backend==='webgpu'||!adapter.info.isFallbackAdapter)){
        device=await adapter.requestDevice();
        const d=device;
        d.pushErrorScope('validation');
        d.pushErrorScope('out-of-memory');
        function buffer(size:number,usage:number){
          return d.createBuffer({size,usage});
        }
        const upload=(array:Uint32Array|Int32Array,usage:number=GPUBufferUsage.STORAGE)=>{
          const b=buffer(array.byteLength,usage|GPUBufferUsage.COPY_DST);
          d.queue.writeBuffer(b,0,array as Uint32Array<ArrayBuffer>);
          return b;
        };
        const module=d.createShaderModule({code:rayShader});
        const pipeline=await d.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'trace'}});
        const bytes=Math.min(count,rayBatch)*512;
        const result=buffer(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
        const staging=buffer(bytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        const origins=buffer(bytes/128,GPUBufferUsage.COPY_DST|GPUBufferUsage.STORAGE);
        const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
          upload(grid.voxels),upload(grid.shapes),upload(grid.offsets),origins,result,
          upload(new Uint32Array([...grid.size,0]),GPUBufferUsage.UNIFORM)
        ].map((buffer,binding)=>({binding,resource:{buffer}}))});
        for(const _ of [0,1])if(await d.popErrorScope())throw Error('GPU buffer allocation failed');
        for(;start<count;start+=rayBatch){
          const n=Math.min(count-start,rayBatch);
          d.pushErrorScope('validation');
          d.queue.writeBuffer(origins,0,grid.origins.subarray(start,start+n) as Uint32Array<ArrayBuffer>);
          const encoder=d.createCommandEncoder();
          const pass=encoder.beginComputePass();
          pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(n);pass.end();
          encoder.copyBufferToBuffer(result,0,staging,0,n*512);
          d.queue.submit([encoder.finish()]);
          await staging.mapAsync(GPUMapMode.READ,0,n*512);
          if(await d.popErrorScope())throw Error('GPU dispatch failed');
          const hits=new Uint32Array(staging.getMappedRange(0,n*512).slice(0));
          staging.unmap();
          consuming=true;
          consume(start,hits);
          consuming=false;
        }
        return 'webgpu' as const;
      }
    }catch(error){
      if(consuming)throw error;
      // Resume at the first unread batch after adapter loss.
    }
    finally{device?.destroy();}
  }
  for(;start<count;start+=rayBatch)consume(start,cpuRays(grid,start,Math.min(rayBatch,count-start)));
  return 'cpu' as const;
}
