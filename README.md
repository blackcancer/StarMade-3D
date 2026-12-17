# StarMade-3D

**1.6.0** — TypeScript/ESM library for rendering and inspecting decoded StarMade
creations with Three.js. Independent project by InitSysRev.

It provides native block/LOD rendering adapters, immutable inspection snapshots,
block picking, cuts and isolation, functional connections, recursive docking trees,
static saved rail poses, logical differences and qualified visual exports.
The consuming program owns its UI, colors, renderer, persistence and history.

## Native lighting in 1.6.0

Use `prepareNativeBake` with `backend` set to `auto`, `cpu` or `webgpu`. The worker falls back to CPU when needed. See [lighting options and measurements](docs/native-light-webgpu.md).

## Viewer in 1.5.0

Section views reuse unchanged meshes. Repeated opaque LODs share directional
shadow draws in native scenes. The demo prepares lighting while the 4K atlases
decode. In five local cold browser loads per version, median time to the first
detailed render fell by 10.1% on Isanth B and 38.3% on Trade Outpost.
See the [measurements and limitations](docs/inspection-performance.md#repeated-cold-browser-loads).


The [viewer guide](docs/viewer.md) covers native scenes, shared assets, camera
bookmarks, surface lighting diagnostics and rendering on demand. On Isanth,
Shift-click a surface, press Escape to dismiss the probe, B to bookmark the
view, R to restore it and Space to pause or resume animation.
Double-click to focus, use Backspace to return, X for X-ray, C and the arrow
keys for sections, and E for exploded docks. Test the larger Trade Outpost
with `/isanth.html?blueprint=outpost`. Both examples use a module worker
and IndexedDB by default.

## Install

The commands below target the published 1.6.0 release.

### npmjs

```sh
npm install starmade-3d@1.6.0 three@0.164.1
# TypeScript consumers also need the Three.js declarations:
npm install --save-dev @types/three@0.164.1
```

### GitHub Packages

Authenticate with your GitHub username and a personal access token (classic)
with `read:packages` as the password. This sets the registry for the
`@blackcancer` scope. [GitHub registry authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry#authenticating-with-a-personal-access-token)

```sh
npm login --scope=@blackcancer --registry=https://npm.pkg.github.com --auth-type=legacy
npm install @blackcancer/starmade-3d@1.6.0 three@0.164.1
```

Use the name you installed in imports. For GitHub Packages, use
`@blackcancer/starmade-3d` and `@blackcancer/starmade-3d/node`. TypeScript users
of either distribution can install `@types/three@0.164.1` as a dev dependency.
The [GitHub release](https://github.com/blackcancer/StarMade-3D/releases/tag/v1.6.0)
also provides the unscoped npm archive and its checksum.

The supported peer is Three.js `^0.164.1`. This checkout requires Node >=24 for tooling;
browser native rendering requires WebGL2.

## Inspect without a renderer or game installation

```ts
import { InspectionDocument, inspectEntityHierarchy } from 'starmade-3d';

const document = new InspectionDocument('ship-id', 0, [
  { id: 'hull', blocks: [
    { position: [0, 0, 0], state: { type: 1, hp: 255, orientation: 0, active: false } }
  ] },
  { id: 'turret', parentId: 'hull', blocks: [] }
]);
const core = document.resolve({ entityId: 'hull', position: [0, 0, 0] });
console.log(core?.state, inspectEntityHierarchy(document));
```

Use `blocksFromSegments` for Decoder-shaped segment input, `InspectionHitIndex` for
mesh/LOD/instance picking, and `InspectionScene` for optional per-cell synchronization.
Chunk consumers can use the document/diff contracts with `buildInspectionSegments`.

## Initialize native rendering assets

The package **does not include StarMade shader sources, textures, models or blueprints**.
The host provides resources from its own installation. Before creating native materials:

```ts
import { loadStarMadeShaderSources, createStarMadeCubeShaderMaterial } from 'starmade-3d';
await loadStarMadeShaderSources('/my-assets/shaders.json');
const material = createStarMadeCubeShaderMaterial({ textureLayers: texturePack.layers });
```

See [host-owned assets](docs/assets.md) for the dictionary format, registration,
cancellation and startup errors. Native rendering is qualified against the shader
corpora identified in the validation report; arbitrary future corpora are not guaranteed.

## Documentation

Version 1.2.0 adds geometry-aware local lighting and shadow fixes for grates,
slabs, pipes and other LOD models. Isanth loads lossless 4K atlases and computes
detailed lighting while retaining the [streamed preview](docs/streaming.md) and
[blueprint LOD cache](docs/blueprint-lod.md).

- [1.6.0 native lighting validation](docs/v1.6.0-validation.md)
- [1.5.0 SMD3 and performance validation](docs/v1.5.0-validation.md)
- [1.4.2 Node 24 and Decoder validation](docs/v1.4.2-validation.md)
- [1.4.1 geometry validation](docs/v1.4.1-validation.md)
- [1.4.0 performance and validation](docs/v1.4.0-validation.md)
- [1.3.0 development validation](docs/v1.3.0-validation.md)
- [1.2.0 validation](docs/v1.2.0-validation.md)
- [Isanth performance measurements](docs/performance-2026-12-11.md)
- [Inspection CPU benchmarks](docs/inspection-performance.md)
- [Display Module text pipeline](docs/display-module.md)

- [API contracts and examples](docs/inspection-api.md)
- [Functional maps and dockings](docs/functional-map.md)
- [Stable API, ownership and supported scope](docs/api-stability.md)
- [1.0.0 validation and limitations](docs/v1-validation.md)
- [Changelog](CHANGELOG.md)
- [External assets and third-party notices](THIRD_PARTY_NOTICES.md)

Static rail transforms are interpreted; rail physics, energy/DPS simulation, blueprint
writing, editor commands and undo/redo are responsibilities of other programs.
Native shader adaptation has documented intentional rendering differences.
The 100% CPU coverage gate is not a claim of pixel parity with the game client.

## Develop and validate

Build the sibling StarMade-Decoder revision pinned in `references.lock.json` first.
Work from this repository with Node 24 or later. Run `nvm use` to select the version in `.nvmrc`.

```sh
npm ci --ignore-scripts
npm run build
STARMADE_DIR=/path/to/StarMade npm run validate:code
STARMADE_DIR=/path/to/StarMade npm run test:game
STARMADE_DIR=/path/to/StarMade CHROMIUM_PATH=/path/to/chromium npm run test:render
STARMADE_DIR=/path/to/StarMade CHROMIUM_PATH=/path/to/chromium npm run test:visual:index
STARMADE_DIR=/path/to/StarMade CHROMIUM_PATH=/path/to/chromium npm run test:inspection
npm run test:package
npm run test:performance
```

`STARMADE_SHADER_ROOT` can select the external shader directory directly. It is
required for the complete native-material unit suite if `STARMADE_DIR` is absent.
CI fetches the pinned external reference through a repository secret; game-installation
recipes remain a separate release requirement. No missing-asset recipe counts as PASS.

To view examples, run `STARMADE_DIR=/path/to/StarMade npm run dev`, then open
`http://127.0.0.1:8001/inspection.html`, `/isanth.html` or `/`.
The examples read an existing installation; they do not modify game files.
Texture conversion requires ImageMagick (`magick`) and `unzip`.
For Isanth's smaller lossless 4K downloads, run
`STARMADE_DIR=/path/to/StarMade npm run atlases:prepare` with ImageMagick WebP support.

MIT for the library; game resources retain their own terms. See LICENSE and notices.

## Optional Node geometry host

Only the `/node/geometry` export requires StarMade-Decoder. Install the
[2.5.4 release archive](https://github.com/blackcancer/StarMade-Decoder/releases/tag/v2.5.4)
alongside either distribution. The browser library and `/node` work without it.

```sh
npm install https://github.com/blackcancer/StarMade-Decoder/releases/download/v2.5.4/starmade-decoder-2.5.4.tgz
```

With GitHub Packages import `@blackcancer/starmade-3d/node/geometry`.
When upgrading, regenerate affected LOD caches and pass the installation
resources returned by `loadStarMadeGeometryResources` to the geometry host.

## Progressive loading

Decoder 2.5.4 streams can be consumed segment by segment with
`streamStarMadeInspection`. Isanth uses a binary stream and displays a progressive
preview before final lighting and LOD preparation. See [streaming API and limits](docs/streaming.md).
For reusable decode workers, disk and RAM caching, camera selection and incremental
revisions, install the [optional peer](#optional-node-geometry-host) and use
[`starmade-3d/node/geometry`](docs/streaming.md#geometry-host).

Persistent [blueprint LOD previews](docs/blueprint-lod.md) can be prepared beside
each SMD3 in a directory with the same stem. They merge coarse cells, use averaged
colors and preserve docked entity transforms. `/isanth-lod.html` shows the cached
preview; `/isanth.html` uses it before progressive native rendering.

See the [December performance measurements](docs/performance-2026-12-11.md) for
the measured impact of sparse lighting, depth map reuse and lossless HTTP compression.
