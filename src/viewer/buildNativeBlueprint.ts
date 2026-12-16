import { bakeNativeBlueprint, nativeBakeInput, nativeSurface, unpackBatch, type NativeBake } from './nativeBake.js';
import { bindStarMadeDirectionalShadowRoot, createStarMadeDirectionalShadowPipeline } from '../shaders/shadowPipeline.js';
import type { StarMadeCubeTexturePack } from '../textures/cubeAtlas.js';
import { applyStarMadeSceneSunToShaderMaterial, createStarMadeCubeShaderMaterial,
  updateStarMadeCubeShaderTime, updateStarMadeCubeShaderClipPlanes, updateStarMadeCubeShaderMVP,
  updateStarMadeBlockLightSourcesViewSpace } from '../shaders/cubeShaderMaterial.js';
import { Box3, type Material, type BufferGeometry, type PerspectiveCamera, type OrthographicCamera, type WebGLRenderer, Group, Mesh, Matrix3, Vector3, type Intersection, type Object3D, type ShaderMaterial, type Texture } from 'three';
import { STARMADE_ENCODED_CUBE_ANIMATION_BIT, STARMADE_ENCODED_CUBE_INTEGER_VERTEX_ATTRIBUTE } from '../geometry/starmadeEncodedCube.js';
import { type StarMadeLodBlockInstance, addStarMadeLodInstances } from '../starmade/lodInstancing.js';
import { segmentBlockPosition, type SegmentDataLike } from '../starmade/segmentData.js';
import { collectStarMadeLodShaderMaterials, type StarMadeSceneSunOptions } from '../shaders/cubeShaderMaterial.js';
import type { StarMadeCubeAtlasLayout } from '../starmade/atlas.js';
import type { BlockDefinition } from '../starmade/blockConfig.js';
import type { ViewerLoad } from './StarMadeViewer.js';

export interface NativeBlueprintOptions {
  entities: readonly { name: string; offset: readonly [number, number, number]; segments: readonly SegmentDataLike[] }[];
  blockDefinitions: ReadonlyMap<number, BlockDefinition>;
  lodBlocks: readonly StarMadeLodBlockInstance[];
  prototypes: ReadonlyMap<string, Object3D>;
  layout: StarMadeCubeAtlasLayout;
  materials: readonly [ShaderMaterial, ShaderMaterial];
  sun: StarMadeSceneSunOptions & { occlusionFloor: number };
}

/** Build the detailed mesh and local light maps. The host retains its input assets. */
export function buildNativeBlueprint(load: ViewerLoad, options: NativeBlueprintOptions, prepared?: NativeBake) {
  const { entities: sceneEntities, lodBlocks: segmentLodBlocks,
    prototypes, materials: [material, transparentMaterial], sun: sceneSun } = options;
  load.signal.throwIfAborted();
  load.progress('lighting', {loaded: 0, total: 1});
  load.signal.throwIfAborted();
  const bake = prepared ?? bakeNativeBlueprint(nativeBakeInput(options));
  const {lighting,renderedLodBlockKeys} = bake;
  const {surfaceLight} = nativeSurface(lighting);
  let cursor = 0;
  const fineLightTextures = new Set<Texture>();
  const segmentRoot = new Group();
  const materials = new Set<Material>();
  const geometries = new Set<BufferGeometry>();
  load.defer(() => {
    segmentRoot.removeFromParent();
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(mat => mat.dispose());
    for (const texture of fineLightTextures) texture.dispose();
  });
  const entityRoots = new Map<string, Group>();
  let renderedVertices = 0;
  let renderedIndices = 0;
  let opaqueSegmentMeshCount = 0;
  let transparentSegmentMeshCount = 0;
  let totalCulledBlocks = 0;
  let totalLodHiddenBlocks = 0;
  let shadowHasAnimatedAlpha = false;
  const opaqueSegmentDrawBucketCounts = Array<number>(7).fill(0);
  const transparentSegmentDrawBucketCounts = Array<number>(7).fill(0);

  for (const entity of sceneEntities) {
    if (entityRoots.has(entity.name)) throw new Error('Duplicate scene entity name');
    const entityRoot = new Group();
    entityRoot.name = `entity:${entity.name}`;
    entityRoot.position.set(entity.offset[0], entity.offset[1], entity.offset[2]);
    entityRoots.set(entity.name, entityRoot);
    segmentRoot.add(entityRoot);

    for (const _segment of entity.segments) {
      const segmentBatches = bake.batches[cursor++];
      const {blockLightOrigin} = segmentBatches;
      for (const [data, batchMaterial, transparent] of [
        [segmentBatches.opaque, material, false], [segmentBatches.blended, transparentMaterial, true]
      ] as const) {
        if (!data) continue;
        const {geometry,faceLightMap} = unpackBatch(data);
        const batch = {geometry,material:batchMaterial,transparent};
        const positionAttribute = geometry.getAttribute("position");
        geometries.add(geometry);
        fineLightTextures.add(faceLightMap);
        const mesh = new Mesh(batch.geometry, batch.material);
        mesh.userData.starMadeGridOrigin = blockLightOrigin;
        mesh.onBeforeRender = () => {
          batch.material.uniforms.starMadeFaceLightMap.value = faceLightMap;
          batch.material.uniformsNeedUpdate = true;
        };
        mesh.frustumCulled = true;

        if (batch.transparent) {
          mesh.renderOrder = 10;
          // The packed face word is also what the depth shader reads. Match its
          // animation flag even for forced or orientation-dependent LOD frames.
          const packed = batch.geometry.getAttribute(STARMADE_ENCODED_CUBE_INTEGER_VERTEX_ATTRIBUTE);
          for (let i = 0; !shadowHasAnimatedAlpha && i < packed.count; i++) {
            shadowHasAnimatedAlpha = (packed.getY(i) & STARMADE_ENCODED_CUBE_ANIMATION_BIT) !== 0;
          }
        }

        entityRoot.add(mesh);
        renderedVertices += positionAttribute.count;
        renderedIndices += batch.geometry.index!.count;

        if (batch.transparent) {
          transparentSegmentMeshCount++;
          addDrawBucketCounts(transparentSegmentDrawBucketCounts, batch.geometry);
        } else {
          opaqueSegmentMeshCount++;
          addDrawBucketCounts(opaqueSegmentDrawBucketCounts, batch.geometry);
        }
      }
      totalCulledBlocks += segmentBatches.culledBlockCount;
      totalLodHiddenBlocks += segmentBatches.lodHiddenBlockCount;
    }
  }
  const segmentMeshCount = opaqueSegmentMeshCount + transparentSegmentMeshCount;

  const lodStats = addStarMadeLodInstances(
    segmentLodBlocks,
    prototypes,
    {
      volume: lighting.volume,
      volumeShift: lighting.shift,
      surfaceLight,
      sunOcclusionFloor: sceneSun.occlusionFloor,
      sun: sceneSun
    },
    (entry) => entityRoots.get(entry.entityName)!
  );
  const lodShaderMaterials = collectStarMadeLodShaderMaterials(segmentRoot);
  lodShaderMaterials.forEach(value => materials.add(value));
  segmentRoot.traverse(object => {
    if (object instanceof Mesh && object.geometry.hasAttribute('starMadeLodSurfaceLight')) geometries.add(object.geometry);
  });

  load.progress('lighting', {loaded: 1, total: 1});
  return { root: segmentRoot, lighting, inspectLighting: surfaceLight.inspect, inspectHit,
    renderedVertices, renderedIndices, opaqueSegmentMeshCount, transparentSegmentMeshCount,
    totalCulledBlocks, totalLodHiddenBlocks, shadowHasAnimatedAlpha, opaqueSegmentDrawBucketCounts,
    transparentSegmentDrawBucketCounts, segmentMeshCount, lodStats, lodShaderMaterials,
    entityRoots, renderedLodBlockKeys, fineLightTextures, surfaceLight };

  /** Convert a Three.js intersection to bake coordinates, including recessed faces. */
  function inspectHit(hit: Intersection) {
    if (!(hit.object instanceof Mesh) || !hit.face) return undefined;
    const mesh = hit.object;
    let owner: Object3D = mesh;
    while (owner.parent && owner.parent.parent !== segmentRoot) owner = owner.parent;
    if (owner.parent?.parent !== segmentRoot) return undefined;
    const origin = mesh.userData.starMadeGridOrigin;
    const cell = new Vector3();
    if (origin) {
      const index = mesh.geometry.getAttribute('ivert').getX(hit.face.a) & 32767;
      const local = segmentBlockPosition(index);
      cell.set(local.x, local.y, local.z).add(new Vector3(...origin));
    } else {
      if (!owner.name.startsWith('lod:')) return undefined;
      cell.copy(owner.position).add(owner.parent.position);
    }
    const inverseRoot = segmentRoot.matrixWorld.clone().invert();
    const transform = inverseRoot.clone().multiply(mesh.matrixWorld);
    const normalMatrix = new Matrix3().getNormalMatrix(transform);
    const normal = (hit.normal ?? hit.face.normal).clone().applyNormalMatrix(normalMatrix);
    const shift = new Vector3(...lighting.shift);
    const originalOffset = new Vector3(...sceneEntities.find(entity => entityRoots.get(entity.name) === owner.parent)!.offset);
    const displacement = owner.parent.position.clone().sub(originalOffset);
    const point = hit.point.clone().applyMatrix4(inverseRoot).sub(displacement).add(shift);
    if (!origin) cell.sub(displacement);
    const worldCenter = cell.clone().add(displacement).applyMatrix4(segmentRoot.matrixWorld);
    const grid = cell.add(shift).round().toArray();
    const light = surfaceLight.inspect(point.toArray(), normal.toArray(), grid);
    return { worldCenter, cell: grid, point: point.toArray(), normal: normal.toArray(),
      geometricNormal: hit.face.normal.clone().applyNormalMatrix(normalMatrix).toArray(),
      triangle: hit.faceIndex, entity: owner.parent.name, ...light };
  }
}

function addDrawBucketCounts(target: number[], geometry: Mesh['geometry']) {
  const counts: number[] = geometry.userData.starMadeFaceDrawBucketCounts;
  for (let index = 0; index < target.length; index++) target[index] += counts[index];
}

/** Prepare an owned pair for both progressive and detailed passes. */
export function createViewerMaterials(load: ViewerLoad, pack: StarMadeCubeTexturePack, sun: StarMadeSceneSunOptions) {
  function create(blended: boolean) {
    const material = createStarMadeCubeShaderMaterial({
      lightPosition: sun.position, faceLightAtlas: true, blended, textureLayers: pack.layers,
      normalTextureLayers: pack.normalLayers, overlayMap: pack.overlay, normalStrength: 1
    });
    load.defer(() => material.dispose());
    applyStarMadeSceneSunToShaderMaterial(material, sun);
    return material;
  }
  return [create(false), create(true)] as const;
}

/** Start a detailed scene with external shaders, textures and model prototypes already available. */
export function createNativeViewerScene(load: ViewerLoad, options: Omit<NativeBlueprintOptions,'materials'|'layout'> & {
  textures: StarMadeCubeTexturePack;
  camera: PerspectiveCamera | OrthographicCamera;
  renderer: WebGLRenderer;
}, prepared?: NativeBake) {
  const { camera, renderer, textures, sun } = options;
  const materials = createViewerMaterials(load, textures, sun);
  const ship = buildNativeBlueprint(load, {...options, layout: textures.layout, materials},prepared);
  const shadows = createStarMadeDirectionalShadowPipeline({
    instanceLodShadows: true, sceneBounds: new Box3().setFromObject(ship.root), viewCamera: camera,
    lightDirection: sun.direction ?? sun.position, cubeTextureLayers: textures.layers, mapSize: 2048, strength: 1
  });
  load.defer(() => shadows.renderTarget.dispose());
  bindStarMadeDirectionalShadowRoot(shadows, ship.root);
  for (const material of materials) shadows.applyToCubeMaterial(material);
  shadows.applyToLodObject3D(ship.root);
  function update(seconds: number) {
    camera.updateMatrixWorld(true);
    for (const material of materials) {
      updateStarMadeCubeShaderTime(material, seconds);
      updateStarMadeCubeShaderClipPlanes(material, camera.near, camera.far);
      updateStarMadeCubeShaderMVP(material, camera.matrixWorldInverse, camera.projectionMatrix);
      material.uniforms.viewPos.value.copy(camera.position);
      updateStarMadeBlockLightSourcesViewSpace(material, camera.matrixWorldInverse);
    }
    for (const material of ship.lodShaderMaterials) material.uniforms.viewPos.value.copy(camera.position);
    shadows.render(renderer, ship.shadowHasAnimatedAlpha ? materials[1].uniforms.animationTime.value : 0);
  }
  return {...ship, shadows, materials, update};
}
