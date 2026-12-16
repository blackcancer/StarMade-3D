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
