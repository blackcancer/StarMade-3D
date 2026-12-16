import { BufferAttribute, BufferGeometry, DataTexture, IntType, LinearFilter, type TypedArray } from 'three';
import type { NativeBlueprintOptions } from './buildNativeBlueprint.js';
import { createStarMadeEncodedSegmentGeometryBatches } from '../geometry/segment.js';
import { createFaceLightIndex, applyStarMadeBlockLightToEncodedCubeGeometry, bakeStarMadeFaceLighting } from '../geometry/blockLightGeometry.js';
import { prepareSegmentLighting, type StarMadeSegmentBlockLightSceneOptions, createStarMadeSegmentBlockLightScene, type StarMadeSegmentBlockLightScene } from '../starmade/blockLightScene.js';
import { traceNativeVolume,createStarMadeSurfaceLightSampler, type StarMadeSurfaceLightOptions, type StarMadeLightOcclusionTriangle } from '../starmade/blockLighting.js';
import { starMadeSegmentBlockInstanceKey, createStarMadeLodOcclusionResolver } from '../starmade/lodInstancing.js';
import { STARMADE_SEGMENT_DIM } from '../starmade/segmentData.js';

export interface BakeInput extends Pick<NativeBlueprintOptions,'entities'|'layout'|'blockDefinitions'> {
  occlusionFloor: number;
  renderedLodBlockKeys: Set<string>;
  triangles: Map<string, readonly StarMadeLightOcclusionTriangle[]>;
}

export function nativeBakeInput(options: Omit<NativeBlueprintOptions,'materials'>): BakeInput {
  const {entities,layout,blockDefinitions,lodBlocks:segmentLodBlocks,prototypes} = options;
  const renderedLodBlockKeys = new Set(
    segmentLodBlocks
      .filter((entry) => prototypes.has(entry.modelReference.name))
      .map((entry) => entry.key)
  );
  const resolve = createStarMadeLodOcclusionResolver(prototypes);
  const triangles: BakeInput['triangles'] = new Map();
  for (const entry of segmentLodBlocks) {
    const faces = resolve(entry);
    if (faces) triangles.set(entry.key, faces);
  }
  return {entities,layout,blockDefinitions,renderedLodBlockKeys,triangles,occlusionFloor:options.sun.occlusionFloor};
}

export function nativeSurface(lighting: StarMadeSegmentBlockLightScene) {
  const crystalCells = new Set(lighting.occupied.filter(block => block.blockDefinition.name === "Ice Crystal")
    .map(block => block.gridPosition.join(",")));
  const emissionPoints: NonNullable<StarMadeSurfaceLightOptions["emissionPoints"]> = source => source.position && crystalCells.has(source.position.join(","))
    ? [[.3,.3,.3],[-.3,-.3,.3],[-.3,.3,-.3],[.3,-.3,-.3]] : [[0,0,0]];
  return { emissionPoints, surfaceLight: createStarMadeSurfaceLightSampler(lighting.volume, { bounceAlbedo: 0.65, emissionPoints }) };
}

interface PackedGeometry {
  attributes: [string, TypedArray, number][];
  indices: TypedArray;
  metadata: Record<string, unknown>;
  atlas: DataTexture['image'];
}

export function unpackBatch(data: PackedGeometry) {
  const geometry = new BufferGeometry();
  for (const [name,array,size] of data.attributes) geometry.setAttribute(name,new BufferAttribute(array,size));
  const packed = geometry.getAttribute('ivert') as BufferAttribute;
  packed.gpuType = IntType;
  geometry.setAttribute('starMadeVertex',packed);
  geometry.setIndex(new BufferAttribute(data.indices,1));
  geometry.userData = data.metadata;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const {data:bytes,width,height} = data.atlas;
  const faceLightMap = new DataTexture(bytes as Uint8Array<ArrayBuffer>,width,height);
  faceLightMap.minFilter = faceLightMap.magFilter = LinearFilter;
  faceLightMap.needsUpdate = true;
  return {geometry,faceLightMap};
}

import type {LightBackend} from '../starmade/lightRays.js';

function sceneOptions(input:BakeInput):StarMadeSegmentBlockLightSceneOptions {
  return {
    entities:input.entities,blockDefinitions:input.blockDefinitions,rayCount:128,
    modelOcclusion: ({entityName,segment,blockIndex}) =>
      input.triangles.get(starMadeSegmentBlockInstanceKey(entityName,segment,blockIndex))
  };
}

export async function bakeAccelerated(input:BakeInput,backend:LightBackend){
  const {scene,input:volumeInput}=prepareSegmentLighting(sceneOptions(input));
  const {volume,backend:actual}=await traceNativeVolume(volumeInput,backend);
  return {bake:bakeNativeBlueprint(input,{...scene,volume}),backend:actual};
}

export function bakeNativeBlueprint(input:BakeInput,lighting=createStarMadeSegmentBlockLightScene(sceneOptions(input))) {
  const {entities:sceneEntities, blockDefinitions, layout, renderedLodBlockKeys} = input;
  const {surfaceLight} = nativeSurface(lighting);
  const lightIndex = createFaceLightIndex(lighting.volume);
  const detailedLightCells = new Set<string>();
  for (const {blockDefinition, gridPosition: [x,y,z]} of lighting.occupied) {
    if (!blockDefinition.slab && !/^Grate/.test(blockDefinition.lodShape)) continue;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      detailedLightCells.add(`${x + dx},${y + dy},${z + dz}`);
    }
  }
  const emitterCells = new Set(lighting.occupied.filter(block => block.blockDefinition.lightSource)
    .map(block => block.gridPosition.join(",")));
  // Shape descriptors repeat per orientation. Preserve their exact values and
  // share repeated descriptors across the structured clone boundary.
  const shapes = new Map<string, unknown>();
  const batches = sceneEntities.flatMap(entity => entity.segments.map(segment => {
      const segmentBatches = createStarMadeEncodedSegmentGeometryBatches({
        segment,
        blockDefinitions,
        neighborSegments: entity.segments,
        starMadeAtlasLayout: layout,
        isBlockMeshed: (context) =>
          !renderedLodBlockKeys.has(starMadeSegmentBlockInstanceKey(entity.name, context.segment, context.index))
      });
      const blockLightOrigin = [
        segment.x - STARMADE_SEGMENT_DIM / 2 + entity.offset[0],
        segment.y - STARMADE_SEGMENT_DIM / 2 + entity.offset[1],
        segment.z - STARMADE_SEGMENT_DIM / 2 + entity.offset[2]
      ] as const;
      function pack(geometry: BufferGeometry): PackedGeometry | undefined {
        if (!geometry.getAttribute('position').count) return;
        const faceLightMap = bakeStarMadeFaceLighting(geometry, blockLightOrigin, {
          volume: lighting.volume, volumeShift: lighting.shift,
          lightIndex, sample: surfaceLight.direct,
          refine: (grid) => detailedLightCells.has(grid.join(",")) && !emitterCells.has(grid.join(","))
        });
        applyStarMadeBlockLightToEncodedCubeGeometry(
          geometry,
          blockLightOrigin,
          {
            volume: lighting.volume,
            volumeShift: lighting.shift,
            surfaceLight,
            faceLightAtlas: true,
            occlusionFloor: input.occlusionFloor
          }
        );
        const attributes: PackedGeometry['attributes'] = [];
        for (const [name,attribute] of Object.entries(geometry.attributes)) {
          if (name !== 'starMadeVertex') attributes.push([name,attribute.array,attribute.itemSize]);
        }
        geometry.userData.starMadeShapeFaces = geometry.userData.starMadeShapeFaces.map((face: unknown) => {
          const key = JSON.stringify(face);
          if (!shapes.has(key)) shapes.set(key, face);
          return shapes.get(key);
        });
        return {attributes,indices:geometry.index!.array,metadata:geometry.userData,atlas:faceLightMap.image};
      }
      const {opaque,blended,culledBlockCount,lodHiddenBlockCount} = segmentBatches;
      return {opaque:pack(opaque),blended:pack(blended),culledBlockCount,lodHiddenBlockCount,blockLightOrigin};
  }));
  return {lighting,batches,renderedLodBlockKeys};
}
export type NativeBake = ReturnType<typeof bakeNativeBlueprint>;
