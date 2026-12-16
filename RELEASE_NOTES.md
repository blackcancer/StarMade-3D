# StarMade-3D 1.5.0

This release speeds up repeated section cuts and cold browser loads. The
viewer overlaps 4K texture decoding with scene preparation, reuses unchanged
meshes and batches repeated opaque LODs in directional shadow passes.

Across five local cold loads per version, median time to the first detailed
render fell from 12.28 to 11.05 seconds on Isanth B and from 20.26 to
12.49 seconds on Trade Outpost. All 40 captures matched their reference views.
See the [benchmark conditions](https://github.com/blackcancer/StarMade-3D/blob/v1.5.0/docs/inspection-performance.md).

The optional Node geometry host now uses Decoder 2.5.4. Use
`loadStarMadeGeometryResources` to share historical definitions, orientation
data and side normals. Regenerate affected LOD caches after upgrading.

```sh
npm install starmade-3d@1.5.0 three@0.164.1
# Only for the optional Node geometry host
npm install https://github.com/blackcancer/StarMade-Decoder/releases/download/v2.5.4/starmade-decoder-2.5.4.tgz
```

For GitHub Packages use `@blackcancer/starmade-3d@1.5.0`.
See the [installation guide](https://github.com/blackcancer/StarMade-3D/tree/v1.5.0#install)
and [validation notes](https://github.com/blackcancer/StarMade-3D/blob/v1.5.0/docs/v1.5.0-validation.md).
The host supplies StarMade assets and shaders.
