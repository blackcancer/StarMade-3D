# StarMade-3D 1.6.0

- Trace local block lighting with WebGPU or the CPU fallback. Both paths preserve the order of lighting calculations.
- Reuse segment geometry, handle directional light transmission in a single pass and generate inspection arrays on demand.
- Use the optional renderOnly mode to reduce worker transfers for cube-only structures.

On Piratestation Beta, the latest geometry and volume changes reduced CPU bake time from 59.22 to 32.00 seconds compared with the preceding development build. The geometry buffers, lighting textures and reference image matched. [Measurements and limitations](https://github.com/blackcancer/StarMade-3D/blob/v1.6.0/docs/native-light-webgpu.md)

Install with `npm install starmade-3d@1.6.0 three@0.164.1`. The optional Node geometry host uses Decoder 2.5.4. Game assets remain external.
