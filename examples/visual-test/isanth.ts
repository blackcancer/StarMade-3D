import { loadBlueprintLodPreview } from './blueprintLodPreview.js';
import { loadStreamingBlueprint } from './streamingBlueprint.js';
import { attachDisplays, loadDisplayAssets } from './displayAssets.js';
import { createStarMadeCubeAtlasLayout, createViewerInspection, viewerCellBounds, prepareNativeBake, createViewerMaterials, buildNativeBlueprint, StarMadeViewer, InspectionResourceManager, type InspectionBlueprintNode, type ViewerLoad, type StarMadeCubeTexturePack, blocksFromSegments, type StarMadeDisplayText } from '../../src/index.js';
import { loadStarMadeShaderSources } from '../../src/shaders/sources.js';
import {
  Box3,
  Color,
  ImageBitmapLoader,
  FrontSide,
  Group,
  Mesh,
  NoColorSpace,
  type Object3D,
  PerspectiveCamera,
  Raycaster,
  Vector2,
  Scene,
  ShaderMaterial,
  Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createStarMadeEncodedSegmentGeometryBatches } from "../../src/geometry/segment";

import {
  blockDefinitionFromElementInfo,
  blockDefinitionFromConfig,
  starMadeBlockUsesTextureAnimation,
  type BlockDefinition,
  type DecoderBlockDefinitionLike,
  type DecoderBlockElementInfoLike
} from "../../src/starmade/blockConfig";
import {
  type StarMadeSegmentBlockLightScene
} from "../../src/starmade/blockLightScene";
import {
  createStarMadeLodModelRegistry,
  parseStarMadeLodModelDefinitions
} from "../../src/starmade/lodModels";
import {
  collectStarMadeLodBlockInstances,
  loadStarMadeLodPrototypes,
  starMadeSegmentBlockInstanceKey
} from "../../src/starmade/lodInstancing";
import {
  type SegmentDataLike
} from "../../src/starmade/segmentData";
import {
  applyStarMadeBlockLightSourcesToCubeShaderMaterial,
  updateStarMadeBlockLightSourcesViewSpace,
  updateStarMadeCubeShaderTime,
  updateStarMadeCubeShaderClipPlanes,
  updateStarMadeCubeShaderMVP,
  type StarMadeBlockLightSpotSource
} from "../../src/shaders/cubeShaderMaterial";
import {
  createStarMadeDirectionalShadowPipeline,
  bindStarMadeDirectionalShadowRoot,
  type StarMadeDirectionalShadowPipeline
} from "../../src/shaders/shadowPipeline";
import { loadStarMadeCubeTexturePack } from "../../src/textures";
import "./style.css";

interface Smd3ScenePayload {
  readonly headerVersion: number;
  readonly usedSlots: number;
  readonly segments: readonly SegmentDataLike[];
  readonly entities?: readonly Smd3EntityPayload[];
}

interface Smd3EntityPayload {
  readonly displayTexts?: readonly StarMadeDisplayText[];
  readonly name: string;
  readonly headerVersion: number;
  readonly usedSlots: number;
  readonly offset?: readonly [number, number, number];
  readonly segments: readonly SegmentDataLike[];
}

interface SceneEntity {
  readonly displayTexts?: readonly StarMadeDisplayText[];
  readonly name: string;
  readonly offset: readonly [number, number, number];
  readonly segments: readonly SegmentDataLike[];
}

interface BlockConfigPayload {
  readonly source?: string;
  readonly blocks?: readonly DecoderBlockDefinitionLike[];
  readonly elementInfo?: readonly DecoderBlockElementInfoLike[];
}

interface StarMadeSceneReadyState {
  readonly scene: string;
  readonly shipCount: number;
  readonly headerVersion: number;
  readonly usedSlots: number;
  readonly entities: number;
  readonly entitySummaries: readonly {
    readonly name: string;
    readonly offset: readonly [number, number, number];
    readonly segments: number;
    readonly blocks: number;
  }[];
  readonly segments: number;
  readonly segmentOrigins: readonly (readonly [number, number, number])[];
  readonly totalBlocks: number;
  readonly cubeBlocks: number;
  readonly redCrystalArmorBlocks: number;
  readonly lodBlocks: number;
  readonly missingLods: readonly string[];
  readonly meshes: number;
  readonly segmentMeshes: number;
  readonly opaqueSegmentMeshes: number;
  readonly transparentSegmentMeshes: number;
  /** P6: total faces hidden by neighbor face-culling across all segments. */
  readonly culledSegmentBlocks: number;
  /** P6: blocks with a non-sprite LOD model, excluded from cube geometry. */
  readonly lodHiddenSegmentBlocks: number;
  /** P6: explicit draw-pass order as executed (StarMade-Open: opaque→blended→LOD). */
  readonly drawPassOrder: readonly string[];
  readonly opaqueSegmentDrawBucketCounts: readonly number[];
  readonly transparentSegmentDrawBucketCounts: readonly number[];
  readonly opaqueSegmentMaterial: SegmentMaterialDiagnostic;
  readonly transparentSegmentMaterial: SegmentMaterialDiagnostic;
  readonly lodMeshes: number;
  readonly lodVertices: number;
  readonly lodTriangles: number;
  readonly lodTexturedMaterials: number;
  readonly lodFallbackMaterials: number;
  readonly lodEmissiveMaterials: number;
  readonly lodTransparentMaterials: number;
  readonly lodDepthWriteDisabledMaterials: number;
  readonly lodNormalMappedMaterials: number;
  readonly lodSpriteStyleBlocks: number;
  readonly renderedVertices: number;
  readonly renderedIndices: number;
  readonly textureLayers: number;
  readonly normalTextureLayers: number;
  readonly p1: IsanthP1Diagnostic;
  readonly sceneSun: IsanthSceneSunDiagnostic;
  readonly blockLight: IsanthBlockLightDiagnostic;
  readonly spotSourceCount: number;
  readonly shadow: IsanthShadowDiagnostic;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
    readonly size: readonly [number, number, number];
  };
}

interface SegmentMaterialDiagnostic {
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly doubleSided: boolean;
  readonly extraAlpha: number;
  readonly shaderDefines: readonly string[];
  readonly usesOwnTangent: boolean;
  readonly usesShader4: boolean;
  readonly usesForce130: boolean;
  readonly usesTextureArray: boolean;
  readonly uses2DMainTex: boolean;
  readonly textureArrayColorSpace: string | null;
  readonly normalTextureArrayColorSpace: string | null;
  readonly mainTextureColorSpace: string | null;
  readonly normalTextureColorSpace: string | null;
  readonly mainTextureFlipY: boolean | null;
  readonly normalTextureFlipY: boolean | null;
  readonly sunDirectionFromUniform: boolean;
  readonly hasBlendedDiscard: boolean;
  readonly finalAlphaFromTexture: boolean;
  readonly lightSourceSlots: number;
  readonly spotCount: number;
  readonly shadowSplits: number;
  readonly shadowStrength: number;
}

type IsanthBlockLightScene = StarMadeSegmentBlockLightScene;

interface IsanthBlockLightDiagnostic {
  readonly volumeSize: readonly [number, number, number];
  readonly occupiedBlocks: number;
  readonly lightSourceBlocks: number;
  readonly activeLightSourceBlocks: number;
  readonly inactiveLightSourceBlocks: number;
  readonly volumeCells: number;
  readonly rayCount: number;
  readonly rayLength: number;
  readonly colorPerm: number;
  readonly lightScale: number;
  readonly lightSourceTypes: readonly string[];
}

interface IsanthP1Diagnostic {
  readonly source: string;
  readonly blockConfigBlocks: number;
  readonly mappedBlockDefinitions: number;
  readonly textureLayers: number;
  readonly normalTextureLayers: number;
  readonly maxAtlasTextureId: number;
  readonly maxBlockTextureId: number;
  readonly invalidTextureIds: readonly IsanthP1TextureIssue[];
  readonly activationTextureBlocks: number;
  readonly extendedTextureBlocks: number;
  readonly reactorChamberSpecificBlocks: number;
  readonly resourceInjectionBlocks: number;
  readonly buildModeOnlyBlocks: number;
  readonly rawAnimatedBlocks: number;
  readonly textureAnimatedBlocks: number;
  readonly staticAnimatedBlocks: readonly IsanthP1BlockCount[];
  readonly sceneStaticAnimatedBlocks: readonly IsanthP1BlockCount[];
  readonly sceneTextureAnimatedBlocks: readonly IsanthP1BlockCount[];
}

interface IsanthP1BlockCount {
  readonly id: number;
  readonly name: string;
  readonly count: number;
}

interface IsanthP1TextureIssue {
  readonly id: number;
  readonly name: string;
  readonly side: number;
  readonly textureId: number;
  readonly reason: string;
}

interface IsanthShadowDiagnostic {
  readonly enabled: boolean;
  readonly model: string;
  readonly mapSize: number;
  readonly strength: number;
  readonly bias: number;
  readonly splits: number;
  readonly farDistances: readonly [number, number, number, number];
  readonly casterMeshCount: number;
  readonly casterTriangleCount: number;
  readonly cameraPosition: readonly [number, number, number];
  readonly cameraTarget: readonly [number, number, number];
}

interface IsanthSceneSun {
  readonly position: Vector3;
  readonly direction: Vector3;
  readonly ambient: Vector3;
  readonly diffuse: Vector3;
  readonly specular: Vector3;
  readonly sourceAmbient: Vector3;
  readonly occlusionFloor: number;
}

interface IsanthSceneSunDiagnostic {
  readonly position: readonly [number, number, number];
  readonly model: string;
  readonly direction: readonly [number, number, number];
  readonly ambient: readonly [number, number, number];
  readonly diffuse: readonly [number, number, number];
  readonly specular: readonly [number, number, number];
  readonly sourceAmbient: readonly [number, number, number];
  readonly occlusionFloor: number;
}

const STARMADE_MAIN_CONFIG_URL = "/starmade-assets/config/mainConfig.xml";
const STARMADE_LOD_MODEL_BASE_URL = "/starmade-assets/models/lod";
// Preview fixture only: use the actual sector position for native image comparisons.
const ISANTH_PREVIEW_SUN_POSITION = new Vector3(450, 900, 0);
const ISANTH_STARMADE_DEFAULT_SUN_DIRECTION = ISANTH_PREVIEW_SUN_POSITION.clone().normalize();
const ISANTH_SCENE_SUN_AMBIENT = new Vector3(0.45, 0.45, 0.45);
const ISANTH_SCENE_SUN_DIFFUSE = new Vector3(1.0, 1.0, 1.0);
const ISANTH_SCENE_SUN_SPECULAR = new Vector3(0.45, 0.45, 0.45);
const ISANTH_SCENE_SUN_SOURCE_AMBIENT = new Vector3(0.05, 0.05, 0.05);
const ISANTH_SCENE_SUN_OCCLUSION_FLOOR = 0;
// StarMade-Open Shadow.getDepthSize(): BEST = 2048 (SIMPLE = 1024).
const ISANTH_SHADOW_MAP_SIZE = 2048;
const ISANTH_SHADOW_STRENGTH = 1; // Fully apply the native shadow coefficient.
const canvas = document.querySelector<HTMLCanvasElement>("#viewport");

if (!canvas) {
  throw new Error("missing #viewport canvas");
}

const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(new Color(0x0f1117), 1);

const scene = new Scene();
scene.background = new Color(0x0f1117);

const camera = new PerspectiveCamera(50, 1, 0.1, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
const previewEye = new Vector3(40, 20, 40);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 4;
controls.maxDistance = 260;

const sceneSun = createIsanthSceneSun();
const coldStartOptions = new URLSearchParams(location.search);

/** Prepare decoded atlas pixels before their first WebGL upload. */
class IsanthAtlasLoader extends TextureLoader {
  private readonly bitmapLoader = new ImageBitmapLoader().setOptions({
    imageOrientation: "from-image",
    premultiplyAlpha: "none"
  });

  override load(url: string, onLoad?: (texture: Texture) => void, onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void): Texture {
    const texture = new Texture();
    const request = new URL(url, location.href);
    if (coldStartOptions.get("atlasTransfer") !== "png") request.searchParams.set("atlasTransfer", "webp");
    this.bitmapLoader.load(request.href, bitmap => {
      texture.image = bitmap;
      texture.addEventListener("dispose", () => bitmap.close());
      onLoad?.(texture);
    }, onProgress, () => {
      // Keep the existing browser decode path for formats the bitmap loader
      // cannot decode. The same file is used in both paths.
      super.load(url, onLoad, onProgress, onError);
    });
    return texture;
  }
}
const atlasTileSize = 256;
const atlasManager = new InspectionResourceManager<StarMadeCubeTexturePack>(
  () => loadStarMadeCubeTexturePack({
    baseUrl: "/starmade-assets/textures/block",
    customBaseUrl: "/starmade-assets/custom-block-textures",
    pack: "Default",
    tileSize: atlasTileSize,
    parallel: coldStartOptions.get("atlasOrder") !== "serial",
    textureLoader: coldStartOptions.get("atlasDecode") !== "image" && typeof createImageBitmap === "function"
      ? new IsanthAtlasLoader() : undefined,
    includeCustom: true,
    includeNormals: true
  }),
  pack => {
    const textures = new Set([...pack.layers.values(), ...pack.normalLayers?.values() ?? []]);
    if (pack.overlay) textures.add(pack.overlay);
    textures.forEach(texture => texture.dispose());
  }
);
const displayManager = new InspectionResourceManager(() => loadDisplayAssets(false), assets => assets.dispose());
const phases = new Set<string>();
const viewer = new StarMadeViewer({
  scene, camera, renderer, target: controls.target, cullSegments: true,
  onProgress: phase => phases.add(phase)
});
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  viewer.dispose();
  atlasManager.dispose();
  displayManager.dispose();
  controls.dispose();
  renderer.dispose();
});

const ship = await viewer.loadBlueprint(buildIsanth);
controls.addEventListener('change', viewer.invalidate);
canvas.addEventListener('webglcontextrestored', viewer.invalidate, {signal: ship.signal});
window.addEventListener('resize', viewer.invalidate, {signal: ship.signal});
let animated = coldStartOptions.get('animate') !== '0';
viewer.setAnimated(animated && ship.hasDisplays);
const tileTimer = window.setInterval(() => {
  if (animated && !ship.hasDisplays && !document.hidden) viewer.invalidate();
}, 500);
const info = document.createElement('output');
info.style.cssText = 'position:fixed;left:15px;bottom:15px;padding:12px;color:white;background:#09101beb;white-space:pre;font:13px/1.6 monospace;pointer-events:none';
info.hidden = true;
document.body.append(info);
ship.signal.addEventListener('abort', () => {
  controls.removeEventListener('change', viewer.invalidate);
  window.clearInterval(tileTimer);
  info.remove();
  Reflect.deleteProperty(window, 'starMadeShip');
  Reflect.deleteProperty(window, 'starMadeViewer');
}, {once: true});
let bookmark: string | undefined;
const raycaster = new Raycaster();
function pickSurface(event: MouseEvent) {
  const rect = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new Vector2(
    (event.clientX - rect.left) / rect.width * 2 - 1,
    1 - (event.clientY - rect.top) / rect.height * 2
  ), camera);
  return raycaster.intersectObject(ship.root).find(({object}) => {
    for (let node: Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  });
}
const cancelFocus = () => viewer.cancelFocus();
controls.addEventListener('start',cancelFocus);
ship.signal.addEventListener('abort', () => controls.removeEventListener('start', cancelFocus), {once:true});
canvas.addEventListener('dblclick',event => {
  const hit = pickSurface(event);
  const sample = hit && ship.inspectHit(hit);
  if (sample) {
    controls.minDistance = .25;
    viewer.focusBounds(viewerCellBounds(sample.worldCenter),matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320);
  }
}, {signal: ship.signal});
canvas.addEventListener('click', event => {
  if (!event.shiftKey) return;
  const hit = pickSurface(event);
  const sample = hit && ship.inspectHit(hit);
  info.hidden = !sample;
  if (!sample) return;
  const shadow = hit.point.clone().applyMatrix4(ship.shadowPipeline.shadowParams.matrices![0]!);
  const rgb = (values: readonly number[]) => values.map(v => v.toFixed(3)).join(' ');
  const blocked = sample.rays.filter(ray => ray.blocker);
  info.textContent = [
    sample.entity + '  ·  cellule ' + sample.cell.join(', ') + '  ·  triangle ' + sample.triangle,
    'Direct RGB   ' + rgb(sample.direct),
    'Rebond RGB   ' + rgb(sample.indirect),
    'Normale      ' + rgb(sample.normal),
    'Ombre UVZ    ' + rgb(shadow.toArray()),
    'Rayons bloqués  ' + blocked.length + ' / ' + sample.rays.length
  ].join('\n');
  console.info('Isanth surface', { ...sample, shadow: shadow.toArray() });
}, {signal: ship.signal});
let xray = false, exploded = false;
let axis: 0|1|2|undefined, limit = 0;
const documentId = coldStartOptions.get('blueprint') ?? 'isanth';
window.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === 'Escape') {
    info.hidden = true;
    axis = undefined; xray = exploded = false;
    ship.inspection.apply(); ship.inspection.explode(0);
  }
  if (event.code === 'KeyX') xray = !xray;
  if (event.code === 'KeyE') {
    exploded = !exploded;
    ship.inspection.explode(exploded ? 6 : 0);
  }
  if (event.code === 'Backspace') { event.preventDefault(); viewer.back(); }
  if (event.code === 'KeyF') viewer.focusBounds(new Box3().setFromObject(ship.root));
  if (event.code === 'KeyC') {
    axis = axis === undefined ? 0 : axis === 0 ? 1 : axis === 1 ? 2 : undefined;
    if (axis !== undefined) limit = Math.floor(ship.center.getComponent(axis));
  }
  if (event.code === 'ArrowUp') limit++;
  if (event.code === 'ArrowDown') limit--;
  if (['KeyX','KeyC','ArrowUp','ArrowDown'].includes(event.code))
    ship.inspection.apply(axis === undefined ? undefined : {axis,limit},xray);
  if (event.code === 'KeyB') bookmark = viewer.saveView(documentId, {animated});
  if (event.code === 'KeyR' && bookmark) {
    const state = viewer.restoreView(bookmark, documentId) as {animated: boolean};
    animated = state.animated;
    viewer.setAnimated(animated && ship.hasDisplays);
  }
  if (event.code === 'Space') {
    animated = !animated;
    viewer.setAnimated(animated && ship.hasDisplays);
  }
}, {signal: ship.signal});
Object.assign(window, { starMadeViewer: viewer, starMadeShip: ship });

async function buildIsanth(load: ViewerLoad) {
  const outpost = coldStartOptions.get('blueprint') === 'outpost';
  const preview = (outpost ? Promise.resolve(undefined) : loadBlueprintLodPreview(renderer, scene, camera, controls)).then(value => {
    if (value) load.defer(value.dispose);
    return value;
  }).catch(error => {
    console.warn('LOD preview unavailable', error);
    return undefined;
  });

  // CPU meshing requires only the atlas layout. Decode the 4K images concurrently
  // with streaming, prototype downloads and the lighting worker.
  const layout = createStarMadeCubeAtlasLayout(atlasTileSize);
  const assets = Promise.all([
    loadStarMadeShaderSources('/starmade-assets/shaders.json', load.signal),
    load.acquire(atlasManager, 'Default-4K')
  ]).then(([,texturePack]) => {
    load.signal.throwIfAborted();
    return { texturePack, cubeMaterials: createViewerMaterials(load, texturePack, sceneSun) };
  });
  // Observe early failures even if configuration fails before the first segment.
  void assets.catch(() => {});
  const [fastPreview, decoderBlocks, mainConfigXml, blueprintResponse] = await Promise.all([
    preview,
    // The host may parse a cold catalogue synchronously. Let the cached ship
    // render before sending that request, while the other assets download.
    preview.then(() => fetchJson<BlockConfigPayload>("/starmade-assets/config/block-config.json")),
    fetchText(STARMADE_MAIN_CONFIG_URL),
    fetch('/starmade-assets/blueprints/' + (outpost ? 'outpost' : 'isanth') + '.stream?camera=' + previewEye.toArray().join(','), { signal: load.signal })
  ]);

  const blockDefinitions = createBlockDefinitionMap(decoderBlocks);
  const lodModelRegistry = createStarMadeLodModelRegistry(parseStarMadeLodModelDefinitions(mainConfigXml));
  const loadingRoot = new Group();
  scene.add(loadingRoot);

  const loadingStatus = document.createElement('div');
  loadingStatus.style.cssText = 'position:fixed;left:16px;top:16px;color:white;background:#111c;padding:8px;z-index:5';
  loadingStatus.textContent = 'Chargement du vaisseau…';
  document.body.append(loadingStatus);
  const loadingMeshes = new Map<string, Mesh[]>();
  const pendingLodPrototypes = new Map<string, Promise<Object3D>>();
  load.defer(() => {
    const textures = new Set<Texture>();
    for (const task of pendingLodPrototypes.values()) {
      void task.then(model => {
        model.traverse(object => {
          if (!(object instanceof Mesh)) return;
          object.geometry.dispose();
          for (const material of [object.material].flat()) {
            for (const texture of [material.map, material.normalMap, material.emissiveMap]) {
              if (texture && !textures.has(texture)) {
                textures.add(texture);
                texture.dispose();
              }
            }
            material.dispose();
          }
        });
      }, () => { /* Failed prototype loads have no owned resources. */ });
    }
  });
  const prefetchLods = ({name, offset, segments}: SceneEntity): void => {
    const entries = collectStarMadeLodBlockInstances({
      entities: [{name, offset, segments}], blockDefinitions,
      registry: lodModelRegistry, modelBaseUrl: STARMADE_LOD_MODEL_BASE_URL
    });
    void loadStarMadeLodPrototypes(entries, pendingLodPrototypes);
  };
  const loadStart = performance.now();
  let firstVisibleMs: number | undefined;
  const shaderPreparation = {
    enabled: new URLSearchParams(location.search).get('shaderWarmup') !== '0',
    parallelCompilationSupported: renderer.extensions.has('KHR_parallel_shader_compile'),
    phases: [] as { name: string; launchMs: number; waitMs: number; totalMs: number; programs: number }[],
    textureWarmupEnabled: new URLSearchParams(location.search).get('textureWarmup') !== '0',
    textureInitCallsMs: [] as number[],
    textureSizes: [] as { width: number; height: number }[],
    faceLightAtlasUploadMs: 0,
    firstPreviewRenderCallMs: 0,
    firstFinalShadowCallMs: 0,
    shadowPrepareMs: 0,
    firstFinalRenderCallMs: 0,
    previewMainThreadMaxGapMs: 0
  };
  let lastHeartbeat = performance.now();
  const heartbeat = window.setInterval(() => {
    const now = performance.now();
    shaderPreparation.previewMainThreadMaxGapMs = Math.max(shaderPreparation.previewMainThreadMaxGapMs, now - lastHeartbeat);
    lastHeartbeat = now;
  }, 16);
  async function prepareShaders(name: string): Promise<void> {
    if (!shaderPreparation.enabled) return;
    loadingStatus.textContent = 'Préparation du rendu…';
    // Give the loading indicator a frame before starting driver work.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const start = performance.now();
    const pending = renderer.compileAsync(scene, camera);
    const launched = performance.now();
    await pending;
    const finished = performance.now();
    shaderPreparation.phases.push({ name, launchMs: launched - start, waitMs: finished - launched, totalMs: finished - start, programs: renderer.info.programs?.length ?? 0 });
  }
  (window as unknown as { __STARMADE_SHADER_PREPARATION__: unknown }).__STARMADE_SHADER_PREPARATION__ = shaderPreparation;
  const previewDirty = new Set<string>();
  let lastPreviewDraw = 0;
  let receivedSegments = 0;
  async function prepareDetailed(smd3: Smd3ScenePayload) {
    const sceneEntities = createSceneEntities(smd3);
    load.signal.throwIfAborted();
    const allSegments = sceneEntities.flatMap((entity) => entity.segments);
    const segmentLodBlocks = collectStarMadeLodBlockInstances({
      entities: sceneEntities,
      blockDefinitions,
      registry: lodModelRegistry,
      modelBaseUrl: STARMADE_LOD_MODEL_BASE_URL
    });
    const lodPrototypeResult = await loadStarMadeLodPrototypes(segmentLodBlocks, pendingLodPrototypes);
    const bakeStart = performance.now();
    const nativeOptions = {
      entities: sceneEntities, blockDefinitions, lodBlocks: segmentLodBlocks,
      prototypes: lodPrototypeResult.prototypes, layout, sun: sceneSun
    };
    const pending = prepareNativeBake(nativeOptions,load.signal,{
      cache: coldStartOptions.get('cache') !== '0',
      worker: coldStartOptions.get('worker') === '0' ? undefined :
        () => new Worker(new URL('./bake.worker.ts', import.meta.url), {type:'module'})
    });
    const [result, displayAssets] = await Promise.all([pending, load.acquire(displayManager, 'display')]);
    return {sceneEntities, allSegments, lodPrototypeResult, nativeOptions, bakeStart, displayAssets, ...result};
  }
  async function drawPreview(node: InspectionBlueprintNode, incoming: SegmentDataLike) {
    previewDirty.add(`${node.id}:${incoming.x}:${incoming.y}:${incoming.z}`);
    // The decoder can deliver several segments in the same frame. Keep the
    // first preview immediate and avoid redrawing work the viewer cannot see.
    if (firstVisibleMs !== undefined && performance.now() - lastPreviewDraw < 64) return;
    // Rebuild only the new segment and touching neighbours: remove temporary boundary faces.
    const dirty = node.segments.filter(s => previewDirty.has(`${node.id}:${s.x}:${s.y}:${s.z}`));
    const neighbors = node.segments.slice();
    const candidates = neighbors.filter(s => dirty.some(d => Math.abs(s.x - d.x) + Math.abs(s.y - d.y) + Math.abs(s.z - d.z) <= 32));
    const {texturePack, cubeMaterials} = await assets;
    const [material, transparentMaterial] = cubeMaterials;
    load.signal.throwIfAborted();
    for (const segment of candidates) {
      const key = `${node.id}:${segment.x},${segment.y},${segment.z}`;
      loadingMeshes.get(key)?.forEach(mesh => { loadingRoot.remove(mesh); mesh.geometry.dispose(); });
      const batches = createStarMadeEncodedSegmentGeometryBatches({ segment, neighborSegments: neighbors, blockDefinitions, starMadeAtlasLayout: texturePack.layout });
      const meshes = [new Mesh(batches.opaque, material), new Mesh(batches.blended, transparentMaterial)];
      meshes.forEach(mesh => { mesh.position.set(...node.offset); loadingRoot.add(mesh); });
      loadingMeshes.set(key, meshes);
    }
    for (const segment of dirty) previewDirty.delete(`${node.id}:${segment.x}:${segment.y}:${segment.z}`);
    loadingRoot.position.set(0, 0, 0);
    const bounds = new Box3().setFromObject(loadingRoot), center = bounds.getCenter(new Vector3());
    loadingRoot.position.sub(center);
    camera.position.copy(previewEye); controls.target.set(0, 0, 0); controls.update();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    for (const m of cubeMaterials) {
      updateStarMadeCubeShaderClipPlanes(m, camera.near, camera.far);
      updateStarMadeCubeShaderMVP(m, camera.matrixWorldInverse, camera.projectionMatrix);
      m.uniforms.viewPos.value.copy(camera.position);
    }
    if (firstVisibleMs === undefined) {
      await prepareShaders('preview');
      if (shaderPreparation.textureWarmupEnabled) {
        const textures = new Set([...texturePack.layers.values(), ...(texturePack.normalLayers?.values() ?? []), ...(texturePack.overlay ? [texturePack.overlay] : [])]);
        for (const texture of textures) {
          shaderPreparation.textureSizes.push({ width: texture.image.width, height: texture.image.height });
          loadingStatus.textContent = `Préparation du rendu : ${Math.round(shaderPreparation.textureInitCallsMs.length / textures.size * 100)} %`;
          const start = performance.now();
          renderer.initTexture(texture);
          shaderPreparation.textureInitCallsMs.push(performance.now() - start);
          // Yield without waiting for a refresh after every synchronous upload.
          // This leaves time for incoming segments and model downloads.
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }
    }
    load.signal.throwIfAborted();
    const renderStart = performance.now();
    fastPreview?.dispose();
    renderer.render(scene, camera);
    lastPreviewDraw = performance.now();
    if (firstVisibleMs === undefined) shaderPreparation.firstPreviewRenderCallMs = lastPreviewDraw - renderStart;
    firstVisibleMs ??= performance.now() - loadStart;
    loadingStatus.textContent = `Chargement progressif : ${loadingMeshes.size} segments — éclairage final en préparation`;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }
  // Drain the stream during shader compilation and GPU uploads. One preview
  // owns the renderer at a time. Queue only dirty keys, never extra grids.
  let drawing: Promise<void> | undefined;
  let previewFailure: unknown;
  let previewEnd = 0;
  const detailed = loadStreamingBlueprint(blueprintResponse, load.signal, async (node, incoming) => {
    load.progress('segments', {loaded: ++receivedSegments, total: null});
    prefetchLods({name: node.name, offset: node.offset, segments: [incoming]});
    if (drawing) {
      previewDirty.add(`${node.id}:${incoming.x}:${incoming.y}:${incoming.z}`);
      return;
    }
    drawing = drawPreview(node,incoming).catch(error => { previewFailure = error; }).finally(() => { drawing = undefined; });
  }).then(async smd3 => {
    const prepared = prepareDetailed(smd3);
    const receiveMs = smd3.streaming.totalMs;
    const [result] = await Promise.all([prepared, Promise.resolve(drawing).then(() => { previewEnd = performance.now(); })]);
    if (previewFailure) throw previewFailure;
    return {smd3, receiveMs, ...result};
  });
  const {smd3, receiveMs, sceneEntities, allSegments, lodPrototypeResult, nativeOptions,
    bakeStart, bake, cacheStatus, displayAssets} = await detailed.catch(async error => {
    await drawing;
    loadingStatus.textContent = 'Chargement interrompu ou incomplet';
    throw error;
  }).finally(() => {
    window.clearInterval(heartbeat);
    loadingMeshes.forEach(meshes => meshes.forEach(mesh => mesh.geometry.dispose()));
    scene.remove(loadingRoot);
  });
  (window as unknown as { __STARMADE_STREAMING__: unknown }).__STARMADE_STREAMING__ = {
    ...smd3.streaming, firstVisibleMs, receiveMs, totalMs: previewEnd - loadStart
  };
  const {texturePack, cubeMaterials} = await assets;
  const [material, transparentMaterial] = cubeMaterials;
  const { root: segmentRoot, lighting: isanthBlockLight, inspectHit,
    renderedVertices, renderedIndices, opaqueSegmentMeshCount, transparentSegmentMeshCount,
    totalCulledBlocks, totalLodHiddenBlocks, shadowHasAnimatedAlpha, opaqueSegmentDrawBucketCounts,
    transparentSegmentDrawBucketCounts, segmentMeshCount, lodStats, lodShaderMaterials,
    entityRoots, renderedLodBlockKeys, fineLightTextures, surfaceLight } = buildNativeBlueprint(load,{...nativeOptions, materials: cubeMaterials},bake);
  const bakeMs = performance.now() - bakeStart;
  scene.add(segmentRoot);
  const worldBounds = new Box3().setFromObject(segmentRoot);
  const center = worldBounds.getCenter(new Vector3());
  const size = worldBounds.getSize(new Vector3());
  segmentRoot.position.sub(center);
  const centeredBounds = new Box3().setFromObject(segmentRoot);
  const shadowPipeline = createStarMadeDirectionalShadowPipeline({
    instanceLodShadows: coldStartOptions.get('instanceShadows') !== '0',
    viewCamera: camera,
    lightDirection: sceneSun.direction.clone(),
    mapSize: ISANTH_SHADOW_MAP_SIZE,
    singleChannelDepth: coldStartOptions.get("shadowFormat") !== "rgba" &&
      renderer.extensions.has("EXT_color_buffer_float"),
    strength: ISANTH_SHADOW_STRENGTH,
    sceneBounds: centeredBounds,
    // The blueprint's caster set is fixed and its bounds already include all
    // rendered geometry. A small margin retains PCF coverage at hull boundaries.
    frustumPadding: 0.125,
    cubeTextureLayers: texturePack.layers
  });
  // The final ship and sun are static. Only the alpha-test tile frame can change
  // this depth map. Camera motion and opaque texture animation leave it intact.
  let shadowRevision = 0;
  let previousShadowTile: number | undefined;
  const reuseShadowMap = new URLSearchParams(location.search).get("shadowCache") !== "0";
  load.defer(() => shadowPipeline.renderTarget.dispose());
  renderer.domElement.addEventListener("webglcontextrestored", () => { shadowRevision++; }, {signal: load.signal});
  bindStarMadeDirectionalShadowRoot(shadowPipeline, segmentRoot);
  for (const cubeMaterial of cubeMaterials) {
    shadowPipeline.applyToCubeMaterial(cubeMaterial);
  }
  // Block emission is already represented by vertex lighting. Additional spots are
  // a host extension, not native block emission; keep them explicitly opt-in.
  const experimentalBlockSpots = new URLSearchParams(location.search).get("experimentalBlockSpots") === "1";
  const isanthSpotSources: StarMadeBlockLightSpotSource[] = isanthBlockLight.volume.sources
    .filter((s) => s.active !== false)
    .map((s) => ({
      position: blockLightGridToCenteredWorld(s.position ?? [s.grid[0], 0, s.grid[1]] as const, isanthBlockLight.shift, center),
      color: s.color,
      active: s.active
    }));
  const isanthSceneCenter = [0, 0, 0] as const;
  for (const cubeMaterial of cubeMaterials) {
    applyStarMadeBlockLightSourcesToCubeShaderMaterial(
      cubeMaterial, experimentalBlockSpots ? isanthSpotSources : [], isanthSceneCenter
    );
  }
  shadowPipeline.applyToLodObject3D(segmentRoot);
  // Keep the first draw in the same
  // frame as the receiver so the driver can schedule both passes together.
  const pendingShadow = shaderPreparation.enabled && coldStartOptions.get("shadowPrepare") !== "0"
    ? (async () => {
      const start = performance.now();
      await shadowPipeline.prepare(renderer);
      shaderPreparation.shadowPrepareMs = performance.now() - start;
    })()
    : Promise.resolve();
  const pendingFinalTextures = shaderPreparation.textureWarmupEnabled ? (async () => {
    for (const texture of fineLightTextures) {
      load.signal.throwIfAborted();
      const start = performance.now();
      renderer.initTexture(texture);
      shaderPreparation.faceLightAtlasUploadMs += performance.now() - start;
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  })() : Promise.resolve();
  await Promise.all([pendingShadow, pendingFinalTextures]);
  load.signal.throwIfAborted();
  const displayPanels = sceneEntities.flatMap(entity => attachDisplays(entityRoots.get(entity.name)!, blocksFromSegments(entity.segments), entity.displayTexts ?? [], displayAssets));
  load.defer(() => {
    displayPanels.forEach(panel => panel.dispose());
  });

  window.addEventListener("resize", resize, {signal: load.signal});
  resize();
  await prepareShaders('final');
  loadingStatus.remove();

  let didPublishReadyState = false;
  const readyState: StarMadeSceneReadyState = {
    scene: "isanth-smd3",
    shipCount: 1,
    headerVersion: smd3.headerVersion,
    usedSlots: smd3.usedSlots,
    entities: sceneEntities.length,
    entitySummaries: sceneEntities.map((entity) => ({
      name: entity.name,
      offset: entity.offset,
      segments: entity.segments.length,
      blocks: entity.segments.reduce((total, segment) => total + (segment.blockCount ?? 0), 0)
    })),
    segments: allSegments.length,
    segmentOrigins: allSegments.map((segment) => [segment.x, segment.y, segment.z] as const),
    totalBlocks: allSegments.reduce((total, segment) => total + (segment.blockCount ?? 0), 0),
    cubeBlocks: sceneEntities.reduce(
      (total, entity) =>
        total + entity.segments.reduce(
          (entityTotal, segment) =>
            entityTotal + countCubeMeshedBlocks(entity.name, segment, blockDefinitions, renderedLodBlockKeys),
          0
        ),
      0
    ),
    redCrystalArmorBlocks: allSegments.reduce((total, segment) => total + countBlocksByName(segment, blockDefinitions, /red crystal armor/i), 0),
    lodBlocks: lodStats.instanceCount,
    missingLods: lodPrototypeResult.missing,
    meshes: segmentMeshCount + lodStats.meshCount,
    segmentMeshes: segmentMeshCount,
    opaqueSegmentMeshes: opaqueSegmentMeshCount,
    transparentSegmentMeshes: transparentSegmentMeshCount,
    culledSegmentBlocks: totalCulledBlocks,
    lodHiddenSegmentBlocks: totalLodHiddenBlocks,
    drawPassOrder: ["opaque", "blended", "LOD"],
    opaqueSegmentDrawBucketCounts,
    transparentSegmentDrawBucketCounts,
    opaqueSegmentMaterial: inspectSegmentMaterial(material),
    transparentSegmentMaterial: inspectSegmentMaterial(transparentMaterial),
    lodMeshes: lodStats.meshCount,
    lodVertices: lodStats.vertexCount,
    lodTriangles: lodStats.triangleCount,
    lodTexturedMaterials: lodStats.texturedMaterials,
    lodFallbackMaterials: lodStats.fallbackMaterials,
    lodEmissiveMaterials: lodStats.emissiveMaterials,
    lodTransparentMaterials: 0,
    lodDepthWriteDisabledMaterials: 0,
    lodNormalMappedMaterials: lodStats.normalMappedMaterials,
    lodSpriteStyleBlocks: lodStats.spriteStyleInstances,
    renderedVertices,
    renderedIndices,
    textureLayers: texturePack.layers.size,
    normalTextureLayers: texturePack.normalLayers?.size ?? 0,
    p1: inspectIsanthP1Diagnostics(
      decoderBlocks,
      blockDefinitions,
      sceneEntities,
      texturePack.layers.size,
      texturePack.normalLayers?.size ?? 0
    ),
    sceneSun: inspectIsanthSceneSun(sceneSun),
    blockLight: inspectIsanthBlockLight(isanthBlockLight),
    spotSourceCount: isanthSpotSources.length,
    shadow: inspectIsanthShadow(shadowPipeline),
    bounds: {
      min: vectorTuple(worldBounds.min),
      max: vectorTuple(worldBounds.max),
      size: vectorTuple(size)
    }
  };

  console.log("[StarMade-3D] Isanth SMD3 scene", readyState);
  console.log("[StarMade-3D] Isanth P1 BlockConfig diagnostics", readyState.p1);
  console.log("[StarMade-3D] Isanth shader debug", {
    opaque: readyState.opaqueSegmentMaterial,
    transparent: readyState.transparentSegmentMaterial,
    lod: {
      blocks: readyState.lodBlocks,
      meshes: readyState.lodMeshes,
      spriteStyleBlocks: readyState.lodSpriteStyleBlocks,
      normalMappedMaterials: readyState.lodNormalMappedMaterials,
      emissiveMaterials: readyState.lodEmissiveMaterials,
      transparentMaterials: readyState.lodTransparentMaterials,
      depthWriteDisabledMaterials: readyState.lodDepthWriteDisabledMaterials
    },
    renderedVertices,
    renderedIndices
  });

  const inspection = createViewerInspection(nativeOptions,entityRoots,renderedLodBlockKeys,smd3.entities,() => {
    shadowRevision++;
    viewer.invalidate();
  });
  load.defer(inspection.dispose);
  let mainStart = 0;
  return { inspection, entityRoots, bakeMs, cacheStatus, renderer, controls, camera, signal: load.signal, root: segmentRoot, inspectHit, shadowPipeline, isanthBlockLight, texturePack, surfaceLight, center,
    hasDisplays: displayPanels.length > 0, inspectLighting: surfaceLight.inspect, update: frame, afterRender };

  function frame(seconds: number): void {
    controls.update();
    camera.updateMatrixWorld(true);
    const deltaS = animated ? Math.min(0.55, seconds) : 0;

    for (const cubeMaterial of cubeMaterials) {
      updateStarMadeCubeShaderTime(cubeMaterial, deltaS);
      updateStarMadeCubeShaderClipPlanes(cubeMaterial, camera.near, camera.far);
      updateStarMadeCubeShaderMVP(cubeMaterial, camera.matrixWorldInverse, camera.projectionMatrix);
      cubeMaterial.uniforms.viewPos.value.copy(camera.position);
      updateStarMadeBlockLightSourcesViewSpace(cubeMaterial, camera.matrixWorldInverse);
    }

    for (const lodMaterial of lodShaderMaterials) {
      lodMaterial.uniforms.viewPos.value.copy(camera.position);
    }

    // All passes must observe the same animation frame.
    const shadowStart = performance.now();
    const shadowTile = shadowHasAnimatedAlpha ? transparentMaterial.uniforms.animationTime.value as number : 0;
    if (shadowTile !== previousShadowTile) {
      shadowRevision++;
      previousShadowTile = shadowTile;
    }
    shadowPipeline.render(renderer, reuseShadowMap ? shadowRevision : undefined);
    if (!didPublishReadyState) shaderPreparation.firstFinalShadowCallMs = performance.now() - shadowStart;
    displayPanels.forEach(panel => {panel.updateTime(deltaS);panel.updateVisibility(camera);});
    mainStart = performance.now();
  }

  function afterRender(): void {
    if (!didPublishReadyState) shaderPreparation.firstFinalRenderCallMs = performance.now() - mainStart;

    if (!didPublishReadyState) {
      didPublishReadyState = true;
      performance.mark("native-ready");
      (window as unknown as { __STARMADE_3D_READY__?: StarMadeSceneReadyState }).__STARMADE_3D_READY__ = readyState;
    }
  }

  function resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    fitCameraToBounds(size);
    camera.updateProjectionMatrix();
  }

  function fitCameraToBounds(size: Vector3): void {
    const verticalFov = (camera.fov * Math.PI) / 180;
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
    const distanceForHeight = size.y / (2 * Math.tan(verticalFov / 2));
    const distanceForLength = size.z / (2 * Math.tan(horizontalFov / 2));
    const distance = Math.max(20, distanceForHeight, distanceForLength) * 1.22;

    camera.near = Math.max(0.1, distance / 500);
    camera.far = Math.max(1000, distance + Math.max(size.x, size.y, size.z) * 3);
    camera.position.set(distance, Math.max(12, size.y * 1.8), 0);
    controls.target.set(0, 0, 0);
    controls.maxDistance = Math.max(controls.maxDistance, distance * 4);
    camera.updateProjectionMatrix();
    controls.update();
  }

}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to load ${url}: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as T;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to load ${url}: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

function createBlockDefinitionMap(payload: BlockConfigPayload): ReadonlyMap<number, BlockDefinition> {
  return new Map(blockDefinitionsFromPayload(payload).map((block) => [block.id, block] as const));
}

function blockDefinitionsFromPayload(payload: BlockConfigPayload): readonly BlockDefinition[] {
  if (payload.elementInfo) {
    return payload.elementInfo.map((info) => blockDefinitionFromElementInfo(info));
  }

  return (payload.blocks ?? []).map((block) => blockDefinitionFromConfig(block));
}

function blockConfigPayloadBlockCount(payload: BlockConfigPayload): number {
  return payload.elementInfo?.length ?? payload.blocks?.length ?? 0;
}

function inspectIsanthP1Diagnostics(
  payload: BlockConfigPayload,
  blockDefinitions: ReadonlyMap<number, BlockDefinition>,
  sceneEntities: readonly SceneEntity[],
  textureLayers: number,
  normalTextureLayers: number
): IsanthP1Diagnostic {
  const sceneCounts = collectSceneBlockCounts(sceneEntities);
  const maxAtlasTextureId = textureLayers * 256 - 1;
  let maxBlockTextureId = 0;
  let activationTextureBlocks = 0;
  let extendedTextureBlocks = 0;
  let reactorChamberSpecificBlocks = 0;
  let resourceInjectionBlocks = 0;
  let buildModeOnlyBlocks = 0;
  let rawAnimatedBlocks = 0;
  let textureAnimatedBlocks = 0;
  const invalidTextureIds: IsanthP1TextureIssue[] = [];
  const staticAnimatedBlocks: IsanthP1BlockCount[] = [];
  const sceneStaticAnimatedBlocks: IsanthP1BlockCount[] = [];
  const sceneTextureAnimatedBlocks: IsanthP1BlockCount[] = [];

  for (const block of blockDefinitions.values()) {
    if (block.hasActivationTexture) {
      activationTextureBlocks++;
    }
    if (block.extendedTexture) {
      extendedTextureBlocks++;
    }
    if (block.reactorChamberSpecific) {
      reactorChamberSpecificBlocks++;
    }
    if (block.resourceInjectionIndex > 0) {
      resourceInjectionBlocks++;
    }
    if (block.drawOnlyInBuildMode) {
      buildModeOnlyBlocks++;
    }
    if (block.animated) {
      rawAnimatedBlocks++;
    }
    if (starMadeBlockUsesTextureAnimation(block)) {
      textureAnimatedBlocks++;
    }

    const sceneCount = sceneCounts.get(block.id) ?? 0;
    if (block.animated && !starMadeBlockUsesTextureAnimation(block)) {
      const entry = { id: block.id, name: block.name, count: sceneCount };
      staticAnimatedBlocks.push(entry);

      if (sceneCount > 0) {
        sceneStaticAnimatedBlocks.push(entry);
      }
    } else if (starMadeBlockUsesTextureAnimation(block) && sceneCount > 0) {
      sceneTextureAnimatedBlocks.push({ id: block.id, name: block.name, count: sceneCount });
    }

    for (let side = 0; side < block.textureIds.length; side++) {
      const textureId = block.textureIds[side] ?? 0;
      maxBlockTextureId = Math.max(maxBlockTextureId, Math.abs(textureId));
      addTextureIssueIfInvalid(invalidTextureIds, block, side, textureId, maxAtlasTextureId, "base");

      if (block.hasActivationTexture) {
        const inactiveTextureId = textureId + 1;
        maxBlockTextureId = Math.max(maxBlockTextureId, Math.abs(inactiveTextureId));
        addTextureIssueIfInvalid(invalidTextureIds, block, side, inactiveTextureId, maxAtlasTextureId, "inactive +1");
      }
    }
  }

  return {
    source: payload.source ?? "Decoder BlockConfig; texture animation uses StarMade-3D P1 classifier",
    blockConfigBlocks: blockConfigPayloadBlockCount(payload),
    mappedBlockDefinitions: blockDefinitions.size,
    textureLayers,
    normalTextureLayers,
    maxAtlasTextureId,
    maxBlockTextureId,
    invalidTextureIds,
    activationTextureBlocks,
    extendedTextureBlocks,
    reactorChamberSpecificBlocks,
    resourceInjectionBlocks,
    buildModeOnlyBlocks,
    rawAnimatedBlocks,
    textureAnimatedBlocks,
    staticAnimatedBlocks: staticAnimatedBlocks.sort(sortBlockCountById),
    sceneStaticAnimatedBlocks: sceneStaticAnimatedBlocks.sort(sortBlockCountById),
    sceneTextureAnimatedBlocks: sceneTextureAnimatedBlocks.sort(sortBlockCountById)
  };
}

function addTextureIssueIfInvalid(
  target: IsanthP1TextureIssue[],
  block: BlockDefinition,
  side: number,
  textureId: number,
  maxAtlasTextureId: number,
  reason: string
): void {
  if (textureId < 0 || textureId > maxAtlasTextureId) {
    target.push({
      id: block.id,
      name: block.name,
      side,
      textureId,
      reason
    });
  }
}

function collectSceneBlockCounts(sceneEntities: readonly SceneEntity[]): ReadonlyMap<number, number> {
  const counts = new Map<number, number>();

  for (const entity of sceneEntities) {
    for (const segment of entity.segments) {
      for (const block of segment.blocks) {
        if (!block || block.type === 0) {
          continue;
        }

        counts.set(block.type, (counts.get(block.type) ?? 0) + 1);
      }
    }
  }

  return counts;
}

function sortBlockCountById(a: IsanthP1BlockCount, b: IsanthP1BlockCount): number {
  return a.id - b.id;
}

function createIsanthSceneSun(): IsanthSceneSun {
  return {
    position: ISANTH_PREVIEW_SUN_POSITION.clone(),
    direction: ISANTH_STARMADE_DEFAULT_SUN_DIRECTION.clone(),
    ambient: ISANTH_SCENE_SUN_AMBIENT.clone(),
    diffuse: ISANTH_SCENE_SUN_DIFFUSE.clone(),
    specular: ISANTH_SCENE_SUN_SPECULAR.clone(),
    sourceAmbient: ISANTH_SCENE_SUN_SOURCE_AMBIENT.clone(),
    occlusionFloor: ISANTH_SCENE_SUN_OCCLUSION_FLOOR
  };
}

function inspectIsanthSceneSun(sun: IsanthSceneSun): IsanthSceneSunDiagnostic {
  return {
    model: "Positional preview sun; not a captured native sector light",
    position: vectorTuple(sun.position),
    direction: vectorTuple(sun.direction),
    ambient: vectorTuple(sun.ambient),
    diffuse: vectorTuple(sun.diffuse),
    specular: vectorTuple(sun.specular),
    sourceAmbient: vectorTuple(sun.sourceAmbient),
    occlusionFloor: sun.occlusionFloor
  };
}

function createSceneEntities(smd3: Smd3ScenePayload): readonly SceneEntity[] {
  if (smd3.entities && smd3.entities.length > 0) {
    return smd3.entities.map((entity) => ({
      name: entity.name,
      offset: entity.offset ?? [0, 0, 0],
      segments: entity.segments, displayTexts: entity.displayTexts
    }));
  }

  return [{ name: "root", offset: [0, 0, 0], segments: smd3.segments }];
}

function inspectIsanthBlockLight(blockLight: IsanthBlockLightScene): IsanthBlockLightDiagnostic {
  return {
    volumeSize: blockLight.volume.size,
    occupiedBlocks: blockLight.occupiedBlocks,
    lightSourceBlocks: blockLight.lightSourceBlocks,
    activeLightSourceBlocks: blockLight.activeLightSourceBlocks,
    inactiveLightSourceBlocks: blockLight.inactiveLightSourceBlocks,
    volumeCells: blockLight.volume.cells.length,
    rayCount: blockLight.volume.rayCount,
    rayLength: blockLight.volume.rayLength,
    colorPerm: blockLight.volume.colorPerm,
    lightScale: blockLight.volume.lightScale,
    lightSourceTypes: blockLight.lightSourceTypes
  };
}

function countCubeMeshedBlocks(
  entityName: string,
  segment: SegmentDataLike,
  blockDefinitions: ReadonlyMap<number, BlockDefinition>,
  renderedLodBlockKeys: ReadonlySet<string>
): number {
  let count = 0;

  for (let index = 0; index < segment.blocks.length; index++) {
    const block = segment.blocks[index];

    if (!block || block.type === 0) {
      continue;
    }

    if (!renderedLodBlockKeys.has(starMadeSegmentBlockInstanceKey(entityName, segment, index)) && blockDefinitions.has(block.type)) {
      count++;
    }
  }

  return count;
}

function countBlocksByName(
  segment: SegmentDataLike,
  blockDefinitions: ReadonlyMap<number, BlockDefinition>,
  pattern: RegExp
): number {
  let count = 0;

  for (let index = 0; index < segment.blocks.length; index++) {
    const block = segment.blocks[index];

    if (!block || block.type === 0) {
      continue;
    }

    const blockDefinition = blockDefinitions.get(block.type);

    if (blockDefinition && pattern.test(blockDefinition.name)) {
      count++;
    }
  }

  return count;
}

function inspectSegmentMaterial(material: ShaderMaterial): SegmentMaterialDiagnostic {
  const usesTextureArray = material.fragmentShader.includes("uniform sampler2DArray cTex;");
  const shaderDefines = inspectShaderDefines(material);

  return {
    transparent: material.transparent,
    depthWrite: material.depthWrite,
    doubleSided: material.side !== FrontSide,
    extraAlpha: material.uniforms.extraAlpha?.value ?? 0,
    shaderDefines,
    usesOwnTangent: shaderDefines.includes("owntangent") && material.fragmentShader.includes("mat3(tangentVec, binormalVec, normal)"),
    usesShader4: shaderDefines.includes("shader4") && material.vertexShader.includes("int typeI = int(type);"),
    usesForce130: shaderDefines.includes("force130") && material.fragmentShader.includes("flat in int layer;"),
    usesTextureArray,
    uses2DMainTex: material.fragmentShader.includes("uniform sampler2D mainTex0;"),
    textureArrayColorSpace: usesTextureArray ? inspectTextureColorSpace(material.uniforms.cTex?.value) : null,
    normalTextureArrayColorSpace: usesTextureArray ? inspectTextureColorSpace(material.uniforms.cTexNormal?.value) : null,
    mainTextureColorSpace: inspectTextureColorSpace(material.uniforms.mainTex0?.value),
    normalTextureColorSpace: inspectTextureColorSpace(material.uniforms.normalTex0?.value),
    mainTextureFlipY: inspectTextureFlipY(material.uniforms.mainTex0?.value),
    normalTextureFlipY: inspectTextureFlipY(material.uniforms.normalTex0?.value),
    sunDirectionFromUniform: material.fragmentShader.includes("starMadeLightSources[0].position.xyz - vPos.xyz"),
    hasBlendedDiscard: material.fragmentShader.includes("if(alphMod < 0.01)"),
    finalAlphaFromTexture: material.fragmentShader.includes("lightedColor.a = alphMod;"),
    lightSourceSlots: Array.isArray(material.uniforms.starMadeLightSources?.value)
      ? material.uniforms.starMadeLightSources.value.length
      : 0,
    spotCount: material.uniforms.spotCount?.value ?? 0,
    shadowSplits: material.uniforms.starMadeShadowSplits?.value ?? 0,
    shadowStrength: material.uniforms.starMadeShadowStrength?.value ?? 0
  };
}

function inspectShaderDefines(material: ShaderMaterial): readonly string[] {
  const defines = material.userData.starMadeDefines;

  return Array.isArray(defines) ? defines.map(String) : [];
}

function inspectTextureFlipY(texture: unknown): boolean | null {
  const flipY = (texture as Texture | undefined)?.flipY;

  return typeof flipY === "boolean" ? flipY : null;
}

function inspectTextureColorSpace(texture: unknown): string | null {
  const colorSpace = (texture as Texture | undefined)?.colorSpace;

  if (colorSpace === NoColorSpace) {
    return "NoColorSpace";
  }

  return typeof colorSpace === "string" ? colorSpace : null;
}

function inspectIsanthShadow(pipeline: StarMadeDirectionalShadowPipeline): IsanthShadowDiagnostic {
  return {
    enabled: true,
    model: "single directional StarMade shadow map applied through cube/LOD shadowCoef()",
    mapSize: pipeline.mapSize,
    strength: pipeline.strength,
    bias: pipeline.bias,
    splits: pipeline.shadowParams.splits ?? 0,
    farDistances: vector4Tuple(pipeline.shadowParams.farDistances),
    casterMeshCount: pipeline.casterMeshCount,
    casterTriangleCount: pipeline.casterTriangleCount,
    cameraPosition: [pipeline.camera.position.x, pipeline.camera.position.y, pipeline.camera.position.z] as const,
    cameraTarget: [0, 0, 0] as const
  };
}

function blockLightGridToCenteredWorld(
  position: readonly [number, number, number],
  shift: readonly [number, number, number],
  center: Vector3
): readonly [number, number, number] {
  return [
    position[0] - shift[0] - center.x,
    position[1] - shift[1] - center.y,
    position[2] - shift[2] - center.z
  ];
}

function vectorTuple(vector: Vector3): readonly [number, number, number] {
  return [round3(vector.x), round3(vector.y), round3(vector.z)];
}

function vector4Tuple(vector: { readonly x: number; readonly y: number; readonly z: number; readonly w: number } | undefined): readonly [number, number, number, number] {
  return vector ? [round3(vector.x), round3(vector.y), round3(vector.z), round3(vector.w)] : [0, 0, 0, 0];
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
