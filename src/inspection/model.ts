import { segmentKey, segmentBlockIndex, segmentBlockPosition, type SegmentBlockDataLike, type SegmentDataLike } from '../starmade/segmentData.js';

export type BlockPosition = readonly [number, number, number];
export interface BlockReference { readonly entityId: string; readonly position: BlockPosition }
export interface InspectionBlock { readonly position: BlockPosition; readonly state: SegmentBlockDataLike }
export interface ResolvedBlock { readonly ref: BlockReference; readonly state: SegmentBlockDataLike }
export interface InspectionEntity {
  readonly id: string;
  readonly parentId?: string;
  /** Column-major affine local-to-parent matrix. Default identity. Block centres use origin + index - 16. */
  readonly transform?: readonly number[];
  readonly blocks: readonly InspectionBlock[];
}
export type InspectionChange =
  | { readonly kind: 'block'; readonly ref: BlockReference; readonly state: SegmentBlockDataLike | null }
  | { readonly kind: 'entity'; readonly entity: InspectionEntity }
  | { readonly kind: 'remove'; readonly entityId: string };
export const INSPECTION_IDENTITY: readonly number[] = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function coordinate(position: BlockPosition): void {
  if (position.length !== 3 || !position.every(Number.isSafeInteger)) throw new Error('Invalid block coordinate');
}
export function blockReferenceKey(ref: BlockReference): string {
  coordinate(ref.position);
  if (!ref.entityId) throw new Error('Empty entity identity');
  return JSON.stringify([ref.entityId, ...ref.position]);
}
// Only reuse objects frozen here. A caller's shallow freeze cannot guarantee ownership.
const ownedBlocks = new WeakSet<InspectionBlock>();
const entityCells = new WeakMap<InspectionEntity, ReadonlyMap<string, ResolvedBlock>>();

function snapshotBlock(block: InspectionBlock): InspectionBlock {
  if (ownedBlocks.has(block)) return block;
  coordinate(block.position);
  const s = block.state;
  if (![s.type, s.hp, s.orientation, s.extra ?? 0].every(v => Number.isSafeInteger(v) && v >= 0) || typeof s.active !== 'boolean') throw new Error('Invalid raw block state');
  const frozen = Object.freeze({ position: Object.freeze([...block.position]) as BlockPosition, state: Object.freeze({ ...s }) });
  ownedBlocks.add(frozen);
  return frozen;
}
function snapshotEntity(entity: InspectionEntity): InspectionEntity {
  if (entityCells.has(entity)) return entity;
  if (!entity.id) throw new Error('Empty entity identity');
  const transform = entity.transform ?? INSPECTION_IDENTITY;
  if (transform.length !== 16 || !transform.every(Number.isFinite) || transform[3] !== 0 || transform[7] !== 0 || transform[11] !== 0 || transform[15] !== 1) throw new Error('Invalid affine transform');
  const cells = new Map<string, ResolvedBlock>();
  const blocks: InspectionBlock[] = [];
  for (const input of entity.blocks) {
    const block = snapshotBlock(input);
    if (!block.state.type) continue;
    const key = segmentKey(...block.position);
    if (cells.has(key)) throw new Error('Duplicate block coordinate');
    const ref = Object.freeze({ entityId: entity.id, position: block.position });
    cells.set(key, Object.freeze({ ref, state: block.state }));
    blocks.push(block);
  }
  const frozen = Object.freeze({ id: entity.id, parentId: entity.parentId, transform: Object.freeze([...transform]), blocks: Object.freeze(blocks) });
  entityCells.set(frozen, cells);
  return frozen;
}

/** Immutable logical snapshot. Hosts own persistence, commands and undo/redo. */
export class InspectionDocument {
  readonly entities: readonly InspectionEntity[];
  private readonly byId: ReadonlyMap<string, InspectionEntity>;
  constructor(readonly id: string, readonly revision: number, entities: readonly InspectionEntity[]) {
    if (!id || !Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid document identity/revision');
    this.entities = Object.freeze(entities.map(snapshotEntity));
    const byId = new Map(this.entities.map(e => [e.id, e]));
    if (byId.size !== entities.length) throw new Error('Duplicate entity identity');
    for (const entity of this.entities) {
      let current: InspectionEntity | undefined = entity;
      const visited = new Set<string>();
      while (current) {
        if (visited.has(current.id)) throw new Error('Cycle in entity hierarchy');
        visited.add(current.id);
        if (current.parentId !== undefined && !byId.has(current.parentId)) throw new Error('Missing parent entity');
        current = byId.get(current.parentId!);
      }
    }
    this.byId = byId;
    Object.freeze(this);
  }
  entity(id: string): InspectionEntity | undefined { return this.byId.get(id); }
  resolve(ref: BlockReference): ResolvedBlock | undefined {
    coordinate(ref.position);
    if (!ref.entityId) throw new Error('Empty entity identity');
    const entity = this.byId.get(ref.entityId);
    return entity && entityCells.get(entity)!.get(segmentKey(...ref.position));
  }
  query(predicate?: (block: ResolvedBlock) => boolean): readonly ResolvedBlock[] {
    const result: ResolvedBlock[] = [];
    for (const entity of this.entities) {
      for (const cell of entityCells.get(entity)!.values()) result.push(cell);
    }
    return predicate ? result.filter(predicate) : result;
  }
  apply(expectedRevision: number, changes: readonly InspectionChange[]): InspectionDocument {
    if (expectedRevision !== this.revision) throw new Error('Stale document revision');
    const entities = new Map(this.byId);
    const pending = new Map<string, Map<string, Extract<InspectionChange, { kind: 'block' }>>>();
    for (const change of changes) {
      if (change.kind === 'entity') {
        pending.delete(change.entity.id);
        entities.set(change.entity.id, change.entity);
      } else if (change.kind === 'remove') {
        pending.delete(change.entityId);
        if (!entities.delete(change.entityId)) throw new Error('Unknown entity');
      } else {
        const { entityId, position } = change.ref;
        if (!entities.has(entityId)) throw new Error('Unknown entity');
        coordinate(position);
        let edits = pending.get(entityId);
        if (!edits) pending.set(entityId, edits = new Map());
        const key = segmentKey(...position);
        // Sequential replacement moves the last write to the end of the entity.
        edits.delete(key);
        edits.set(key, change);
      }
    }
    for (const [id, edits] of pending) {
      const entity = entities.get(id)!;
      const blocks = entity.blocks.filter(b => !edits.has(segmentKey(...b.position)));
      for (const { ref, state } of edits.values()) {
        if (state !== null) blocks.push({ position: ref.position, state });
      }
      entities.set(id, { ...entity, blocks });
    }
    return new InspectionDocument(this.id, this.revision + 1, [...entities.values()]);
  }
}

/** Decoder-compatible segment adapter; unknown types and reserved raw fields are retained. */
export function blocksFromSegments(segments: readonly SegmentDataLike[]): InspectionBlock[] {
  const result: InspectionBlock[] = [];
  const origins = new Set<string>();
  for (const segment of segments) {
    const origin = [segment.x, segment.y, segment.z];
    if (!origin.every(v => Number.isSafeInteger(v) && v % 32 === 0)) throw new Error('Invalid segment origin');
    if (segment.blocks.length > 32768) throw new Error('Invalid segment length');
    const key = origin.join(',');
    if (origins.has(key)) throw new Error('Duplicate segment origin');
    origins.add(key);
    segment.blocks.forEach((state, index) => {
      if (state.type === 0) return;
      const { x, y, z } = segmentBlockPosition(index);
      result.push(snapshotBlock({ position: [segment.x + x - 16, segment.y + y - 16, segment.z + z - 16], state }));
    });
  }
  return result;
}
export function segmentsFromBlocks(blocks: readonly InspectionBlock[]): SegmentDataLike[] {
  const segments = new Map<string, { x: number; y: number; z: number; blocks: SegmentBlockDataLike[] }>();
  for (const input of blocks) {
    const block = snapshotBlock(input);
    const [x, y, z] = block.position;
    const ox = Math.floor((x + 16) / 32) * 32;
    const oy = Math.floor((y + 16) / 32) * 32;
    const oz = Math.floor((z + 16) / 32) * 32;
    const key = segmentKey(ox, oy, oz);
    let segment = segments.get(key);
    if (!segment) {
      segment = { x: ox, y: oy, z: oz, blocks: Array(32768).fill(Object.freeze({ type: 0, hp: 0, orientation: 0, active: false })) };
      segments.set(key, segment);
    }
    segment.blocks[segmentBlockIndex(x - ox + 16, y - oy + 16, z - oz + 16)] = block.state;
  }
  return [...segments.values()];
}
