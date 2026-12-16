import { readBlueprintLod } from './scripts/lod/prepare.mjs';
import { gzipSync } from 'node:zlib';
import { BlueprintGeometryHost, GeometryView, loadStarMadeGeometryResources } from './src/node/geometry.js';
import { streamStarMadePackedInspection, encodeStarMadeInspectionFrame } from './src/index.js';
import { acceptsBlueprintGzip, sendBlueprintStream } from './scripts/blueprint-stream.mjs';
import { readShaderCorpus } from './scripts/shader-corpus.mjs';
import { functionalBlockFromElementInfo, STARMADE_FUNCTIONAL_SOURCE } from "./src/inspection/functional.js";
import { inspectionBlueprintEntities } from "./src/inspection/blueprint.js";
import { defineConfig, type Logger } from "vite";
import { createReadStream, existsSync } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ServerResponse } from "node:http";
import { isAbsolute, normalize, relative, resolve } from "node:path";

import { resolveBlockTextureAsset } from "./scripts/block-texture-asset.mjs";
import { readCompactAtlas } from './scripts/atlas-transfer-cache.mjs';

const starmadeRoot = process.env.STARMADE_DIR ? resolve(process.env.STARMADE_DIR) : "";
const blockTextureRoot = resolve(starmadeRoot, "data/textures/block");
const customBlockTextureRoot = resolve(starmadeRoot, "customBlockTextures");
const customBlockTextureTemplateRoot = resolve(starmadeRoot, "data/textures/customTemplates");
const configRoot = resolve(starmadeRoot, "data/config");
const atlasTransferCache = resolve(process.env.STARMADE_ATLAS_CACHE ?? 'validation/atlas-transfer-cache');
const lodModelRoot = resolve(starmadeRoot, "data/models/lod");
const isanthBlueprintRoot = resolve(
  starmadeRoot,
  "blueprints/Isanth Type-PNR-25-B"
);

export default defineConfig({
  root: "examples/visual-test",
  plugins: [
    {
      name: "starmade-dev-assets",
      configureServer(server) {
        let geometry: BlueprintGeometryHost | undefined;
        server.httpServer?.once('close', () => { void geometry?.close(); });
        if (!starmadeRoot || !existsSync(resolve(starmadeRoot, "data/config/BlockConfig.xml"))) {
          throw new Error("Set STARMADE_DIR to a real StarMade installation (data/config/BlockConfig.xml is required)");
        }
        server.middlewares.use('/starmade-assets/shaders.json', (_req, res) => {
          try { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(readShaderCorpus())); }
          catch (error) { res.statusCode = 500; res.end(String(error)); }
        });
        server.middlewares.use('/starmade-assets/display', (req, res, next) => {
          const assets: Record<string, [string, string]> = {
            '/Monda-Regular.ttf': ['data/font/Monda-Regular.ttf', 'font/ttf'],
            ...Object.fromEntries(['blue','red','green','yellow','purple'].map(color=>['/screen-gui-'+color+'.png',['data/image-resource/screen-gui-'+color+'.png','image/png'] as [string,string]]))
          };
          const asset = assets[req.url ?? ''];
          if (!asset) { next(); return; }
          res.setHeader('Content-Type', asset[1]);
          const stream = createReadStream(resolve(starmadeRoot, asset[0]));
          stream.on('error', next); stream.pipe(res);
        });
        server.middlewares.use("/starmade-assets/textures/block", async (req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          let requestPath: string;
          try { requestPath = decodeURIComponent(req.url.split("?")[0] ?? ""); }
          catch (error) { next(error); return; }
          const asset = resolveBlockTextureAsset(blockTextureRoot, requestPath);
          if (!asset) {
            next();
            return;
          }

          if (requestPath.startsWith('/Default/256/') &&
            await sendCompactAtlas(req.url, res, asset, server.config.logger)) return;

          res.statusCode = 200;
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "no-cache");

          if (asset.encoding === "png") {
            streamZipEntryAsPng(asset.path, res, next, server.config.logger);
            return;
          }

          const legacyPng = new URL(req.url, 'http://localhost').searchParams.get('pngCompression') === 'default';
          streamTgaZipEntryAsPng(asset.path, res, next, server.config.logger, legacyPng);
        });

        server.middlewares.use("/starmade-assets/custom-block-textures", async (req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          let requestPath: string;
          try { requestPath = decodeURIComponent(req.url.split("?")[0] ?? ""); }
          catch (error) { next(error); return; }
          const assetPath = normalize(resolve(customBlockTextureRoot, `.${requestPath}`));
          const templatePath = normalize(resolve(customBlockTextureTemplateRoot, `.${requestPath}`));
          const resolvedPath =
            isPathInside(customBlockTextureRoot, assetPath) && existsSync(assetPath)
              ? assetPath
              : isPathInside(customBlockTextureTemplateRoot, templatePath) && existsSync(templatePath)
                ? templatePath
                : undefined;

          if (!resolvedPath || !resolvedPath.endsWith(".png")) {
            next();
            return;
          }

          if (/^\/256\/custom(?:_NRM)?\.png$/.test(requestPath) &&
            await sendCompactAtlas(req.url, res, { path: resolvedPath, encoding: 'png-file' }, server.config.logger)) return;

          res.statusCode = 200;
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "no-cache");
          createReadStream(resolvedPath).pipe(res);
        });

        server.middlewares.use("/starmade-assets/config", (req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          const requestPath = decodeURIComponent(req.url.split("?")[0] ?? "");

          if (requestPath === "/block-config.json") {
            void sendStarMadeBlockConfigJson(res, acceptsBlueprintGzip(req.headers['accept-encoding']), next);
            return;
          }

          const assetPath = normalize(resolve(configRoot, `.${requestPath}`));
          const isInsideRoot = isPathInside(configRoot, assetPath);

          if (!isInsideRoot || !assetPath.endsWith(".xml") || !existsSync(assetPath)) {
            next();
            return;
          }

          res.statusCode = 200;
          res.setHeader("Content-Type", "application/xml; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          createReadStream(assetPath).pipe(res);
        });

        server.middlewares.use("/starmade-assets/blueprints", (req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          const requestPath = decodeURIComponent(req.url.split("?")[0] ?? "");

          if (requestPath === "/isanth.lod.json") {
            const level = Number(new URL(req.url, 'http://localhost').searchParams.get('level') ?? 2);
            if (![1,2,4].includes(level)) { res.statusCode=400;res.end('Invalid LOD level');return; }
            void readBlueprintLod(isanthBlueprintRoot,{starmadeRoot}).then(data=>{
              if(!data){res.statusCode=404;res.end('LOD cache missing or stale');return;}
              const payload=JSON.stringify({...data,regions:data.regions.filter(region=>region.cellSize===level)});
              const bytes=gzipSync(payload);
              res.setHeader('Content-Type','application/json');res.setHeader('Content-Encoding','gzip');res.setHeader('Content-Length',bytes.length);
              res.setHeader('Cache-Control','no-cache');res.end(bytes);
            }).catch(next);
            return;
          }
          if (requestPath === "/isanth.stream" || requestPath === "/outpost.stream") {
            const folder = requestPath === "/outpost.stream"
              ? resolve(starmadeRoot, "blueprints-stations/shop/Trade Outpost") : isanthBlueprintRoot;
            const abort = new AbortController();
            res.on("close", () => abort.abort());
            const address = server.httpServer?.address();
            const port = typeof address === 'object' && address ? address.port : server.config.server.port;
            geometry ??= new BlueprintGeometryHost(resolve(process.env.STARMADE_SEGMENT_CACHE ?? 'validation/segments-' + port));
            const host = geometry;
            const view = new GeometryView();
            const eye = new URL(req.url, 'http://localhost').searchParams.get('camera')?.split(',').map(Number);
            if (eye?.length === 3 && eye.every(Number.isFinite)) {
              view.focus({x:eye[0], y:eye[1], z:eye[2]});
            }
            async function* grids() {
              const { segmentOptions } = await geometryResources();
              yield* host.stream(folder, { view, segmentOptions,
                signal: abort.signal, parallel: requestPath === '/outpost.stream'
              });
            }
            const source = streamStarMadePackedInspection(grids(), abort.signal);
            void sendBlueprintStream(res, source, encodeStarMadeInspectionFrame, abort.signal,
              acceptsBlueprintGzip(req.headers['accept-encoding'])
            ).catch(error => { if (res.headersSent) res.destroy(error); else next(error); });
            return;
          }
          if (requestPath !== "/isanth-smd3.json") {
            next();
            return;
          }

          void sendIsanthSmd3Json(res, next);
        });

        server.middlewares.use("/starmade-assets/models/lod", (req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          const requestPath = decodeURIComponent(req.url.split("?")[0] ?? "");
          const assetPath = normalize(resolve(lodModelRoot, `.${requestPath}`));
          const isInsideRoot = isPathInside(lodModelRoot, assetPath);
          const isAllowedAsset =
            assetPath.endsWith(".scene") ||
            assetPath.endsWith(".material") ||
            assetPath.endsWith(".mesh.xml") ||
            assetPath.endsWith(".png") ||
            assetPath.endsWith(".jpg") ||
            assetPath.endsWith(".jpeg");

          if (!isInsideRoot || !isAllowedAsset || !existsSync(assetPath)) {
            next();
            return;
          }

          res.statusCode = 200;
          res.setHeader("Content-Type", contentTypeForStarMadeAsset(assetPath));
          res.setHeader("Cache-Control", "no-cache");
          createReadStream(assetPath).pipe(res);
        });
      }
    }
  ],
  server: {
    host: "127.0.0.1",
    port: 8001,
    strictPort: true,
    allowedHosts: ["initsysrev.net", "51.77.212.16", "localhost", "127.0.0.1"]
  }
});

let cachedBlockConfig: { revision: string; body: string; gzip: Buffer } | undefined;

async function blockConfigRevision(): Promise<string> {
  const customDir = resolve(starmadeRoot, 'customBlockConfig');
  const paths = [resolve(configRoot, 'BlockConfig.xml'), resolve(configRoot, 'BlockTypes.properties'),
    customDir, resolve(customDir, 'BlockConfigImport.xml'),
    resolve(configRoot, 'BACKUP/BlockConfig.xml'), resolve(starmadeRoot, 'data/IcoVectors.bin')];
  const revisions = await Promise.all(paths.map(async (path, index) => {
    try {
      // Vanilla inputs may be links. Custom inputs must follow Decoder's
      // stricter policy even when a previous response can be reused.
      const file = await (index === 2 || index === 3 ? lstat : stat)(path, { bigint: true });
      if (index === 2 && (!file.isDirectory() || await realpath(path) !== path)) {
        throw new Error('Custom block directory is not a regular installation directory');
      }
      if (index === 3 && !file.isFile()) throw new Error('Custom block XML is not a regular file');
      return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }));
  return JSON.stringify(revisions);
}

let cachedResources: { revision: string } & ReturnType<typeof loadStarMadeGeometryResources> | undefined;

// Stream and catalogue requests can arrive in the same event loop turn.
// Share only the matching revision, and clear failed reads for the next request.
let pendingResources: { revision: string; task: ReturnType<typeof readResources> } | undefined;

async function geometryResources() {
  const revision = await blockConfigRevision();
  if (cachedResources?.revision === revision) return cachedResources;
  if (pendingResources?.revision === revision) return pendingResources.task;
  const task = readResources(revision);
  pendingResources = { revision, task };
  try { return await task; }
  finally { if (pendingResources?.task === task) pendingResources = undefined; }
}

async function readResources(revision: string) {
  const resources = loadStarMadeGeometryResources(starmadeRoot);
  if (await blockConfigRevision() !== revision) throw new Error('Block configuration changed during read');
  return cachedResources = { revision, ...resources };
}

async function sendStarMadeBlockConfigJson(
  res: ServerResponse,
  gzip: boolean,
  next: (error?: unknown) => void
): Promise<void> {
  try {
    const { revision, catalogue } = await geometryResources();
    let payload = cachedBlockConfig;
    if (payload?.revision !== revision) {
      const elementInfo = Array.from(catalogue, block => catalogue.getElementInfoById(block.id)!);
      const body = JSON.stringify({
        source: "StarMade-Decoder BlockElementInfo",
        elementInfo: elementInfo.map(serializeBlockElementInfoForClient),
        functionalSource: STARMADE_FUNCTIONAL_SOURCE,
        functional: elementInfo.map(functionalBlockFromElementInfo)
      });
      if (await blockConfigRevision() !== revision) throw new Error('Block configuration changed during read');
      payload = cachedBlockConfig = { revision, body, gzip: gzipSync(body, { level: 1 }) };
    }

    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Vary", "Accept-Encoding");
    if (gzip) res.setHeader("Content-Encoding", "gzip");
    const body = gzip ? payload.gzip : payload.body;
    res.setHeader("Content-Length", Buffer.byteLength(body));
    res.end(body);
  } catch (error) {
    next(error);
  }
}

interface StarMadeDecoderBlockElementInfo {
  readonly block: StarMadeDecoderBlockDefinition;
  readonly identity: {
    readonly id: number;
    readonly typeName: string;
    readonly name: string;
  };
  readonly render: {
    readonly style: { readonly id: number };
    readonly textureIds: readonly number[];
    readonly transparent: boolean;
    readonly animated: boolean;
    readonly individualSides: number;
    readonly sideTexturesPointToOrientation: boolean;
    readonly hasActivationTexture: boolean;
    readonly extendedTexture: boolean;
    readonly drawOnlyInBuildMode: boolean;
    readonly resourceInjection: { readonly index: number; readonly key?: string };
    readonly lightSource: boolean;
    readonly lightSourceColor: readonly number[];
    readonly lodShape: string;
    readonly lodShapeActive: string;
    readonly lodShapeStyle: number;
  };
  readonly logic: {
    readonly canActivate: boolean;
    readonly drawLogicConnection: boolean;
    readonly signal: boolean;
    readonly signaledByRail: boolean;
    readonly button: boolean;
  };
  readonly collision: {
    readonly lodCollisionPhysical: boolean;
  };
  readonly chamber: {
    readonly specific: boolean;
  };
}

interface StarMadeDecoderBlockDefinition {
  readonly id: number;
  readonly name: string;
  readonly hp: number;
  readonly slab: number;
  readonly slabIds: readonly number[];
  readonly xmlTypeName: string;
}

function serializeBlockElementInfoForClient(info: StarMadeDecoderBlockElementInfo): StarMadeDecoderBlockElementInfo {
  return {
    block: {
      id: info.block.id,
      name: info.block.name,
      hp: info.block.hp,
      slab: info.block.slab,
      slabIds: info.block.slabIds,
      xmlTypeName: info.block.xmlTypeName
    },
    identity: {
      id: info.identity.id,
      typeName: info.identity.typeName,
      name: info.identity.name
    },
    render: {
      style: { id: info.render.style.id },
      textureIds: info.render.textureIds,
      transparent: info.render.transparent,
      animated: info.render.animated,
      individualSides: info.render.individualSides,
      sideTexturesPointToOrientation: info.render.sideTexturesPointToOrientation,
      hasActivationTexture: info.render.hasActivationTexture,
      extendedTexture: info.render.extendedTexture,
      drawOnlyInBuildMode: info.render.drawOnlyInBuildMode,
      resourceInjection: {
        index: info.render.resourceInjection.index,
        key: info.render.resourceInjection.key
      },
      lightSource: info.render.lightSource,
      lightSourceColor: info.render.lightSourceColor,
      lodShape: info.render.lodShape,
      lodShapeActive: info.render.lodShapeActive,
      lodShapeStyle: info.render.lodShapeStyle
    },
    logic: {
      canActivate: info.logic.canActivate,
      drawLogicConnection: info.logic.drawLogicConnection,
      signal: info.logic.signal,
      signaledByRail: info.logic.signaledByRail,
      button: info.logic.button
    },
    collision: {
      lodCollisionPhysical: info.collision.lodCollisionPhysical
    },
    chamber: {
      specific: info.chamber.specific
    }
  };
}

async function sendIsanthSmd3Json(
  res: { statusCode: number; setHeader(name: string, value: string): void; end(data: string): void },
  next: (error?: unknown) => void
): Promise<void> {
  try {
    const { parseBlueprintFolder, registerAllFactories } = await import("starmade-decoder");
    // Blueprint metadata contains SERIALIZABLE tags, including docked-entity transforms.
    registerAllFactories();
    const { segmentOptions } = await geometryResources();
    const blueprint = parseBlueprintFolder(isanthBlueprintRoot, { segmentOptions });
    const entities = inspectionBlueprintEntities(blueprint.root, "isanth/0");
    const root = entities[0];

    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.end(
      JSON.stringify({
        headerVersion: root?.headerVersion ?? 0,
        usedSlots: entities.reduce((total, entity) => total + entity.usedSlots, 0),
        segments: root?.segments ?? [],
        entities
      })
    );
  } catch (error) {
    next(error);
  }
}

function isPathInside(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate);

  return relativePath !== "" && !relativePath.startsWith("..") && !isAbsolute(relativePath);
}

function contentTypeForStarMadeAsset(path: string): string {
  if (path.endsWith(".png")) {
    return "image/png";
  }

  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) {
    return "image/jpeg";
  }

  if (path.endsWith(".material")) {
    return "text/plain; charset=utf-8";
  }

  return "application/xml; charset=utf-8";
}

async function sendCompactAtlas(url: string, res: ServerResponse,
  asset: { path: string; encoding: string }, logger: Logger): Promise<boolean> {
  try {
    if (new URL(url, 'http://localhost').searchParams.get('atlasTransfer') !== 'webp') return false;
    const bytes = await readCompactAtlas(atlasTransferCache, asset);
    if (!bytes) return false;
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', bytes.byteLength);
    res.setHeader('Cache-Control', 'no-cache');
    res.end(bytes);
    return true;
  } catch (error) {
    logger.warn(`Atlas transfer cache unavailable: ${String(error)}`);
    return false;
  }
}

function streamZipEntryAsPng(
  zipPath: string,
  res: ServerResponse,
  next: (error?: unknown) => void,
  logger: Logger
): void {
  const unzip = spawn("unzip", ["-p", zipPath], { stdio: ["ignore", "pipe", "pipe"] });

  streamChildProcessToResponse(unzip, res, next, logger, `unzip ${zipPath}`);
}

function streamTgaZipEntryAsPng(
  zipPath: string,
  res: ServerResponse,
  next: (error?: unknown) => void,
  logger: Logger,
  legacyPng: boolean
): void {
  const unzip = spawn("unzip", ["-p", zipPath], { stdio: ["ignore", "pipe", "pipe"] });
  // PNG compression changes only the wire encoding. Preserve all four native
  // channels, including material values in RGB when alpha is zero.
  const png = legacyPng ? [] : ['-define', 'png:compression-level=4'];
  const convert = spawn("magick", ["tga:-", ...png, "png32:-"], { stdio: ["pipe", "pipe", "pipe"] });
  let done = false;

  const cleanup = (): void => {
    if (done) {
      return;
    }

    done = true;
    killProcess(unzip);
    killProcess(convert);
  };
  const fail = (error: unknown): void => {
    if (done) {
      return;
    }

    done = true;
    res.off("close", cleanup);
    killProcess(unzip);
    killProcess(convert);
    next(error);
  };

  res.on("close", cleanup);
  unzip.stderr.on("data", (chunk) => logger.warn(String(chunk)));
  convert.stderr.on("data", (chunk) => logger.warn(String(chunk)));
  unzip.on("error", fail);
  convert.on("error", fail);
  unzip.stdout.on("error", fail);
  convert.stdout.on("error", fail);
  convert.stdin.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") {
      fail(error);
    }
  });
  unzip.on("close", (code, signal) => {
    if (done) {
      return;
    }

    if (code !== 0) {
      fail(new Error(`unzip ${zipPath} exited with ${formatProcessExit(code, signal)}`));
      return;
    }

    if (!convert.stdin.destroyed) {
      convert.stdin.end();
    }
  });
  convert.on("close", (code, signal) => {
    if (done) {
      return;
    }

    done = true;
    res.off("close", cleanup);

    if (code !== 0) {
      next(new Error(`magick tga:- png32:- exited with ${formatProcessExit(code, signal)}`));
      return;
    }

    if (!res.writableEnded) {
      res.end();
    }
  });

  unzip.stdout.pipe(convert.stdin);
  convert.stdout.pipe(res, { end: false });
}

function streamChildProcessToResponse(
  child: ChildProcessWithoutNullStreams,
  res: ServerResponse,
  next: (error?: unknown) => void,
  logger: Logger,
  label: string
): void {
  let done = false;
  const cleanup = (): void => {
    if (!done) {
      done = true;
      killProcess(child);
    }
  };
  const fail = (error: unknown): void => {
    if (done) {
      return;
    }

    done = true;
    res.off("close", cleanup);
    killProcess(child);
    next(error);
  };

  res.on("close", cleanup);
  child.stderr.on("data", (chunk) => logger.warn(String(chunk)));
  child.on("error", fail);
  child.stdout.on("error", fail);
  child.on("close", (code, signal) => {
    if (done) {
      return;
    }

    done = true;
    res.off("close", cleanup);

    if (code !== 0) {
      next(new Error(`${label} exited with ${formatProcessExit(code, signal)}`));
      return;
    }

    if (!res.writableEnded) {
      res.end();
    }
  });
  child.stdout.pipe(res, { end: false });
}

function killProcess(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
  }
}

function formatProcessExit(code: number | null, signal: NodeJS.Signals | null): string {
  return code === null ? `signal ${signal ?? "unknown"}` : `code ${code}`;
}
