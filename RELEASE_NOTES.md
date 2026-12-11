# StarMade-3D 1.2.0

- Local light follows the shape of slabs, slopes, grates and pipes. Grates
  cast shadows through their actual geometry, and their exposed faces receive
  direct and reflected light.
- The directional shadow pass respects material groups and alpha cutouts.
  Opposing light sources retain their colors on LOD faces.
- Isanth loads lossless 4K atlases and reuses geometry and lighting work. The
  corrected scene's median cold start fell from 22.44 s to 11.57 s in three
  Chromium runs per build. The grate, slab and pipe views match pixel for pixel
  across the optimization.
- Development and integration now use StarMade-Decoder 2.3.0.

## Install

```sh
npm install starmade-3d@1.2.0 three@0.164.1
```

Install from [npmjs](https://www.npmjs.com/package/starmade-3d/v/1.2.0),
[GitHub Packages](https://github.com/blackcancer/StarMade-3D/pkgs/npm/starmade-3d),
or the attached `starmade-3d-1.2.0.tgz`. The GitHub Packages distribution uses
`@blackcancer/starmade-3d` in imports. See the [installation guide](README.md#install).

The host supplies shaders, textures, models and blueprints from its StarMade
installation. [Asset setup](docs/assets.md)

[Changelog](CHANGELOG.md) · [Release validation](docs/v1.2.0-validation.md) ·
[Isanth performance](docs/performance-2026-12-11.md)
