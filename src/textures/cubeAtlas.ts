import {
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  Texture,
  TextureLoader,
  type Wrapping
} from "three";
import { ClampToEdgeWrapping } from "three";
import { createStarMadeCubeAtlasLayout, type StarMadeCubeAtlasLayout } from "../starmade/atlas.js";

export interface StarMadeCubeTexturePack {
  readonly layout: StarMadeCubeAtlasLayout;
  readonly layers: ReadonlyMap<number, Texture>;
  readonly normalLayers?: ReadonlyMap<number, Texture>;
  readonly overlay?: Texture;
}

export interface StarMadeCubeTexturePackOptions {
  readonly baseUrl: string;
  readonly customBaseUrl?: string;
  readonly pack?: string;
  readonly tileSize?: number;
  readonly includeCustom?: boolean;
  readonly includeOverlay?: boolean;
  readonly includeNormals?: boolean;
  readonly textureLoader?: TextureLoader;
  /** Request color, normal and overlay images together. */
  readonly parallel?: boolean;
  readonly wrapS?: Wrapping;
  readonly wrapT?: Wrapping;
}

export async function loadStarMadeCubeTexturePack(
  options: StarMadeCubeTexturePackOptions
): Promise<StarMadeCubeTexturePack> {
  const tileSize = options.tileSize ?? 64;
  const pack = options.pack ?? "Default";
  const loader = options.textureLoader ?? new TextureLoader();
  const layout = createStarMadeCubeAtlasLayout(tileSize);
  const layerEntries = layout.layers.filter((layer) => options.includeCustom !== false || layer.layer !== 7);
  const layers = new Map<number, Texture>();

  const loadColors = () => Promise.all(
    layerEntries.map(async (layer) => {
      const texture = await loadTexture(loader, cubeTextureLayerUrl(options, pack, tileSize, layer.name, layer.layer));
      configureStarMadeTexture(texture, options);
      layers.set(layer.layer, texture);
    })
  );

  async function loadNormals(): Promise<Map<number, Texture> | undefined> {
    if (!options.includeNormals) return undefined;
    const loadedNormals = new Map<number, Texture>();

    await Promise.all(
      layerEntries.map(async (layer) => {
        const texture = await loadOptionalTexture(
          loader,
          cubeTextureLayerUrl(options, pack, tileSize, `${layer.name}_NRM`, layer.layer)
        );

        if (texture) {
          configureStarMadeTexture(texture, options);
          loadedNormals.set(layer.layer, texture);
        }
      })
    );
    return loadedNormals;
  }

  async function loadOverlay(): Promise<Texture | undefined> {
    if (options.includeOverlay === false) return undefined;
    const overlay = await loadTexture(loader, cubeTextureUrl(options.baseUrl, pack, tileSize, layout.overlayName));
    configureStarMadeTexture(overlay, options);
    return overlay;
  }

  if (options.parallel) {
    const [, normalLayers, overlay] = await Promise.all([loadColors(), loadNormals(), loadOverlay()]);
    return { layout, layers, normalLayers, overlay };
  }

  await loadColors();
  const normalLayers = await loadNormals();
  const overlay = await loadOverlay();
  return { layout, layers, normalLayers, overlay };
}

export function cubeTextureUrl(baseUrl: string, pack: string, tileSize: number, name: string): string {
  const cleanBase = baseUrl.replace(/\/+$/g, "");
  return `${cleanBase}/${encodeURIComponent(pack)}/${tileSize}/${name}.png`;
}

export function customCubeTextureUrl(baseUrl: string, tileSize: number, name: string): string {
  const cleanBase = baseUrl.replace(/\/+$/g, "");
  return `${cleanBase}/${tileSize}/${name}.png`;
}

function cubeTextureLayerUrl(
  options: StarMadeCubeTexturePackOptions,
  pack: string,
  tileSize: number,
  name: string,
  layer: number
): string {
  if (layer === 7 && options.customBaseUrl) {
    return customCubeTextureUrl(options.customBaseUrl, tileSize, name);
  }

  return cubeTextureUrl(options.baseUrl, pack, tileSize, name);
}

function configureStarMadeTexture(texture: Texture, options: StarMadeCubeTexturePackOptions): void {
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.wrapS = options.wrapS ?? ClampToEdgeWrapping;
  texture.wrapT = options.wrapT ?? ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
}

function loadTexture(loader: TextureLoader, url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

function loadOptionalTexture(loader: TextureLoader, url: string): Promise<Texture | undefined> {
  return new Promise((resolve) => {
    loader.load(url, resolve, undefined, () => resolve(undefined));
  });
}
