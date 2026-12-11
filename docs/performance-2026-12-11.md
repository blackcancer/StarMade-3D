# StarMade-3D performance measurements, 11 December 2026

Measurements use the local StarMade installation, Node 22.16.0, Decoder 2.3.0,
and Chromium 153 with SwiftShader. The browser test renders Isanth at 1400 × 950
and device pixel ratio 1. GPU results depend on the driver and machine.

| Workload | Reference | Updated | Measured gain |
|---|---:|---:|---:|
| Dense lighting fixture, 1,920 sampled cells | 438 ms | 243 ms | 1.8× |
| Sparse lighting fixture, 16 samples in a 128³ volume | 2,590 ms | 2.7 ms | 967× |
| Native Isanth geometry stream body | 530,709 B | 18,060 B | 29.4× smaller |
| Block catalogue HTTP body | 1,726,634 B | 121,294 B | 14.2× smaller |
| Detailed Isanth image at fixed camera and caster state | 13.0 ms | 9.9 ms | 1.32× |

The lighting times are medians of seven interleaved runs. The benchmark compares
the whole serialized volume, including sample order, RGB, direction and occlusion.
It uses the same rays, weights and blocker rules with both algorithms. Reproduce
with `npm run build` followed by `node scripts/light-performance-check.mjs v1.1.0`.
Two subsequent runs measured 1.74–1.85× on the dense fixture and 667–949× on the
sparse fixture. The sparse ratio is particularly sensitive to sub-millisecond
changes in the new runtime and to other processes on the host.

The transport figures compare identity and gzip bodies. Decompression recovered
identical frames and catalogue JSON. The cache keeps the projected catalogue keyed
to the file revisions of the base XML, type mapping and custom overrides. A warm
uncompressed response took a median 26 ms over nine requests. A cold response took
1.72 s in a separate run. Timing includes response transfer on the loopback link.

Preparing the existing Isanth LOD cache took 201 ms with all 14 entries reused,
compared with 4.05 s in the earlier recorded generation that reparsed the inputs.
Both runs verified the source snapshot. Decoder's manifest API reads entity
metadata before streaming the selected region files on a cache miss.

The shadow microbenchmark compares five groups of three forced draws with five
groups of 100 calls at a fixed revision. The forced path issued 15 depth passes
and reuse issued zero. Per-call time on the reuse path approaches browser timer
resolution. The full-image figures are medians of five paired samples of three
frames, including `gl.finish()`. Run `STARMADE_SHADOW_BENCHMARK=1 npm run
test:isanth:views` against the local demo to reproduce. The production loop also
refreshes the depth map at transparent texture frame changes, so its steady-state
gain varies with animation and the relative cost of the main pass.

The four detailed Isanth views (`overview`, `front`, `slabs`, `inner`) had identical
PNG hashes before and after the changes. GPU assertions include directional shadow
contact, shadow filtering, no interior speckles at angles from 0 to 70 degrees,
emitter brightness and red/blue source separation. Existing lighting tests cover
partial slab geometry, exposed faces and closed boundaries. The runtime gate
passes at 100% lines, branches and functions across all 55 modules.

The 100× target is reached on the sparse lighting fixture. Dense lighting, the
full frame and network bytes remain below it. The detailed Isanth cold path still
uploads eleven 4096² textures and renders the first depth map. In these runs its
first detailed preview after starting the geometry stream took 5.65 s before and
5.86 s after, while the initial final shadow call took 2.18 s and 2.33 s respectively.
Further work on these phases needs separate measurements and the same pixel checks.

Local receipts, images, transport data and test logs are in
`validation/performance-20261211/`. The blocking coverage report is
`coverage/REPORT.md`.

## Isanth cold browser start

Three paired runs alternated the reference and updated paths from the same Vite
process with a fresh Chromium profile each time, using SwiftShader at 1400 × 950.
The host catalogue and OS file cache were warm. Normal-atlas conversion ran on
every request in both modes. Timings are medians, with no CPU or network throttle.

| Stage | Before | After | Speedup |
|---|---:|---:|---:|
| Navigation to ready detailed scene | 22.26 s | 13.65 s | 1.63× |
| Atlas requests, first start to last response end | 9.45 s | 4.39 s | 2.15× |
| Sum of the eleven texture initialization calls | 5.05 s | 3.01 s | 1.68× |
| First final shadow draw call | 2.46 s | 0.60 s | 4.13× |
| Shadow preparation plus first draw | 2.46 s | 0.62 s | 3.97× |
| Transferred atlas bytes | 74.52 MB | 78.02 MB | +4.7% |

Isanth requests color, normal and overlay atlases concurrently. ImageBitmap
decodes before texture initialization, with straight alpha and color conversion
disabled. The browser's image path remains available as a fallback. All eleven
4096² atlases retain their sampling and generated mipmaps. Normal TGA files are
converted to RGBA PNG at compression level 4, trading 3.49 MB of transfer for
less conversion time on this installation. The measurements apply to loopback;
the tradeoff can differ on a slower connection.

The directional map continues to use a 2048² target and 32-bit floating depth
samples. R32F reduces the color attachment from 64 MiB to 16 MiB while retaining
the sampled red channel. Depth programs are prepared for the actual target while
the Display assets load. The shadow rows count browser API call time, including
the shader/driver work charged to those calls. They are not isolated GPU timers.

The four detailed views were byte-identical across each of the three pairs.
The index recipe compares all RGBA bytes of the served normal atlases against
native TGA, including RGB values under zero alpha. The GPU recipe compares the
sampled depth of R32F and RGBA32F and the resulting receiver pixels.

Use the local Vite demo with `npm run test:isanth:views` for the updated path.
For a reference run, set `STARMADE_ISANTH_LEGACY_PNG=1` and point
`STARMADE_ISANTH_URL` to `isanth.html?atlasOrder=serial&atlasDecode=image&shadowFormat=rgba&shadowPrepare=0`.
Set a distinct `STARMADE_ISANTH_OUTPUT` for each trial. The browser records
navigation readiness, atlas transfer, preparation and first draw in `result.json`.
The paired receipts and aggregation are under `validation/isanth-cold-20261211/`.

## Lossless atlas transfer

Run `STARMADE_DIR=/path/to/StarMade npm run atlases:prepare` before serving Isanth.
ImageMagick with WebP support encodes the eleven installed 4096² atlases in exact
lossless mode. The preparation command compares every RGBA byte to the source,
including RGB under zero alpha. It writes derived files locally under
`validation/atlas-transfer-cache/`. `STARMADE_ATLAS_CACHE` can select another
directory for both the command and Vite. Prepare again after replacing any atlas.
The cache and the game resources are excluded from the npm package.

The Isanth viewer requests the cached encoding when using ImageBitmap. Vite
checks the source revision and verifies the cached file's size and digest.
Missing, changed or invalid cache entries use the existing PNG response. No
WebP conversion runs in a browser request. `isanth.html?atlasTransfer=png`
selects the equivalent PNG path for comparison. Texture dimensions, alpha
handling, full mipmap generation and the R32F shadow path remain the same.

For a measurement set `STARMADE_ISANTH_DOWNLOAD_MBPS=20`,
`STARMADE_ISANTH_LATENCY_MS=40` and `STARMADE_ISANTH_ATLAS_PIXELS=1` when running
`npm run test:isanth:views`. The upload limit is 5 Mbit/s. Omit the download
setting for an unthrottled loopback check. The recipe uses a new Chromium profile,
captures its four native views and hashes the entire RGBA base mip for each atlas
after upload to the GPU. Browser readiness timing is captured before readback.
Record alternating runs as `png-slow-1` through `webp-slow-3` and
`png-fast-1` through `webp-fast-3`, then run
`node scripts/compare-isanth-atlas-transfer.mjs <results-directory>` to assert
pixel parity and calculate paired medians.

Three pairs per network profile used Chromium 153/SwiftShader with a fresh
profile per navigation. Both paths use the earlier ImageBitmap, parallel
loading and shadow changes. Only the atlas encoding differs. The server had
the verified derivative cache prepared before the test.

| Median | PNG | WebP lossless |
|---|---:|---:|
| Eleven atlas bodies | 78.02 MB | 46.11 MB |
| Atlas transfer at 20 Mbit/s, 40 ms | 31.59 s | 18.80 s |
| Detailed scene ready at 20 Mbit/s, 40 ms | 45.32 s | 32.00 s |
| Atlas transfer on unthrottled loopback | 4.49 s | 0.44 s |
| Detailed scene ready on unthrottled loopback | 14.78 s | 10.46 s |

The eleven base-mip RGBA digests match across all six pairs and match the native
texture data. The four detailed screenshots match in each pair, for 24 byte-for-byte
PNG comparisons. The first preparation took 88.5 seconds on this host. Checking
and reusing all eleven existing variants took 219 ms. That preparation is a
local asset step and is outside the measured browser path. Raw receipts, the
native pixel hashes and `comparison.json` are in `validation/atlas-transfer-20261211/`.

## Isanth lighting after the grate and slab fixes — 2026-12-12

Three cold Chromium/SwiftShader profiles per build opened the public HTTPS URL
from the server at 900 × 850, without network throttling. The server and its
lossless 4K atlas cache were already running. Medians are compared with the
build immediately before this optimization, which already includes the grate
and slab corrections.

| Stage | Before | After |
|---|---:|---:|
| Detailed scene ready | 22.44 s | 11.57 s |
| Per-face local-light bake | 7.27 s | 1.18 s |
| Build and light detailed LOD instances | 1.69 s | 0.55 s |
| First directional depth draw call | 0.91 s | 0.63 s |
| Atlas bodies transferred | 46.11 MB | 46.11 MB |

The geometric tests retain the previous rays, triangle intersections, local
light samples and 2048² directional depth. The cube batches reuse exact
triangle bounds and skip vertex RGB evaluation where the face atlas replaces
it. LODs reuse identical position/normal evaluations and share in-flight asset
requests while the blueprint streams. The final depth and color passes are
submitted in the same frame. The first draw measurement is elapsed browser time
inside the render call, which includes driver scheduling.

The six face-light textures, all 199 LOD light buffers and framebuffer bytes
for the grate, slab and pipe views match the baseline exactly. The reports,
fixed camera poses and browser recipe are in `validation/isanth-light-perf/`.
