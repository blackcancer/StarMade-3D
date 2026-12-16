import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BlockConfig, SMToolConfig, Smd3OrientationContext, readIcoSideNormals,
  GeometryPool, GeometrySelection, SegmentCache, streamGeometry, captureGeometry, diffGeometry, applyGeometry,
  type GeometryRevision, type GeometryTarget, type GeometryOptions, type GeometryUpdate
} from 'starmade-decoder';
import { segmentFromStarMadeWords, type StarMadeStreamedSegment } from '../inspection/streaming.js';

/** Load once per installation revision. Reuse the same catalogue for meshes and SMD3 migration. */
export function loadStarMadeGeometryResources(starmadeDir: string) {
  const config = SMToolConfig.fromData({ starmadeDir, worldDir: 'world0' });
  const catalogue = BlockConfig.loadWithHistory(config);
  const vectors = resolve(starmadeDir, 'data/IcoVectors.bin');
  const segmentOptions = {
    orientationContext: Smd3OrientationContext.fromCatalogue(catalogue),
    sideNormals: existsSync(vectors) ? readIcoSideNormals(readFileSync(vectors)) : undefined
  };
  return { catalogue, segmentOptions };
}

type Point = { x: number; y: number; z: number };

/** One per stream. Coordinates are in blueprint space, before the viewer's centering transform. */
export class GeometryView {
  readonly selection = new GeometrySelection();
  readonly offsets = new Map<string, Point>();

  focus(camera: Point, radius = Infinity) {
    // Replace the function so Decoder re-ranks pending work on camera moves.
    this.selection.priority = ({ origin, slot, entityPath }: GeometryTarget) => {
      if (!origin) return 0;
      const offset = this.offsets.get(entityPath) ?? { x: 0, y: 0, z: 0 };
      const width = slot === undefined ? 512 : 32;
      const distance = (axis: keyof Point) => {
        const d = camera[axis] - origin[axis] - offset[axis];
        return Math.max(0, -d, d - width);
      };
      const d = Math.hypot(distance('x'), distance('y'), distance('z'));
      return d > radius ? false : -d;
    };
  }
}

type Request = Pick<GeometryOptions, 'signal' | 'onProgress' | 'segmentOptions'> & { view?: GeometryView; parallel?: boolean };

/** A single writer per cache directory. Busy workers never block another viewer. */
export class BlueprintGeometryHost {
  readonly cache: SegmentCache;
  private readonly pool: GeometryPool;
  private busy = false;

  constructor(directory: string, workers = 2, memoryBytes = 32 * 1024 ** 2, diskBytes = 256 * 1024 ** 2) {
    this.cache = new SegmentCache({ directory, memoryBytes, diskBytes });
    this.pool = new GeometryPool(workers);
  }

  async *stream(source: string, { view, signal, parallel, onProgress, segmentOptions }: Request = {}) {
    const pool = parallel && !this.busy ? this.pool : undefined;
    if (pool) this.busy = true;
    try {
      for await (const event of streamGeometry(source, {
        pool, cache: this.cache, signal, onProgress, segmentOptions, selection: view?.selection,
        workingBytes: this.pool.size * 524288
      })) {
        if (event.kind === 'entity') view?.offsets.set(event.path, event.worldOffset);
        yield event;
      }
    } finally {
      if (pool) this.busy = false;
    }
  }

  /** Keep the sender's revision immutable. Only acknowledged receivers can use deltas. */
  async refresh(source: string, previous: GeometryRevision | null, receiverId: string | null, request?: Request) {
    const revision = await captureGeometry(resolve(source), this.stream(source, request));
    return { revision, update: diffGeometry(receiverId === null ? null : previous, revision, receiverId ?? undefined) };
  }

  close() { return this.pool.close(); }
}

export interface InspectionRevision {
  readonly revision: GeometryRevision;
  readonly segments: ReadonlyMap<string, StarMadeStreamedSegment>;
}

/** Reuse unchanged sparse grids. A null result requires a full sender snapshot. */
export function applyInspectionUpdate(current: InspectionRevision | null, update: GeometryUpdate): InspectionRevision | null {
  const revision = applyGeometry(current?.revision ?? null, update);
  if (!revision) return null;
  const segments = new Map<string, StarMadeStreamedSegment>();
  for (const [key, grid] of revision.segments) {
    const prior = current?.revision.segments.get(key) === grid ? current.segments.get(key) : undefined;
    segments.set(key, prior ?? segmentFromStarMadeWords(grid));
  }
  return { revision, segments };
}
