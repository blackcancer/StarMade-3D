# Public API and compatibility — 1.4.1

The package is ESM, with declarations at its root export `starmade-3d`. Runtime
exports from `src/index.ts` and their declaration types are the supported browser
API. GitHub Packages uses the equivalent `@blackcancer/starmade-3d` name. The
separate `/node` export exposes the filesystem LOD cache API
and its types; it is supported in Node and does not enter the browser module graph.
The optional `/node/geometry` entry requires StarMade-Decoder ^2.5.1 in the Node host.
Deep imports are not exported and private helper implementation is not a contract.
Breaking changes to supported signatures, coordinate conventions, ownership or raw
state preservation require a major version. Additive APIs and fixes use minor/patch
versions respectively. Rendering fixes can change pixels; their regression evidence
and intentional deviations from the native pipeline must be documented.

Node >=22.16 is the supported tooling/headless environment. Browser native rendering
requires WebGL2. Three.js `^0.164.1` is a peer so the host and library share constructors
and GPU resources. Other Three.js minors and WebGPU are outside its tested scope.

The host owns the renderer, scene, camera, loop, data persistence, application history,
asset authorization and commands. Functional groups and saved relations are data;
colors, isolation and UI controls are choices of the consuming program.

Inspection contracts are in [inspection-api.md](inspection-api.md). Asset startup is
in [assets.md](assets.md). Identity belongs to the host; generated import path IDs are
snapshot-scoped. Exported measurements are cell envelopes, not collision meshes.
Raw activation bits are not a universal machine-on flag.

Static NORMAL24 rail and core connector poses are available through
`resolveStarMadeRailPose`, following `RailRelation.getBlockTransform`. It interprets
saved turret/movement matrices without simulating movement or collision. The blueprint
adapter diagnoses missing/unsupported poses before falling back to attachment offsets.
Legacy docking/planet-specific anchors are not silently claimed as full rail support.

The native voxel block-light scene helper accepts translated entities. The scene graph
and inspection support general affine matrices; arbitrary rotating/moving assemblies
require the host to recompute an appropriate lighting field. The library does not
simulate rail movement or automatically voxelize arbitrary affine geometry.

Local block-light rays intersect the rendered triangles of partial blocks, including
slabs, wedges and corners. A host can supply `occlusionTriangles` for a special
solid or blocker. The vertices are in cell-local block units, within `[-0.5, 0.5]`
on each axis after orientation. An empty list passes light, while an omitted list
uses the block defaults. Materials declared ray-passable still transmit light.
This input describes opaque geometry. A model with texture cutouts needs an
appropriate mesh for local block-light occlusion. Its GPU directional shadow can
use the LOD material's `alphaTest` threshold directly.

Volume-based LOD lighting produces `axisLight`, six RGB samples ordered like
`sideData`. Each sample represents light arriving from the opposite of that
entry's grid direction. The shader weights the samples by the geometric normal
and attenuates the scene lighting independently from this local RGB contribution.
The legacy four light uniforms and explicit sample API remain available.

For detailed static models, pass `createStarMadeSurfaceLightSampler(volume)` as
`surfaceLight` when instancing a LOD. It traces towards nearby emitters in the
volume from each oriented vertex and applies an angular response and a smooth
four-block falloff. Isanth uses the same sampler for recessed and angled cube
faces. `createStarMadeLodOcclusionResolver` supplies opaque, oriented model
triangles to `modelOcclusion` when constructing the volume. Recompute the baked
lighting after moving the model or changing nearby geometry or emitters.

`bounceAlbedo` enables one diffuse reflection for surface lighting. Both legs
are checked against the occluders and each surface contributes on its exposed
side. `emissionPoints` distributes a source's intensity across points within its
cell. `bakeStarMadeFaceLighting` samples local illumination inside encoded block
faces so small cast shadows survive vertex interpolation. Supply its texture as
`starMadeFaceLightMap` on a cube material created with `faceLightAtlas` and pass
`faceLightAtlas` to the encoded lighting pass to avoid counting the same local
light twice. Rebuild the atlas after geometry or local emitters change.

Animation helpers provide deterministic sampling and native supported material updates,
not a gameplay clock. glTF export reports approximated shaders and current-pose-only
animations.

Streaming APIs retain canonical block state and reject incomplete streams; hosts
own Decoder installation, input cancellation and retained scene memory. Blueprint
LOD APIs are approximate visual previews, not authoritative collision or editing
data. Hosts own their palette, cache dependency keys and regeneration policy.
See [streaming](streaming.md) and [blueprint LOD](blueprint-lod.md) for these contracts.

Ogre/Material loader progress callbacks receive an Event carrying `loaded`, `total` and `lengthComputable`. Pre-v1 numeric callback pairs are replaced by the Three.js-compatible event contract.
