import type {LightBackend} from '../starmade/lightRays.js';
import { bakeAccelerated, nativeBakeInput, type BakeInput, type NativeBake } from './nativeBake.js';
import type { NativeBlueprintOptions } from './buildNativeBlueprint.js';

export interface BakeJob { input: BakeInput; cache: boolean; renderOnly?:boolean; backend?:LightBackend }
export interface BakeResult { backend?:'cpu'|'webgpu'; bake: NativeBake; cacheStatus: 'hit' | 'miss' | 'disabled' | 'unavailable' }

async function fingerprint(input: BakeInput) {
  const {entities,blockDefinitions,triangles,renderedLodBlockKeys,layout,occlusionFloor} = input;
  const blocks = entities.map(({name,offset,segments}) => [name,offset,segments.map(({x,y,z,blocks}) => {
    const cells: unknown[] = [];
    blocks.forEach((block,i) => cells.push(i,block));
    return [x,y,z,cells];
  })]);
  const json = JSON.stringify([blocks,[...blockDefinitions],[...triangles],[...renderedLodBlockKeys],layout,occlusionFloor]);
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json));
  return 'native-v2:' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
}

function openCache(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve,reject) => {
    const request = factory.open('StarMade-3D-bakes',1);
    request.onupgradeneeded = () => request.result.createObjectStore('scenes');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function access(db: IDBDatabase, key: string, value?: NativeBake) {
  return new Promise<NativeBake | undefined>((resolve,reject) => {
    const tx = db.transaction('scenes',value ? 'readwrite' : 'readonly');
    const store = tx.objectStore('scenes');
    const request = value ? store.put(value,key) : store.get(key);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(request.result);
  });
}

/** Run in a module worker or directly. Storage errors never suppress a valid render. */
export async function executeBakeJob({input,cache,renderOnly,backend='auto'}: BakeJob): Promise<BakeResult> {
  // No inspection data is needed after rasterization unless an Ogre instance
  // still needs per-vertex lighting on the receiving side.
  function output(bake:NativeBake){
    if(!renderOnly || bake.renderedLodBlockKeys.size)return bake;
    const {lighting}=bake;
    return {...bake,lighting:{...lighting,occupied:[],volume:{...lighting.volume,cells:[],sources:[],solids:[]}}};
  }
  let db: IDBDatabase | undefined;
  let key = '';
  let cacheStatus: BakeResult['cacheStatus'] = 'disabled';
  try {
    if (cache) {
      try {
        key = await fingerprint(input);
        db = await openCache(indexedDB);
        const bake = await access(db,key);
        if (bake) return {bake:output(bake),cacheStatus:'hit'};
        cacheStatus = 'miss';
      } catch {
        cacheStatus = 'unavailable';
      }
    }
    const {bake,backend:actual} = await bakeAccelerated(input,backend);
    if (db) {
      try { await access(db,key,bake); }
      catch { cacheStatus = 'unavailable'; }
    }
    return {bake:output(bake),cacheStatus,backend:actual};
  } finally { db?.close(); }
}

/** Transfer ownership of the large geometry and light buffers back to the page. */
export function bakeTransfers(result: BakeResult) {
  const buffers = new Set<ArrayBuffer>();
  for (const batch of result.bake.batches) {
    for (const mesh of [batch.opaque,batch.blended]) {
      if (!mesh) continue;
      for (const array of [mesh.indices,mesh.atlas.data,...mesh.attributes.map(a => a[1])]) {
        buffers.add(array.buffer as ArrayBuffer);
      }
    }
  }
  return [...buffers];
}

export interface BakeOptions { renderOnly?:boolean; backend?:LightBackend; worker?: () => Worker; cache?: boolean }

export async function prepareNativeBake(options: Omit<NativeBlueprintOptions,'materials'>, signal: AbortSignal,
  {worker, renderOnly, backend, cache = true}: BakeOptions = {}): Promise<BakeResult> {
  signal.throwIfAborted();
  const job = {input:nativeBakeInput(options),cache,renderOnly,backend};
  if (worker) {
    try {
      const task = worker();
      let abort: () => void;
      try {
        return await new Promise<BakeResult>((resolve,reject) => {
          task.onmessage = event => resolve(event.data);
          task.onerror = reject;
          task.onmessageerror = reject;
          abort = () => reject(signal.reason);
          signal.addEventListener('abort',abort,{once:true});
          task.postMessage(job);
        });
      } finally {
        signal.removeEventListener('abort',abort!);
        task.terminate();
      }
    } catch { signal.throwIfAborted(); }
  }
  const result = await executeBakeJob(job);
  signal.throwIfAborted();
  return result;
}
