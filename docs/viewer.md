# StarMadeViewer

Available from the 1.4.0 root export. Use one viewer per scene and camera.
The application supplies Three.js, controls and authorized [game assets](assets.md).
Initialize shader sources before loading a detailed blueprint.

```ts
import { StarMadeViewer, loadStarMadeShaderSources } from 'starmade-3d';
import { Vector3 } from 'three';

await loadStarMadeShaderSources('/my-assets/shaders.json');
const viewer = new StarMadeViewer({
  scene, camera, renderer, target: controls.target,
  onProgress: (phase, progress) => console.log(phase, progress)
});
controls.addEventListener('change', viewer.invalidate);

const ship = await viewer.loadNative({
  entities, blockDefinitions, lodBlocks, prototypes, textures,
  sun: { position: new Vector3(100, 200, 300), occlusionFloor: 0 }
});
viewer.focus(ship);
const saved = viewer.saveView(documentId, { selection, cuts });
const state = viewer.restoreView(saved, documentId);
controls.update();
// Apply validated host state here. When closing the view:
controls.removeEventListener('change', viewer.invalidate);
viewer.dispose();
```

Supply decoded entities with unique names, offsets and segments, the block
catalogue, LOD instances and model prototypes, and a cube texture pack.
The native helper builds static geometry, local lighting and a 2048² directional
shadow map. Rebuild when changing caster geometry. The application owns the
input assets and the renderer. For Display panels, progressive loading or custom
shadow passes, use the composition in [Isanth](../examples/visual-test/isanth.ts)
in the source repository.

## Loading and ownership

Call `await viewer.loadPreview(data)` with decoded LOD scene data to show a cached
preview. Await that call before starting the detailed replacement. A pending
load supersedes earlier pending work. A failed replacement leaves the current
scene active. `cancel()` aborts pending work and `dispose()` closes the viewer.

Use `loadBlueprint(async load => ...)` to return a fresh root and optional
update, afterRender and inspectLighting hooks. Pass `load.signal` to fetch,
check it between CPU stages, and register cleanup immediately with
`load.defer(fn)`. Synchronous mesh construction cannot be interrupted mid-call.
Use `await load.acquire(manager, key)` for shared assets. Each lease ends on
failure, cancellation, replacement or disposal. The host owns the manager.
Use `load.progress(phase, {loaded, total})` for custom phases.

## Frames and bookmarks

The viewer schedules one frame for pending invalidations. Invalidate after
resizing, changing a filter or modifying the scene. Enable continuous frames
with `setAnimated(true)` for animation, then return to demand rendering with
`setAnimated(false)`. A host can supply a compatible frame clock.

The versioned JSON view stores camera pose, lens, clipping planes, zoom, target,
document ID and application JSON. Use a stable ID including the blueprint revision.
Restore requires a matching document and camera type. The host validates and
applies the returned selection, cuts or filters and decides where to persist them.

## Lighting probe

Pass the nearest Three.js raycast intersection on the native root to
`ship.inspectHit(hit)`. For supported surfaces the result includes the entity,
lighting-grid cell, point, triangle, shading and geometric normals, direct and
indirect RGB, total and ray diagnostics. Use `viewer.inspectLighting(point,
normal, cell)` with those lighting-grid coordinates for repeated sampling.
The probe describes local lighting before texture and display processing.
Shadow UVZ gives the projected location in the directional map. Determining the
final sunlight factor also requires the depth comparison and shader filtering.

On Isanth, Shift-click opens the probe and logs the rays to the console. Escape
hides it. B stores one in-memory bookmark and R restores it, including playback.
Space toggles animation. Append `?animate=0` for an initially paused scene.

## 1.4.0 acceleration

For a browser application, pass a second argument to `viewer.loadNative`.
The original one-argument method stays synchronous during its CPU stage and
does not persist data. The optional second argument enables the prepared path.

```ts
const ship = await viewer.loadNative(nativeOptions, {
  cache: true,
  worker: () => new Worker(new URL('./bake.worker.ts', import.meta.url), {type: 'module'})
});
```

The host bundles the following module as `bake.worker.ts`. Create a new worker
per job. The viewer terminates it on completion, failure or cancellation.

```ts
import { bakeTransfers, executeBakeJob, type BakeJob } from 'starmade-3d';

self.onmessage = (event: MessageEvent<BakeJob>) => {
  void executeBakeJob(event.data)
    .then(result => self.postMessage(result, { transfer: bakeTransfers(result) }))
    .catch(error => setTimeout(() => { throw error; }));
};
```

The worker computes the 128-ray volume, segment batches, vertex lighting and
face atlases. It transfers typed buffers while retaining directional samples
for LOD lighting. Model loading, LOD material construction and GPU work stay
on the page. Worker startup failures fall back to local preparation.
A custom loader can await `prepareNativeBake(options, load.signal, acceleration)`
and pass its `bake` as the third argument of `buildNativeBlueprint`. The inputs
must match. Its `cacheStatus` reports hit, miss, disabled or unavailable.

Caching requires secure-context Web Crypto and IndexedDB. A versioned SHA-256
key covers block states and offsets, the block catalogue, model occluders and
rendered LOD keys, atlas layout and occlusion floor. Bump the schema prefix
when the bake algorithm changes. Texture pixels and game shaders stay external.
A cache miss writes derived geometry and lighting, including block information,
to the origin's StarMade-3D-bakes database. Disable caching for sensitive
documents. Clear site storage to remove cached entries. Browser quotas apply
and there is no automatic per-document eviction. Storage errors leave rendering
available.

## Inspection controls

Open `/isanth.html` or `/isanth.html?blueprint=outpost` with the development
server. Both examples accept `animate=0`, `worker=0` and `cache=0`.

| Input | Action |
| --- | --- |
| Double-click | Focus the selected cell with a smooth transition |
| Backspace | Restore the previous focus, up to 32 entries |
| F | Frame the structure |
| X | Toggle a translucent hull with lights, logic and activatable blocks highlighted |
| C | Cycle X, Y, Z and no section |
| Up / Down | Move the section by one block |
| E | Toggle six blocks of separation per docking edge |
| Escape | Restore original geometry and docking poses and dismiss the probe |

Use `viewer.focusBounds(box, durationMs, direction)` for a host-defined target.
The default duration is 320 ms. The demo honors reduced motion on double-click.
Call `cancelFocus()` on manual input and `back()` to restore the previous camera.
The camera history is reset on blueprint replacement.

`createViewerInspection(options, ship.entityRoots, ship.renderedLodBlockKeys,
nodes, invalidate)` takes the entity, catalogue and layout inputs, plus an
array of unique names with IDs and optional parent IDs. Invalidate the shadow
map and request a frame in the callback. Dispose the controller before
replacing the scene. The demo uses these operations:

- `apply({axis: 1, limit: 0}, false)` retains cells at or below blueprint Y=0,
  rebuilding exposed faces against the remaining neighbours. Cuts use block
  centres, including whole LOD objects. The normal-colored surface is diagnostic.
- `apply(undefined, true)` enables X-ray. Combine it with a section as needed.
  LOD meshes retain their materials. Display panels are hidden in diagnostic modes.
- `explode(distance)` applies absolute displacement along each saved parent-child
  offset. Coincident anchors use positive Y. Descendants inherit displacement.
  This is a diagram of the saved hierarchy. Local lighting stays tied to the
  assembled blueprint.
- `apply()` and `explode(0)` restore the original presentation.

## Geometry and shadow reuse

`createViewerInspection` retains one opaque/blended mesh pair per segment
and pass. Moving a section plane rebuilds affected geometry, including caps
across segment boundaries. Returning to the normal view keeps the buffers
available. Treat blueprint data, block definitions, atlas layout and LOD keys
as immutable during reuse. Call `resetGeometry()` before applying a new cut
after changing those inputs in place. It restores the original meshes and
releases cached geometry. Recreate the controller when replacing scene roots
or their original children. Call `dispose()` when finished.

Set `cullSegments: true` on `StarMadeViewer` for native grid meshes. The
viewer temporarily hides segments outside the camera frustum during the color
pass. Offscreen objects can still cast shadows. Leave this option off for
custom shaders that displace vertices outside the padded segment bounds.

`createNativeViewerScene` enables `instanceLodShadows` for repeated opaque
LOD geometry. Standalone shadow pipelines can opt in with the same option.
Masked surfaces and multi-group materials keep their individual depth draws.
The color pass retains individual lighting and picking. In the Isanth example,
use `?instanceShadows=0` to disable batching for comparison.
