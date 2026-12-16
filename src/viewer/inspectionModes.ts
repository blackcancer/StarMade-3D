import { Box3, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshNormalMaterial, Vector3, type Object3D } from 'three';
import { createStarMadeEncodedSegmentGeometryBatches } from '../geometry/segment.js';
import { starMadeSegmentBlockWorldPosition } from '../starmade/blockLightScene.js';
import { starMadeSegmentBlockInstanceKey } from '../starmade/lodInstancing.js';
import { segmentKey } from '../starmade/segmentData.js';
import type { NativeBlueprintOptions } from './buildNativeBlueprint.js';

export interface ViewerSection {
  axis: 0 | 1 | 2;
  /** Inclusive upper bound in blueprint block coordinates. */
  limit: number;
}

export interface ViewerDock {
  id: string;
  parentId?: string;
  name: string;
}

/** Absolute offsets from the original pose, including every ancestor's displacement. */
export function dockingOffsets(nodes: readonly ViewerDock[], roots: ReadonlyMap<string,Object3D>) {
  const byId = new Map(nodes.map(node => [node.id,node]));
  if (byId.size !== nodes.length || nodes.some(node => !roots.has(node.name))) throw Error('Missing or duplicate docking identity');
  const offsets = new Map<string,Vector3>();
  const visiting = new Set<string>();
  function visit(id: string): Vector3 {
    const node = byId.get(id);
    if (!node || visiting.has(id)) throw Error('Invalid docking hierarchy');
    const known = offsets.get(node.name);
    if (known) return known;
    visiting.add(id);
    const offset = new Vector3();
    if (node.parentId !== undefined) {
      const parent = visit(node.parentId);
      const base = roots.get(byId.get(node.parentId)!.name)!;
      offset.subVectors(roots.get(node.name)!.position,base.position);
      if (!offset.lengthSq()) offset.set(0,1,0);
      offset.normalize().add(parent);
    }
    visiting.delete(id);
    offsets.set(node.name,offset);
    return offset;
  }
  for (const node of nodes) visit(node.id);
  if (offsets.size !== nodes.length || offsets.size !== roots.size) throw Error('Ambiguous docking hierarchy');
  return offsets;
}

/** Alternate inspection materials and complete cut surfaces, never mutate shared GPU assets. */
export function createViewerInspection(options: Pick<NativeBlueprintOptions,'entities'|'blockDefinitions'|'layout'>,
  roots: ReadonlyMap<string,Group>, lodKeys: ReadonlySet<string>, nodes: readonly ViewerDock[],
  invalidate: () => void) {
  const offsets = dockingOffsets(nodes,roots);
  const initial = new Map([...roots].map(([key,obj]) => [key,obj.position.clone()]));
  const originals = [...roots].flatMap(([name,root]) => root.children.map(child => ({name,child,visible:child.visible})));
  const shell = new MeshBasicMaterial({color:0x9fc8ee,transparent:true,opacity:.13,depthWrite:false,side:DoubleSide});
  const system = new MeshBasicMaterial({color:0x00eac5});
  const section = new MeshNormalMaterial({side:DoubleSide});
  // One entry per segment and pass, bounded independently of the number of cuts.
  const cache = new Map<string, { signature: string; meshes: Mesh[] }>();
  const meshes: Mesh[] = [];
  function clear() {
    for (const mesh of meshes) mesh.removeFromParent();
    meshes.length = 0;
    for (const {child,visible} of originals) child.visible = visible;
  }
  function apply(cut?: ViewerSection, xray = false) {
    if (cut && !Number.isFinite(cut.limit)) throw Error('Invalid section');
    clear();
    if (cut || xray) {
      for (const {child,name} of originals) {
        if (child.name.startsWith('lod:')) {
          if (cut && child.position.getComponent(cut.axis) + initial.get(name)!.getComponent(cut.axis) > cut.limit) child.visible = false;
        } else child.visible = false;
      }
      for (const entity of options.entities) {
        const root = roots.get(entity.name)!;
        const limits = new Map<string, string>();
        const segments = entity.segments.map(segment => {
          const key = segmentKey(segment.x, segment.y, segment.z);
          if (!cut) return segment;
          const start = starMadeSegmentBlockWorldPosition(segment, 0, entity.offset)[cut.axis];
          const last = Math.floor(cut.limit - start);
          if (last >= 31) return segment;
          let removed = 0, retained = 0;
          const faces = [0,0,0,0,0,0];
          const blocks = segment.blocks.slice();
          blocks.forEach((block,i) => {
            if (!block.type) return;
            if (starMadeSegmentBlockWorldPosition(segment,i,entity.offset)[cut.axis] > cut.limit) {
              delete blocks[i];
              removed++;
              // Only removed boundary cells can expose a neighbour's face.
              const x = i & 31, y = (i >> 5) & 31, z = i >> 10;
              faces[0] += Number(x === 0); faces[1] += Number(x === 31);
              faces[2] += Number(y === 0); faces[3] += Number(y === 31);
              faces[4] += Number(z === 0); faces[5] += Number(z === 31);
            } else retained++;
          });
          // Empty layers need no remesh. For a fixed axis the retained set grows monotonically.
          if (removed) limits.set(key, retained ? cut.axis + ':' + retained : 'empty');
          faces.forEach((count,i) => {
            if (count) limits.set(key + '/' + i, cut.axis + ':' + count);
          });
          return {...segment,blocks};
        });
        // Keep the full retained neighbourhood for caps, isolate functional cells
        // in a second pass so hidden system faces become visible through the hull.
        for (const highlight of xray ? [false,true] : [false]) {
          const selected = !highlight ? segments : segments.map(segment => {
            const blocks = segment.blocks.slice();
            blocks.forEach((block,i) => {
              const def = options.blockDefinitions.get(block.type);
              if (!def || !(def.lightSource || def.logicBlock || def.canActivate)) delete blocks[i];
            });
            return {...segment,blocks};
          });
          const neighbors = new Map(selected.map(s => [segmentKey(s.x,s.y,s.z),s]));
          for (const segment of selected) {
            const {x,y,z} = segment;
            const key = JSON.stringify([entity.name,x,y,z,highlight]);
            // Only the six axis neighbours can change the exposed cut faces.
            const borders = [[x+32,y,z],[x-32,y,z],[x,y+32,z],[x,y-32,z],[x,y,z+32],[x,y,z-32]]
              .map(([a,b,c],i) => limits.get(segmentKey(a,b,c) + '/' + i));
            const signature = [limits.get(segmentKey(x,y,z)), ...borders].join('|');
            const prior = cache.get(key);
            const material = highlight ? system : xray ? shell : section;
            if (prior?.signature === signature) {
              for (const mesh of prior.meshes) {
                mesh.material = material;
                root.add(mesh);
                meshes.push(mesh);
              }
              continue;
            }
            const batches = createStarMadeEncodedSegmentGeometryBatches({
              segment, neighborSegments:neighbors, blockDefinitions:options.blockDefinitions,
              starMadeAtlasLayout:options.layout,
              isBlockMeshed: c => !lodKeys.has(starMadeSegmentBlockInstanceKey(entity.name,c.segment,c.index))
            });
            prior?.meshes.forEach(mesh => mesh.geometry.dispose());
            const pair = [batches.opaque,batches.blended].map(geometry => new Mesh(geometry,material));
            cache.set(key, {signature, meshes: pair});
            for (const mesh of pair) {
              mesh.userData.starMadeGridOrigin = [segment.x-16+entity.offset[0],segment.y-16+entity.offset[1],segment.z-16+entity.offset[2]];
              root.add(mesh);
              meshes.push(mesh);
            }
          }
        }
      }
    }
    invalidate();
  }
  function explode(distance: number) {
    if (!Number.isFinite(distance)) throw Error('Invalid separation');
    for (const [name,root] of roots) root.position.copy(initial.get(name)!).addScaledVector(offsets.get(name)!,distance);
    invalidate();
  }
  function resetGeometry() {
    clear();
    for (const entry of cache.values()) entry.meshes.forEach(mesh => mesh.geometry.dispose());
    cache.clear();
  }
  function dispose() {
    resetGeometry();
    explode(0);
    for (const material of [shell,system,section]) material.dispose();
  }
  return {apply,explode,resetGeometry,dispose};
}

/** Fit one cell while keeping the camera on its current viewing axis. */
export function viewerCellBounds(point: Vector3) {
  return new Box3().setFromCenterAndSize(point,new Vector3(1,1,1));
}
