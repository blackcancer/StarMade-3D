# Native local light on WebGPU

Use prepareNativeBake with a module worker and backend set to auto (default), cpu or webgpu. Read the backend on the result. A cache hit skips tracing. Auto skips fallback adapters. Explicit webgpu permits a software adapter for validation. A missing adapter, failed dispatch or allocation error resumes on the CPU at the first unread batch.

The native 128-ray pattern uses 22 steps per ray. Each workgroup visits one open cell. The device returns integer obstruction flags and the depths of emitters. CPU code applies colors in SDK order, including directional filters, then builds face atlases and vertex attributes. Geometry intersection masks use the original Three triangle tests. Custom patterns and large sparse grids retain the original CPU implementation. At most 8192 cells are read back together (4 MiB).

The optional renderOnly flag omits inspection cells and occupied blocks when no Ogre instance requires them. It leaves the cached bake intact. Omit this option for inspection tools.

## Piratestation Beta, 2026-12-16

Chromium with SwiftShader, frozen Isanth light, 400 × 400 pixels, 2048 shadow map, pack 64. One uncached sample per path, excluding download, display and hashing. The 223 segments yielded 494452 cells and 1516186 triangles. No Ogre prototype was present.

| Path | Bake time | Relative to 1.5.0 |
| --- | ---: | ---: |
| 1.5.0 CPU | 184.516 s | 1.00× |
| Compact CPU trace | 65.238 s | 2.83× |
| WebGPU via SwiftShader | 68.811 s | 2.68× |

The software adapter took 5.5% longer than the optimized CPU. These timings do not establish hardware GPU performance. All three produced identical SHA-256 digests.

- Geometry and light maps (2424 buffers) `64f47db50f7169483d79cc1a978800da5ad60c59270acdb42727c8da7a964397`
- Including scene attributes (4545 buffers) `f02fbc5619ccc546309b6cd5486bd64ca06765e7f9cc31b495c29c16dbf3e6f8`
- RGBA `87a4a93e6daf3460ce85e4b476b2f076a9b87dfb3af8d681ee5223cbbfe301db`

Node 24.24.0 with STARMADE_DIR set, npm run coverage:check passed 874 tests across 49 files. The per-module gate reached 100% lines, branches and functions. Shader behavior was checked separately in Chromium.

## Atlas and vertex lighting, 2026-12-17

Compact volumes use bounded direct lookups for cells, solids and occluders. External positions and sparse inputs retain coordinate maps. Quad corner deduplication avoids a temporary set per neighbor. Faces sharing a block reuse the emitter neighborhood check. The refine callback still runs for every eligible face. Atlas resolution, sample order and triangle interpolation remain unchanged.

Piratestation Beta on Chromium with CPU lighting and SwiftShader display, cold runs in baseline / updated / updated / baseline order. Baseline is 7324887. Segment timers surround the atlas and vertex functions. Total includes the shared light index and other bake stages, excluding download, display and hashing. All four runs matched the buffer and pixel hashes above.

| Stage | Baseline ms | Updated ms | Mean time saved |
| --- | ---: | ---: | ---: |
| Face atlases | 767.5 / 745.4 | 319.8 / 313.5 | 58.1% |
| Vertex lighting | 16526.5 / 17150.8 | 11738.2 / 11735.3 | 30.3% |
| Full bake | 62079.5 / 63347.2 | 57929.8 / 57671.3 | 7.8% |

Node 24.24.0 passed 875 tests in 49 files. The per-module coverage gate passed at 100% lines, branches and functions.

## Geometry and light volume, 2026-12-17

The segment builder reuses templates within a segment for identical definitions, render parameters and visible faces. Placement adjusts the vertex positions, packed local block indices and triangle indices. Compact volumes mark six-connected candidates in Y/Z/X order. Sparse volumes retain the sorted neighbor search. The CPU and WGSL tracers now encode first-step transmission in bits 16 through 21 of the origin voxel, counting an emitter before skipping that obstruction. Ordered CPU reduction preserves precision. Inspection arrays are enumerable and materialized when accessed or cloned.

Piratestation Beta on the same local Chromium host, two uncached CPU runs per revision with precise heap reporting enabled. The baseline was ea4f81e. Times exclude download, hashing, forced garbage collection and display. The input, all 4545 buffers and final 400 × 400 pixels matched the hashes above.

| Stage | Baseline ms | Updated ms | Mean time saved |
| --- | ---: | ---: | ---: |
| Scene preparation | 797.4 / 872.4 | 990.6 / 841.3 | −9.7% |
| Volume computation | 36606.3 / 38115.0 | 13692.4 / 13740.6 | 63.3% |
| Segment geometry | 5606.3 / 5750.1 | 2562.2 / 2613.0 | 54.4% |
| Face atlases | 355.1 / 352.2 | 406.9 / 392.9 | −13.1% |
| Vertex lighting | 12162.2 / 12560.6 | 11850.5 / 12066.4 | 3.3% |
| Full bake | 58092.7 / 60353.4 | 31874.5 / 32128.4 | 46.0% |

Mean JavaScript heap immediately after the bake rose from 1171 to 1373 MiB. After forced collection with the complete inspection volume still live, it fell from 933 to 836 MiB. These snapshots do not measure peak RSS or server memory. The benchmark includes full inspection data. DynMap requests renderOnly in its worker.

Node 24.24.0 passed 879 tests across 49 files. All runtime modules passed the 100% line, branch and function gates.

A separate WebGPU check under SwiftShader took 31.71 s with the same buffer and pixel hashes. Hardware GPU performance remains unmeasured for this revision.
