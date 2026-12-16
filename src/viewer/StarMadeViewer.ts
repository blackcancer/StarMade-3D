import { Box3, Frustum, Matrix4, Mesh, Vector3, type Object3D, type OrthographicCamera, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { prepareNativeBake, type BakeOptions } from './bakeCache.js';
import { createNativeViewerScene } from './buildNativeBlueprint.js';
import { createStarMadeBlueprintLodScene, type StarMadeBlueprintLodSceneData } from './createBlueprintLodScene.js';
import { frameInspectionBounds } from '../inspection/spatial.js';
import type { InspectionResourceManager, AssetProgress } from '../inspection/resources.js';
import type { StarMadeVec3, StarMadeLightingReport } from '../starmade/blockLighting.js';

export interface ViewerLoad {
  readonly signal: AbortSignal;
  progress(phase: string, value: AssetProgress): void;
  acquire<T>(manager: InspectionResourceManager<T>, key: string): Promise<T>;
  defer(cleanup: () => void): void;
}

export interface ViewerBlueprint {
  root: Object3D;
  /** Called before the main render. */
  update?(seconds: number): void;
  afterRender?(): void;
  inspectLighting?(position: StarMadeVec3, normal: StarMadeVec3, cell: StarMadeVec3): StarMadeLightingReport;
}

type Camera = PerspectiveCamera | OrthographicCamera;
export interface StarMadeViewerOptions {
  scene: Scene;
  camera: Camera;
  renderer: WebGLRenderer;
  target: Vector3;
  /** Tight color-pass culling for native, undisplaced segment meshes. */
  cullSegments?: boolean;
  /** Optional scheduler for hosts that own the frame clock. */
  clock?: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>;
  onProgress?(phase: string, value: AssetProgress): void;
}

/** One active blueprint. New loads supersede pending work and commit only on success. */
export class StarMadeViewer {
  private pending?: AbortController;
  private active?: { ship: ViewerBlueprint; controller: AbortController };
  private frameId?: number;
  private lastTime?: number;
  private flight?: (time: number) => boolean;
  private history: string[] = [];
  private continuous = false;
  private disposed = false;
  private readonly clock: NonNullable<StarMadeViewerOptions['clock']>;

  constructor(private readonly options: StarMadeViewerOptions) {
    this.clock = options.clock ?? window;
  }

  loadNative(options: Omit<Parameters<typeof createNativeViewerScene>[1], 'camera' | 'renderer'>,
    acceleration?: BakeOptions) {
    const { camera, renderer } = this.options;
    return this.loadBlueprint(async load => {
      const prepared = acceleration && await prepareNativeBake({...options,layout:options.textures.layout},load.signal,acceleration);
      return createNativeViewerScene(load, {...options,camera,renderer},prepared?.bake);
    });
  }

  loadPreview(data: StarMadeBlueprintLodSceneData) {
    return this.loadBlueprint(async load => {
      const preview = createStarMadeBlueprintLodScene(data);
      load.defer(preview.dispose);
      return { root: preview.root, update: () => preview.update(this.options.camera) };
    });
  }

  async loadBlueprint<T extends ViewerBlueprint>(build: (load: ViewerLoad) => Promise<T>): Promise<T> {
    if (this.disposed) throw new Error('Viewer disposed');
    this.cancel();
    const controller = new AbortController();
    this.pending = controller;
    const signal = controller.signal;
    const progress: ViewerLoad['progress'] = (phase, value) => {
      if (!signal.aborted) this.options.onProgress?.(phase, value);
    };
    const defer = (cleanup: () => void) => {
      if (signal.aborted) cleanup();
      else signal.addEventListener('abort', cleanup, { once: true });
    };
    try {
      const ship = await build({
        signal, progress, defer,
        acquire: (manager, key) => {
          return manager.acquire(key, { signal, progress: value => progress(key, value) }).value;
        }
      });
      signal.throwIfAborted();
      this.pending = undefined;
      if (ship.root.parent !== this.options.scene) this.options.scene.add(ship.root);
      defer(() => ship.root.removeFromParent());
      this.active?.controller.abort();
      this.active = { ship, controller };
      this.history.length = 0;
      this.flight = undefined;
      this.lastTime = undefined;
      this.invalidate();
      return ship;
    } catch (error) {
      if (this.pending === controller) this.pending = undefined;
      controller.abort();
      throw error;
    }
  }

  cancel(): void {
    this.pending?.abort();
  }

  inspectLighting(position: StarMadeVec3, normal: StarMadeVec3, cell: StarMadeVec3) {
    return this.active?.ship.inspectLighting?.(position, normal, cell);
  }

  focus(ship: ViewerBlueprint): void {
    const { camera, target } = this.options;
    this.flight = undefined;
    target.copy(frameInspectionBounds(camera, new Box3().setFromObject(ship.root)));
    this.invalidate();
  }

  /** Smooth focus with bounded camera history. Use duration 0 for reduced motion. */
  focusBounds(bounds: Box3, duration = 320, direction = this.options.camera.position.clone().sub(this.options.target)) {
    if (!Number.isFinite(duration) || duration < 0) throw Error('Invalid focus duration');
    const { camera, target } = this.options;
    const destination = camera.clone();
    const end = frameInspectionBounds(destination,bounds,direction);
    this.history.push(this.saveView('navigation',null));
    if (this.history.length > 32) this.history.shift();
    const from = camera.position.clone(), start = target.clone();
    const zoom = camera.zoom;
    const endZoom = 'fov' in camera ? zoom : (camera.top-camera.bottom)/((destination as OrthographicCamera).top-(destination as OrthographicCamera).bottom);
    let began: number | undefined;
    this.flight = time => {
      began ??= time;
      const t = duration ? Math.min(1,(time-began)/duration) : 1;
      const mix = t*t*(3-2*t);
      target.lerpVectors(start,end,mix);
      camera.position.lerpVectors(from,destination.position,mix);
      camera.zoom = zoom+(endZoom-zoom)*mix;
      camera.near = Math.min(camera.near,destination.near);
      camera.far = Math.max(camera.far,destination.far);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      return t < 1;
    };
    this.invalidate();
  }

  cancelFocus() { this.flight = undefined; }

  back() {
    const view = this.history.pop();
    if (view) this.restoreView(view,'navigation');
    return Boolean(view);
  }

  /** Host state is JSON data such as selections, filters and cuts. */
  saveView(documentId: string, state: unknown): string {
    const { camera, target } = this.options;
    const lens = 'fov' in camera
      ? [camera.fov] : [camera.left, camera.right, camera.top, camera.bottom];
    return JSON.stringify({ version: 1, documentId, state, type: camera.type,
      position: camera.position.toArray(), rotation: camera.quaternion.toArray(), up: camera.up.toArray(),
      target: target.toArray(), clip: [camera.near, camera.far, camera.zoom], lens });
  }

  restoreView(serialized: string, documentId: string): unknown {
    const view = JSON.parse(serialized);
    const { camera, target } = this.options;
    const valid = (values: unknown, length: number) =>
      Array.isArray(values) && values.length === length && values.every(Number.isFinite);
    if (view.version !== 1 || view.documentId !== documentId || view.type !== camera.type ||
        !valid(view.position, 3) || !valid(view.rotation, 4) || !valid(view.up, 3) ||
        !valid(view.target, 3) || !valid(view.clip, 3) || !valid(view.lens, 'fov' in camera ? 1 : 4) ||
        view.clip[1] <= view.clip[0] || view.clip[2] <= 0) throw new Error('Invalid or incompatible view');
    const invalidLens = 'fov' in camera
      ? view.clip[0] <= 0 || view.lens[0] <= 0 || view.lens[0] >= 180
      : view.lens[0] === view.lens[1] || view.lens[2] === view.lens[3];
    if (invalidLens || Math.abs(Math.hypot(...view.rotation) - 1) > 1e-5 || Math.hypot(...view.up) === 0) {
      throw new Error('Degenerate view');
    }
    this.cancelFocus();
    camera.position.fromArray(view.position);
    camera.quaternion.fromArray(view.rotation);
    camera.up.fromArray(view.up);
    target.fromArray(view.target);
    [camera.near, camera.far, camera.zoom] = view.clip;
    if ('fov' in camera) camera.fov = view.lens[0];
    else [camera.left, camera.right, camera.top, camera.bottom] = view.lens;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.invalidate();
    return view.state;
  }

  setAnimated(enabled: boolean): void {
    this.continuous = enabled;
    this.lastTime = undefined;
    this.invalidate();
  }

  readonly invalidate = (): void => {
    if (this.disposed || this.frameId !== undefined) return;
    this.frameId = this.clock.requestAnimationFrame(time => {
      this.frameId = undefined;
      const { camera, renderer, scene } = this.options;
      const seconds = this.lastTime === undefined ? 0 : (time - this.lastTime) / 1000;
      this.lastTime = time;
      if (this.flight) {
        if (this.flight(time)) this.invalidate();
        else this.flight = undefined;
      }
      this.active?.ship.update?.(seconds);
      if (this.options.cullSegments) renderVisibleSegments(renderer, scene, camera);
      else renderer.render(scene, camera);
      this.active?.ship.afterRender?.();
      if (this.continuous) this.invalidate();
    });
  };

  dispose(): void {
    this.disposed = true;
    this.flight = undefined;
    this.history.length = 0;
    this.cancel();
    this.active?.controller.abort();
    this.active = undefined;
    if (this.frameId !== undefined) this.clock.cancelAnimationFrame(this.frameId);
    this.frameId = undefined;
  }
}

/** The shadow pass runs before this test. Never remove off-screen occluders from it. */
function renderVisibleSegments(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
  scene.updateMatrixWorld();
  camera.updateWorldMatrix(true, false);
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const box = new Box3();
  const hidden: Mesh[] = [];
  scene.traverseVisible(mesh => {
    if (!(mesh instanceof Mesh) || !mesh.userData.starMadeGridOrigin || !mesh.geometry.boundingBox) return;
    box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld).expandByScalar(0.5);
    if (!frustum.intersectsBox(box)) {
      mesh.visible = false;
      hidden.push(mesh);
    }
  });
  try { renderer.render(scene, camera); }
  finally { for (const mesh of hidden) mesh.visible = true; }
}
