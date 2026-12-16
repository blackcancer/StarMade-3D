import { describe, expect, it } from "vitest";
import {
  computeStarMadeBlockLightSurface,
  computeStarMadeBlockLightVolume,
  computeStarMadeLodBlockLight,
  computeStarMadeLodBlockLightFromSideData,
  computeStarMadeLodBlockLightFromVolume,
  createStarMadeBlockLightSolidFromBlock,
  createStarMadeLodSideDataFromVolume,
  createStarMadeOcclusionSample,
  createStarMadeSurfaceLightSampler,
  getStarMadeBlockLightFaceLight,
  getStarMadeBlockLightFaceLightDirection,
  getStarMadeBlockLightFaceVertexLight,
  getStarMadeBlockLightVolumeCell,
  getStarMadeBlockLightShapeFaceVertexLight,
  getStarMadeBlockLightSurfaceCell,
  getStarMadeBlockLightSurfaceTopAverageLight,
  getStarMadeBlockLightSurfaceVertexLight,
  getStarMadeBlockLightVertexLight,
  starMadeBlockLightTraitsFromBlock,
  starMadeSlabVisibilityBlockerSide,
  type StarMadeBlockLightShapeFace,
  type StarMadeBlockLightSolid,
  type StarMadeBlockLightVolume,
  type StarMadeBlockLightVolumeCell,
  type StarMadeGridPoint3,
  type StarMadeRgb
} from "../src/starmade/blockLighting";

const center: StarMadeGridPoint3 = [2, 2, 2];
const add = (a: StarMadeGridPoint3, b: StarMadeGridPoint3): StarMadeGridPoint3 =>
  [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vertexAt = (relative: StarMadeGridPoint3): StarMadeGridPoint3 =>
  [center[0] * 2 + relative[0], center[1] * 2 + relative[1], center[2] * 2 + relative[2]];

function cell(position: StarMadeGridPoint3, gather: StarMadeRgb): StarMadeBlockLightVolumeCell {
  return {
    position, gather, lightDirection: [0, 1, 0], occlusion: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
    sideLights: [], sideLightDirections: []
  };
}

function volume(solids: readonly StarMadeBlockLightSolid[], cells: readonly StarMadeBlockLightVolumeCell[] = []): StarMadeBlockLightVolume {
  return { size: [8, 8, 8], rayCount: 128, rayLength: 22, colorPerm: 31, lightScale: 1.28, sources: [], solids, cells };
}

function face(overrides: Partial<StarMadeBlockLightShapeFace> = {}): StarMadeBlockLightShapeFace {
  return {
    sourceSide: 2, lightSide: 2, drawBucket: 2, normal: [0, 1, 0],
    vertices: [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],
    surface: true, fullAxisSide: 2, ...overrides
  };
}

describe("block light sampling at boundaries", () => {
  it("keeps source-only cells distinct across volumes and packed coordinate boundaries", () => {
    const near = cell([-65536,1,1], [.25,0,0]);
    const far = cell([65536,1,1], [0,0,.75]);
    const source: StarMadeBlockLightVolume = {
      ...volume([], [near, far]), sources: [{grid:[65536,0], color:[0,0,1,1]}]
    };
    expect(getStarMadeBlockLightFaceLight(source, [65536,1,0], 0)).toEqual([0,0,.75,.5]);
    expect(getStarMadeBlockLightFaceLight(source, [-65536,1,0], 0)).toBeNull();
    expect(getStarMadeBlockLightVolumeCell(source, near.position)).toBe(near);
    expect(getStarMadeBlockLightFaceLight({...source, sources:[]}, [65536,1,0], 0)).toBeNull();
  });

  it("reflects blue from a lit wall onto a surface facing away from the lamp, without leaking through blockers", () => {
    const target = [2, 2, 2] as const;
    const point = [2, 2, 2.45] as const;
    const normal = [0, 0, 1] as const;
    const wall = { position: [2, 2, 4] as const };
    const lamp = { grid: [3, 2] as const, position: [3.4, 2, 2.2] as const, color: [0, .6, 1, 1] as const };
    const scene = (obstacle?: StarMadeBlockLightSolid) => computeStarMadeBlockLightVolume({
      size: [10, 10, 10], rayCount: 1, rayLength: 3,
      sources: [lamp], solids: [wall, ...(obstacle ? [obstacle] : [])]
    });
    const direct = createStarMadeSurfaceLightSampler(scene());
    expect(direct(point, normal, target)).toEqual([0, 0, 0]);
    const withBounce = (obstacle?: StarMadeBlockLightSolid) => createStarMadeSurfaceLightSampler(scene(obstacle), { bounceAlbedo: 0.65 });
    const sampler = withBounce();
    expect(sampler.direct(point, normal, target)).toEqual(direct(point, normal, target));
    expect(sampler([40,40,40],normal,[40,40,40])).toEqual([0,0,0]);
    const blue = sampler(point, normal, target);
    const report = withBounce().inspect(point, normal, target);
    expect(report.indirect).toEqual(blue);
    expect(report.direct).toEqual([0,0,0]);
    expect(report.rays.some(ray => ray.kind === 'bounce')).toBe(true);
    expect(blue[0]).toBe(0);
    expect(blue[2]).toBeGreaterThan(.005);
    expect(blue[1]).toBeCloseTo(blue[2] * .6);
    const solid: StarMadeBlockLightSolid = { position: [2, 2, 3], occlusionTriangles: [
      [[-.4, -.4, 0], [.4, -.4, 0], [0, .4, 0]]
    ] };
    expect(withBounce(solid).inspect(point, normal, target).rays.some(ray => ray.blocker?.[2] === 3)).toBe(true);
    expect(withBounce(solid)(point, normal, target)).toEqual([0, 0, 0]);
  });

  it("samples exposed slab triangles and skips transmissive, emissive and distant reflecting cells", () => {
    const reflect = createStarMadeBlockLightSolidFromBlock({blockStyle: 2, slab:0, transparent:false,
      lightSource:false, lodShape:"", lodShapeStyle:0}, {position: [2,2,4]});
    const litScene = computeStarMadeBlockLightVolume({size: [20,10,10], rayCount: 1, rayLength: 3,
      sources: [{grid:[2,2], position:[2,2,2], color:[0,0,1,1]}, {
        grid:[2,3], position:[2,2,3], color:[0,0,0,0]
      }],
      solids: [reflect, {position:[2,2,2]}, {position:[1,2,3], rayPassable: true}, {position:[15,2,2]}]});
    const sample = createStarMadeSurfaceLightSampler(litScene, {bounceAlbedo: 1});
    expect(sample([2.2,2.1,2.8], [0,0,1], [2,2,3])[2]).toBeGreaterThan(0);
    expect(sample([2.2,2.1,1.3], [0,0,-1], [2,2,1])).toEqual([0,0,0]);
    expect(createStarMadeSurfaceLightSampler(volume([reflect]), {bounceAlbedo: 1})([2,2,3], [0,0,1], [2,2,3])).toEqual([0,0,0]);
  });

  it("projects alternating blue stripes behind a grate and stops light at an opaque slab", () => {
    const make = (solids: readonly StarMadeBlockLightSolid[], area = false) => createStarMadeSurfaceLightSampler(computeStarMadeBlockLightVolume({
      size: [8,8,8], rayCount: 1, rayLength: 3,
      sources: [{grid:[2,2], position:[2,2,2],color:[0,1,1,1]}], solids
    }), area ? { emissionPoints: () => [[0,0,0],[0,0,.4]] } : {});
    const grate: StarMadeBlockLightSolid = {position:[3,2,2], occlusionTriangles: [
      [[0,-.5,-.05],[0,.5,-.05],[0,.5,.05]], [[0,-.5,-.05],[0,.5,.05],[0,-.5,.05]]
    ]};
    const sample = make([grate]);
    const receive = (sampler: typeof sample, z: number) => sampler([4,2,z], [-1,0,0], [4,2,2])[2];
    expect(sample.inspect([4,2,2],[-1,0,0],[4,2,2]).rays[0].blocker).toEqual([3,2,2]);
    const through = sample.inspect([4,2,2.35],[-1,0,0],[4,2,2]);
    expect(through.direct).toEqual(through.total);
    expect(through.rays[0].contribution[2]).toBeGreaterThan(.1);
    expect(make([{position:[3,2,2]}]).inspect([4,2,2],[-1,0,0],[4,2,2]).rays[0].blocker).toEqual([3,2,2]);
    expect(receive(sample, 2)).toBe(0);
    expect(receive(make([grate], true), 2)).toBeCloseTo(.13, 1);
    expect(receive(sample, 2.35)).toBeGreaterThan(.1);
    expect(receive(sample, 1.65)).toBeGreaterThan(.1);
    expect(sample([5.5, 5.5, 5.5], [-1,0,0], [5,5,5])).toEqual([0,0,0]);
    const slab = createStarMadeBlockLightSolidFromBlock({blockStyle:0, slab:2, transparent:false,
      lightSource:false, lodShape:"", lodShapeStyle:0}, {position:[3,2,2],orientation:4});
    expect(receive(make([slab]), 2.35)).toBe(0);
    expect(receive(make([slab], true), 2.35)).toBe(0);
  });

  it("walks vertical rays through a multi-bar mesh without filling its gaps", () => {
    const bars = Array.from({length: 4}, (_, i) => {
      const z = i * .2 - .35;
      const a = [-.07,0,z] as const, b = [.07,0,z] as const;
      const c = [.07,0,z + .12] as const, d = [-.07,0,z + .12] as const;
      return [[a,b,c], [a,c,d]] as const;
    }).flat();
    const cast = (z: number) => createStarMadeSurfaceLightSampler(computeStarMadeBlockLightVolume({
      size: [8,8,8], rayCount: 1, rayLength: 3,
      sources: [{grid:[2,2], position:[2,4,2 + z],color:[0,1,1,1]}],
      solids: [{position:[2,3,2], occlusionTriangles:bars}]
    }))([2,2,2 + z], [0,1,0], [2,2,2])[2];
    expect(cast(-.3)).toBe(0);
    expect(cast(-.19)).toBeGreaterThan(.1);
  });

  it("lights exposed model vertices and shadows the vertices screened by grate bars", () => {
    // At x=2 the center ray crosses a bar. A second ray enters the opening
    // at z≈2.46 and reaches the very same blue emitter.
    const sample = createStarMadeSurfaceLightSampler(computeStarMadeBlockLightVolume({
      size: [10, 10, 10], rayCount: 1, rayLength: 3,
      sources: [{ grid: [3, 2], position: [3, 2, 2], color: [0, .6, 1, 1] }],
      solids: [{ position: [1, 2, 2] }, { position: [2, 2, 2], occlusionTriangles: [
        [[0, -.5, -.1], [0, .5, -.1], [0, 0, .1]]
      ] }]
    }));
    expect(sample([1.5, 2, 2], [1, 0, 0], [1, 2, 2])).toEqual([0, 0, 0]);
    const blue = sample([1.5, 2, 2.45], [1, 0, 0], [1, 2, 2]);
    expect(blue[2]).toBeGreaterThan(.1);
    expect(blue[1]).toBeCloseTo(blue[2] * .6);
    expect(sample([1.5, 2, 2.45], [-1, 0, 0], [1, 2, 2])).toEqual([0, 0, 0]);
    expect(sample([1.5, 2, 2.45], [1, 0, 0], [3, 2, 2])).toEqual([0, 0, 0]);
    expect(sample([9, 2, 2], [-1, 0, 0], [9, 2, 2])).toEqual([0, 0, 0]);
    const acrossWall = createStarMadeSurfaceLightSampler(computeStarMadeBlockLightVolume({
      size: [8, 8, 8], sources: [{grid: [4, 2], position: [4, 2, 2], color: [0, 0, 1, 1]}],
      solids: [{position: [2, 2, 2]}, {position: [3, 2, 2]}], rayCount: 1, rayLength: 3
    }));
    expect(acrossWall([2.4, 2, 2], [1, 0, 0], [2, 2, 2])).toEqual([0, 0, 0]);
  });
  it("keeps red and blue in opposite incoming hemispheres of the LOD receiver", () => {
    const position = [3, 2, 2] as const;
    const model = computeStarMadeBlockLightVolume({
      size: [8, 5, 5],
      sources: [
        { grid: [5, 2], position: [5, 2, 2], color: [1, 0, 0, 1] },
        { grid: [1, 2], position: [1, 2, 2], color: [0, 0, 1, 1] }
      ],
      solids: [{ position }]
    });
    const { axisLight } = computeStarMadeLodBlockLightFromVolume({ volume: model, position });
    expect(axisLight![4][0]).toBe(0);
    expect(axisLight![4][2]).toBeGreaterThan(0);
    expect(axisLight![5][0]).toBeGreaterThan(0);
    expect(axisLight![5][2]).toBe(0);
  });
  it("casts through a slab's empty quarter and stops at the same slab rotated into the ray", () => {
    const block = { blockStyle: 0, slab: 3, transparent: false, lightSource: false, lodShape: "", lodShapeStyle: 0 } as const;
    const receiver = [1, 2, 2] as const;
    const cast = (orientation: number) => computeStarMadeBlockLightVolume({
      size: [8, 5, 5], rayCount: 1, rayLength: 5,
      sources: [{ grid: [5, 2], position: [5, 2, 2], color: [1, 0, 0, 1] }],
      solids: [{ position: [0, 2, 2] }, createStarMadeBlockLightSolidFromBlock(block, { position: [3, 2, 2], orientation })]
    });
    // The sample travels along +X at y = 0 relative to the slab. The bottom
    // quarter ends below it, whereas the quarter normal to +X crosses it.
    expect(getStarMadeBlockLightVolumeCell(cast(2), receiver)?.gather[0]).toBeGreaterThan(0);
    expect(getStarMadeBlockLightVolumeCell(cast(4), receiver)?.gather[0]).toBe(0);
  });

  it("uses the holes in an explicit local occlusion mesh without treating it as a full cube", () => {
    const cast = (shift: number) => computeStarMadeBlockLightVolume({
      size: [8, 5, 5], rayCount: 1, rayLength: 5,
      sources: [{ grid: [5, 2], position: [5, 2, 2], color: [0, 0, 1, 1] }],
      solids: [{ position: [0, 2, 2] }, {
        position: [3, 2, 2], occlusionTriangles: [[[0, shift - .2, -.3], [0, shift + .2, -.3], [0, shift, .3]]]
      }]
    });
    expect(getStarMadeBlockLightVolumeCell(cast(.3), [1, 2, 2])?.gather[2]).toBeGreaterThan(0);
    expect(getStarMadeBlockLightVolumeCell(cast(0), [1, 2, 2])?.gather[2]).toBe(0);
  });
  it("samples only integer neighbors in stable Y/Z/X order, including an outside-volume emitter", () => {
    const model = computeStarMadeBlockLightVolume({
      size: [10_000, 10_000, 10_000],
      sources: [{ grid: [-1, 0], position: [-1, 0, 0], color: [1, 0, 0, 1] }],
      solids: [{ position: [1.5, 0, 0] }, { position: [9999, 9999, 9999] }],
      rayCount: 8, rayLength: 2
    });
    expect(model.cells.map(cell => cell.position)).toEqual([
      [0, 0, 0], [9999, 9998, 9999], [9999, 9999, 9998], [9998, 9999, 9999]
    ]);
  });

  it("keeps high grid coordinates distinct from packed numeric keys", () => {
    for (const position of [[150000, 1, 1], [1, 150000, 1], [1, 1, 150000]] as const) {
      const model = computeStarMadeBlockLightVolume({
        size: [200_000, 200_000, 200_000], sources: [], solids: [{ position }],
        rayCount: 8, rayLength: 2
      });
      expect(model.cells).toHaveLength(6);
      expect(model.cells.map(cell => cell.position)).toContainEqual([position[0], position[1] + 1, position[2]]);
    }
  });
  it("lights recessed slab faces from their own open cell without lighting the closed boundary", () => {
    const inset=face({vertices:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]],fullAxisSide:null});
    const closed=face();
    const solid={position:center,lightPassOnBlockItself:true,shapeFaces:[inset]};
    const model=volume([solid],[cell(center,[0,.4,.8]),cell([2,3,2],[0,0,0])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model,center,vertexAt([1,0,1]),inset)).toEqual([0,.4,.8,.5]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model,center,vertexAt([1,1,1]),closed)).toEqual([0,0,0,.5]);
    const absent=volume([solid],[cell([2,3,2],[.2,0,0])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(absent,center,vertexAt([1,0,1]),inset)).toEqual([.2,0,0,.5]);
    const sparse=volume([solid],[{...cell(center,[0,2,.8]),occlusion:[]}]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(sparse,center,vertexAt([1,0,1]),inset)).toEqual([0,1,.8,0]);
  });
  it("returns no light for invalid faces, empty space and missing adjacent air", () => {
    const empty = volume([]);
    const occupied = volume([{ position: center }]);
    expect(getStarMadeBlockLightFaceLight(occupied, center, 99)).toBeNull();
    expect(getStarMadeBlockLightFaceLightDirection(occupied, center, 2)).toBeNull();
    expect(getStarMadeBlockLightVertexLight(empty, [1, 1, 1])).toBeNull();
    expect(getStarMadeBlockLightVertexLight(occupied, vertexAt([1, 1, 1]))).toBeNull();
    expect(getStarMadeBlockLightFaceVertexLight(occupied, vertexAt([1, 1, 1]), 99)).toBeNull();
    expect(getStarMadeBlockLightFaceVertexLight(occupied, vertexAt([0, 1, 1]), 2)).toBeNull();
    expect(createStarMadeLodSideDataFromVolume(occupied, center)).toEqual([null, null, null, null, null, null]);
  });

  it("does not borrow diagonal air light when the face has no exposed adjacent air", () => {
    const model = volume([{ position: center }], [
      { ...cell([3, 3, 3], [0.2, 0.4, 0.6]), occlusion: [] }
    ]);
    // Occlusion.setLightFromAirBlock transfers only to the six adjacent cells.
    // A vertex touching diagonal air is not evidence that the face is exposed.
    expect(getStarMadeBlockLightFaceVertexLight(model, vertexAt([1, 1, 1]), 2)).toBeNull();
  });

  it("counts an adjacent slab face only once at a half-height corner", () => {
    const top = face({vertices:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]], fullAxisSide:null});
    const model = volume([
      {position:center, shapeFaces:[top]},
      {position:[3,2,2], shapeFaces:[top]}
    ], [cell([2,3,2],[.2,0,0]),cell([3,3,2],[.8,0,0])]);
    const light = getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1,0,1]), top);
    expect(light).not.toBeNull();
    // Two distinct faces, not two copies of the neighbor plus the receiver.
    expect(light![0]).toBeCloseTo((.2 + .8) / 2, 12);
  });

  it("uses zero occlusion for public sparse air data and clamps face and LOD RGB without altering occlusion", () => {
    const model = volume([{ position: center }], [{ ...cell([2, 3, 2], [-1, 2, 0.5]), occlusion: [] }]);
    expect(getStarMadeBlockLightFaceLight(model, center, 2)).toEqual([-1, 1, 0.5, 0]);
    expect(createStarMadeLodSideDataFromVolume(model, center)).toEqual([null, null, null, [0, 1, 0.5, 0], null, null]);
    expect(computeStarMadeLodBlockLightFromVolume({ volume: model, position: center }).primarySide).toBe(0);
  });

  it("keeps surface queries outside all four borders dark", () => {
    const surface = computeStarMadeBlockLightSurface({ size: 1, sources: [], rayCount: 8, rayLength: 1 });
    for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      expect(getStarMadeBlockLightSurfaceCell(surface, x, z)).toBeUndefined();
    }
    expect(getStarMadeBlockLightSurfaceVertexLight(surface, 10, 10, -0.5, 0.5)).toEqual([0, 0, 0]);
    expect(getStarMadeBlockLightSurfaceTopAverageLight(surface, 10, 10)).toEqual([0, 0, 0]);
    expect(computeStarMadeLodBlockLight({ surface, grid: [0, 0] }).sideData).toEqual([null, null, null, null, null, null]);
    const sparseSurface = { ...surface, cells: [{ ...surface.cells[0], gather: [2, -1, 0.5] as const, occlusion: [] }] };
    expect(computeStarMadeLodBlockLight({ surface: sparseSurface, grid: [1, 0] }).sideData[4]).toEqual([1, 0, 0.5, 0]);
  });

  it("preserves explicit blocker positions independently of their two-dimensional grid", () => {
    const model = computeStarMadeBlockLightVolume({
      size: [4, 4, 4], sources: [], rayCount: 8, rayLength: 1,
      blockers: [
        { grid: [0, 0], position: [2, 2, 2], active: true },
        { grid: [1, 1] }, { grid: [3, 3], active: false }
      ]
    });
    expect(model.solids[0].position).toEqual(center);
    expect(model.solids).toHaveLength(2);
    expect(model.solids[1].position).toEqual([1, 1, 1]);
    expect(getStarMadeBlockLightFaceLight(model, center, 2)).not.toBeNull();
  });
});

describe("shared shape face lighting", () => {
  it.each([
    { side: 0, normal: [0, 0, 1], offset: [1, 0, 0], corner: [1, 1, 1] },
    { side: 1, normal: [0, 0, -1], offset: [1, 0, 0], corner: [1, 1, -1] },
    { side: 2, normal: [0, 1, 0], offset: [1, 0, 0], corner: [1, 1, 1] },
    { side: 3, normal: [0, -1, 0], offset: [1, 0, 0], corner: [1, -1, 1] },
    { side: 4, normal: [1, 0, 0], offset: [0, 0, 1], corner: [1, 1, 1] },
    { side: 5, normal: [-1, 0, 0], offset: [0, 0, 1], corner: [-1, 1, 1] }
  ] as const)("averages only the matching neighboring face on cube side $side", ({ side, normal, offset, corner }) => {
    const other = add(center, offset);
    const model = volume([{ position: center }, { position: other }], [
      cell(add(center, normal), [1, 0, 0]), cell(add(other, normal), [0, 0, 1])
    ]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt(corner), side)).toEqual([0.5, 0, 0.5, 0.5]);
  });

  it("uses a default face when metadata omits the requested side", () => {
    const model = volume([{ position: center, shapeFaces: [face()] }], [cell([2, 2, 3], [1, 0, 0])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 0)).toEqual([1, 0, 0, 0.5]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 99)).toEqual([1, 0, 0, 0.5]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(volume([]), center, vertexAt([0, 0, 0]), 0)).toBeNull();
  });

  it.each([
    { active: false }, { passable: true }, { visibleSides: [0] },
    { shapeFaces: [face({ surface: false })] },
    { shapeFaces: [face({ normal: [0, 0, 1] })] }
  ])("does not share light from an unavailable matching face: %j", otherTraits => {
    const model = volume([{ position: center }, { position: [3, 2, 2], ...otherTraits }], [
      cell([2, 3, 2], [1, 0, 0]), cell([3, 3, 2], [0, 0, 1])
    ]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 2)).toEqual([1, 0, 0, 0.5]);
  });

  it("shares an angled face only at an exactly coincident three-dimensional vertex", () => {
    const angled = face({ sourceSide: 6, normal: [0.5, 0.5, 0.5], fullAxisSide: null });
    const matching = face({ ...angled, vertices: [[-2, 1, 1], [-1, 0, 1], [-1, 1, 0], [-1, 1, 1]] });
    const model = volume([{ position: center, shapeFaces: [angled] }, {
      position: [3, 2, 2], shapeFaces: [
        face({ normal: [0.4, 0.5, 0.5] }), face({ normal: [0.5, 0.4, 0.5] }),
        face({ normal: [0.5, 0.5, 0.4] }), matching
      ]
    }], [cell([2, 3, 2], [1, 0, 0]), cell([3, 3, 2], [0, 0, 1])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), angled)).toEqual([0.5, 0, 0.5, 0.5]);
  });

  it("counts an occluded neighbor as darkness instead of discarding its shared vertex", () => {
    const model = volume([
      { position: center }, { position: [3, 2, 2] }, { position: [3, 3, 2] }
    ], [cell([2, 3, 2], [1, 0, 0])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 2)).toEqual([0.5, 0, 0, 0.25]);
  });

  it.each([{ visibilityBlockerSides: [] }, { visibilityBlockerSides: [4] }])("allows light past a remote shape that does not close the shared side: %j", ({ visibilityBlockerSides }) => {
    const model = volume([
      { position: center }, { position: [3, 2, 2] },
      { position: [3, 3, 2], lightCell: true, visibilityBlockerSides }
    ], [cell([2, 3, 2], [1, 0, 0]), cell([3, 3, 2], [0, 0, 1])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 2)).toEqual([0.5, 0, 0.5, 0.5]);
  });

  it("extends edge occlusion to the diagonal neighbor without leaking its light", () => {
    const model = volume([
      { position: center }, { position: [3, 2, 2] }, { position: [3, 2, 3] },
      { position: [3, 3, 2], visibilityBlockerSides: [5] },
      { position: [3, 3, 3], shapeFaces: [face({ fullAxisSide: null }), face({ fullAxisSide: 5 }), face({ fullAxisSide: 5 })] }
    ], [cell([2, 3, 2], [1, 0, 0])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 2)).toEqual([1 / 3, 0, 0, 0.5 / 3]);
  });

  it("preserves diagonal light when the remote shape leaves the blocked edge open", () => {
    const model = volume([
      { position: center }, { position: [3, 2, 2] }, { position: [3, 2, 3] },
      { position: [3, 3, 2], visibilityBlockerSides: [5] },
      { position: [3, 3, 3], lightCell: true, visibilityBlockerSides: [4] }
    ], [cell([2, 3, 2], [1, 0, 0]), cell([3, 3, 3], [0, 0, 1])]);
    expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), 2)).toEqual([1 / 3, 0, 1 / 3, 1 / 3]);
  });
});

describe("shape metadata and sampling limits", () => {
  it("maps both lateral slab orientations without reversing their closed face", () => {
    expect(starMadeSlabVisibilityBlockerSide(4)).toBe(4);
    expect(starMadeSlabVisibilityBlockerSide(5)).toBe(5);
  });

  it.each([2, 4, 5] as const)("derives inner light from the actual non-axis faces of block style %i", blockStyle => {
    const block = { blockStyle, transparent: false, lightSource: false, lodShape: "", lodShapeStyle: 0 as const };
    const solid = createStarMadeBlockLightSolidFromBlock(block, { position: center });
    const angledSides = [...new Set(solid.shapeFaces!.filter(entry => entry.surface && entry.fullAxisSide === null).map(entry => entry.lightSide))];
    expect(angledSides.length).toBeGreaterThan(0);
    expect(solid.innerLightSides).toEqual(angledSides);
    expect(solid.innerLightPassThroughSides).toEqual(angledSides);
    expect(solid.visibilityBlockerSides ?? []).toEqual([...new Set(solid.shapeFaces!.filter(entry => entry.fullAxisSide !== null).map(entry => entry.fullAxisSide))]);
  });

  it("does not treat an open LOD model as a solid visibility blocker", () => {
    const traits = starMadeBlockLightTraitsFromBlock({
      blockStyle: 1, transparent: false, lightSource: false, lodShape: "OpenModel", lodShapeStyle: 1
    });
    expect(traits.visibilityBlockerSides).toBeUndefined();
    expect(traits.lightCell).toBe(true);
  });

  it("provides a top-direction fallback for unknown primary LOD sides", () => {
    const lighting = computeStarMadeLodBlockLightFromSideData([], 99);
    expect(lighting.oppositePrimarySide).toBe(3);
    expect(lighting.lightDiffuse).toEqual(Array.from({ length: 5 }, () => [0, 0, 0, 0]));
    expect(lighting.lightVec).toEqual([[0, 1, 1], [0, 1, -1], [0, 2, 0], [1, 1, 0], [-1, 1, 0]]);
  });

  it("rejects invalid ray dimensions before producing NaN lighting or unbounded ray traversal", () => {
    for (const value of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => createStarMadeOcclusionSample({ rayCount: value })).toThrow(/rayCount/);
      expect(() => createStarMadeOcclusionSample({ rayLength: value })).toThrow(/rayLength/);
    }
  });

  it("keeps low-count occlusion samples finite and starts each ray at a cardinal neighbor", () => {
    for (const rayCount of [1, 2, 8]) {
      const sample = createStarMadeOcclusionSample({ rayCount, rayLength: 1 });
      expect(sample.sideWeightInv.every(Number.isFinite)).toBe(true);
      for (const ray of sample.rays) {
        expect(ray.points).toHaveLength(3);
        expect(ray.points.reduce((sum, component) => sum + Math.abs(component), 0)).toBe(1);
        expect(ray.depths[0]).toBeGreaterThan(0);
      }
    }
    const result = computeStarMadeBlockLightVolume({ size: [2, 2, 2], sources: [], solids: [{ position: [0, 0, 0] }], rayCount: 1, rayLength: 1 });
    expect(result.cells.flatMap(entry => entry.occlusion).every(Number.isFinite)).toBe(true);
    expect(result.rayCount).toBe(1);
    expect(result.rayLength).toBe(1);
  });
});


describe("Slab closed edges prevent vertex-light leakage", () => {
  it.each([
    { side: 2, normal: [0, 1, 0], offset: [1, 0, 0], closed: 4, open: 5, corner: [1, 1, 1] },
    { side: 0, normal: [0, 0, 1], offset: [0, 1, 0], closed: 2, open: 3, corner: [1, 1, 1] },
    { side: 4, normal: [1, 0, 0], offset: [0, 0, 1], closed: 0, open: 1, corner: [1, 1, 1] }
  ] as const)("blocks sharing along the closed side on shaded face $side", ({ side, normal, offset, closed, open, corner }) => {
    const other = add(center, offset);
    const close = add(center, normal);
    for (const blockerSides of [[], [open], [closed]]) {
      const model = volume([
        { position: center }, { position: other },
        { position: close, lightCell: true, lightPassOnBlockItself: true,
          innerLightBlockedSides: [closed], visibilityBlockerSides: blockerSides }
      ], [cell(close, [1, 0, 0]), cell(add(other, normal), [0, 0, 1])]);
      // The blocked neighbor is a black contribution, not an omitted sample.
      expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt(corner), side))
        .toEqual(blockerSides[0] === closed ? [0.5, 0, 0, 0.25] : [0.5, 0, 0.5, 0.5]);
    }
  });
});


it("does not count the duplicate storage corner of a triangle twice", () => {
  const current = face({ sourceSide: 6, fullAxisSide: null, normal: [1, 1, 0] });
  const other = face({ ...current, vertices: [[-1, 1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1]] });
  const model = volume([{ position: center, shapeFaces: [current] },
    { position: [3, 2, 2], shapeFaces: [other] }], [cell([2, 3, 2], [1, 0, 0]), cell([3, 3, 2], [0, 0, 1])]);
  expect(getStarMadeBlockLightShapeFaceVertexLight(model, center, vertexAt([1, 1, 1]), current)).toEqual([0.5, 0, 0.5, 0.5]);
});
