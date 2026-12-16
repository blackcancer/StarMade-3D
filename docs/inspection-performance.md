# Inspection performance on 2026-12-16

Run `npm run build` and then
`STARMADE_DIR=/path/to/StarMade node scripts/inspection-benchmark.mjs`.
Use the same installation, Decoder revision and machine for comparisons.

The measurements below used Node 24.24.0, Decoder 2.5.4 and StarMade 0.305.11.
Each number is the median of seven timed operations after two warm-ups.
Parsing and catalogue loading precede the timed section. Each edit starts from
the same document. The batch sets HP to 1 on the first 32 occupied cells.
Meshing covers the original root entity, including opaque and blended batches.

| CPU operation | Isanth B before | After | Trade Outpost before | After |
| --- | ---: | ---: | ---: | ---: |
| Construct inspection document | 11.71 ms | 9.13 ms | 139.54 ms | 84.82 ms |
| Update one cell | 9.97 ms | 2.73 ms | 122.10 ms | 38.20 ms |
| Update 32 cells in one revision | 84.04 ms | 2.74 ms | 805.11 ms | 35.95 ms |
| Mesh root | 79.07 ms | 80.81 ms | 767.99 ms | 703.49 ms |

The largest gain comes from scanning each edited entity once per batch.
Each immutable entity owns a reusable index. Unchanged entities retain their
index across revisions. Within a batch, later writes to a cell move it to the
end, in the same order as sequential edits. A replacement or removal of the
entity discards its pending cell edits.

The combined SHA-256 digest of serialized entity snapshots, geometry attributes
and indices matched before and after for each scene.

- Isanth B `6ff7e63359f7a5741ce156e7807498de73f44368f2c4a405b072e36febbea2b7`
- Trade Outpost `54eabd339c987caaf1b0ea3cb3d7e76979129b27e44665c489a80a6c1ca6d590`

Isanth meshing took 2.2% longer in this run. Small timing differences require
repeated independent runs to distinguish them from system noise. These checks
do not measure network loading, shader compilation, GPU frame time or pixels.

## Section and stream benchmarks

After building, run
`STARMADE_DIR=/path/to/StarMade node scripts/section-benchmark.mjs`.
The baseline includes the document optimizations above. The CPU test uses
a 256-pixel atlas layout and no LOD exclusions. It measures seven successive
Y cuts from 0 through 6, including the first build and empty layers. Packed
read times are medians of 29 reads after four warm-ups using pre-encoded
frames in memory. Parsing, decompression, transport and hashing are outside
these timers. Each cell gives baseline, optimized and repeat times in ms.

| Work | Isanth B | Trade Outpost |
| --- | ---: | ---: |
| Seven cuts | 738.6 → 366.4 → 378.7 | 3179.3 → 802.7 → 833.5 |
| Last six cuts | 514.0 → 158.8 → 167.2 | 2745.7 → 445.2 → 420.9 |
| Packed read | 3.119 → 0.402 → 0.706 | 4.728 → 3.254 → 2.648 |

The combined SHA-256 of attributes, indices and decoded words matched in all three runs.

- Isanth B `d2316d448139d80d6b838225fa23c71a5c66720560f9c79b5f8316a639d4f7fd`
- Trade Outpost `3b5d863df66c398098771ab89b63168e3befdd4379133168d87ac346b10d2beb`

## Browser comparison

Run `scripts/viewer-benchmark.mjs before` and `after` with Node against
the respective local Vite builds on port 8014. Use the same output directory,
`RUNS=1`, Chromium and Playwright Core. Set `MEASURE_SHADOWS=1` for a forced
shadow pass after capture and `INSTANCE_SHADOWS=0` for the unbatched control.

| Measurement | Isanth B | Trade Outpost |
| --- | ---: | ---: |
| Directional shadow draw calls | 205 → 25 | 220 → 38 |
| Instances / batches after | 197 / 17 | 185 / 3 |
| Bake time (ms) | 4374 → 4291 | 12966 → 12227 |
| Start to native-ready (ms) | 16317 → 17132 | 20651 → 19693 |

Chromium used SwiftShader with animation off, HTTP cache disabled and a bake
cache miss. One cold browser load per build cannot establish a consistent
startup gain. Isanth took 5.0% longer and Trade Outpost took 4.6% less time.
The optional Isanth preview sidecar was unavailable in both builds. Both
loaded the full geometry. Draw counts measure submissions, not GPU time.
The test did not isolate camera prioritization or frustum culling costs.

Overview and close-up PNGs were byte-identical at 900 × 850 on both scenes.
Block, LOD and vertex counts stayed at 3200 / 199 / 25424 and
29992 / 185 / 271148 respectively. These checks cover four static views
on one renderer. They cannot guarantee identical output on every GPU or pose.

A separate `interactions` run on each optimized scene verified X-ray, section
movement, exploded view and double-click focus. Leaving each mode or returning
the camera restored the original canvas capture byte for byte. The two ready
times in this run were 15978 ms and 21033 ms, illustrating startup variance.

## Repeated cold browser loads

The baseline for this comparison includes all the section, stream and shadow
changes measured above. The candidate overlaps the stream, LOD downloads,
lighting and display preparation with 4K decoding. The host shares pending
catalogue reads for the same revision. The lighting code indexes sources by
volume, reuses vertex neighbourhoods and computes cube fallback values only
when a shape has no sample. Atlas data, sample counts, shaders, shadow map
resolution and the ready marker stayed unchanged.

| Scene | Before, seconds in run order | After, seconds in run order | Median before → after | Reduction |
| --- | --- | --- | --- | ---: |
| Isanth B | 16.408, 12.168, 12.411, 11.919, 12.283 | 15.301, 10.573, 11.048, 11.354, 10.950 | 12.283 → 11.048 s | 10.1% |
| Trade Outpost | 19.566, 20.104, 20.461, 20.798, 20.264 | 14.352, 14.347, 11.797, 11.846, 12.494 | 20.264 → 12.494 s | 38.3% |

The timer starts at navigation and ends at the first detailed render submission
(`native-ready`). It does not measure compositor presentation. Both versions ran
five times per scene in sequence on the same host, Isanth first, then Trade
Outpost. Vite restarted between versions. The first Isanth load includes host
initialization and remains in the median. Excluding that first load gives
12.226 → 10.999 s for Isanth. HTTP caching was disabled and IndexedDB was
cleared before each navigation. All 20 bakes reported a miss. OS caches,
server segment files, prepared lossless atlases and driver caches could be warm.
These are local browser results with system load variation. The measurements
cannot isolate individual changes or predict performance on a remote GPU.

All 40 PNGs matched the respective baseline overview or close-up byte for byte
in Chromium with SwiftShader at 900 × 850, animation disabled. Both versions
loaded the full stream and retained the block, LOD and vertex counts above.
The optional Isanth sidecar remained unavailable. These checks cover the
final detailed views and do not compare transient preview frames.

To reproduce, use the same local game assets, Node 24, Playwright Core and
Chromium executable for both versions. Start Vite on loopback port 8014 for
each version and use the updated measurement scripts throughout.

```sh
export COLD_ONLY=1 RUNS=5 VIEWER_OUTPUT=validation/cold24
node scripts/viewer-benchmark.mjs before
# Restart the local server with the candidate.
node scripts/viewer-benchmark.mjs after
node scripts/compare-viewer-cold.mjs "$VIEWER_OUTPUT"
```

The comparison rejects incomplete streams, cache hits, missing pairs, changes
in geometry counts and any PNG difference. It reports the individual times,
range and median without filtering slow samples.
