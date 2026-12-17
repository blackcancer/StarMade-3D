import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const root = process.cwd();
const work = mkdtempSync(join(tmpdir(), 'starmade-package-consumer-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (command, args, cwd = work) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 180000 });
try {
  const packed = JSON.parse(run(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', work], root))[0];
  assert.equal(packed.name, 'starmade-3d'); assert.equal(packed.version, JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version);
  for (const f of packed.files) assert(!/(^|\/)(node_modules|tests|samples|artifacts|\.git|audit-|validation)/.test(f.path), f.path);
  for (const name of ['docs/inspection-performance.md', 'docs/v1.6.0-validation.md', 'docs/native-light-webgpu.md', 'docs/v1.5.0-validation.md', 'docs/v1.4.2-validation.md', 'docs/v1.4.1-validation.md', 'docs/v1.4.0-validation.md', 'docs/viewer.md', 'docs/assets.md', 'docs/api-stability.md', 'docs/inspection-api.md', 'docs/display-module.md', 'docs/blueprint-lod.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md']) assert(packed.files.some(f => f.path === name), `Missing ${name}`);
  writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', join(work, packed.filename), 'three@0.164.1', '@types/three@0.164.1']);
  const consumer = `import assert from 'node:assert/strict';
import { Matrix4, Group } from 'three';
import { prepareNativeBake, executeBakeJob, bakeTransfers, createViewerInspection, StarMadeViewer, createNativeViewerScene, InspectionDocument, InspectionScene, STARMADE_SHADER_SOURCES, createStarMadeCubeShaderMaterial, setStarMadeShaderSources, inspectEntityHierarchy, resolveStarMadeRailPose, StarMadeDisplayValues, STARMADE_DISPLAY_VARIABLES, parseStarMadeDisplayText, createStarMadeDisplayPanel, streamStarMadeInspection, encodeStarMadeInspectionFrame, readStarMadeInspectionStream, createStarMadeBlueprintLod, createStarMadeBlueprintLodScene } from 'starmade-3d';
import { getStarMadeLodCacheDirectory, buildStarMadeLodCache, readStarMadeLodCache } from 'starmade-3d/node';
for (const api of [StarMadeViewer, prepareNativeBake, executeBakeJob, bakeTransfers, createViewerInspection]) assert.equal(typeof api,'function');
assert.equal(typeof createNativeViewerScene,'function');
const values = new StarMadeDisplayValues(); values.set('ship', {power:12, shieldHp0:900});
assert.equal(parseStarMadeDisplayText('[power] / [shieldHp0]', values.forEntity('ship').resolve).text,'12 / 900');
assert.equal(STARMADE_DISPLAY_VARIABLES.length,56); assert.equal(typeof createStarMadeDisplayPanel,'function');
assert.equal(Object.keys(STARMADE_SHADER_SOURCES).length,0);
assert.throws(()=>createStarMadeCubeShaderMaterial(), /shader source/);
setStarMadeShaderSources({'data/shader/consumer.vert':'void main() {}'});
const doc = new InspectionDocument('consumer',0,[{id:'root',blocks:[{position:[0,0,0],state:{type:1,hp:100,orientation:0,active:false}}]}, {id:'dock',parentId:'root',transform:new Matrix4().makeRotationY(.5).toArray(),blocks:[]}]);
let released=0; const view = new InspectionScene(()=>({object:new Group(),dispose(){released++}}));
view.sync(doc); assert.equal(view.root.isGroup,true); assert.equal(inspectEntityHierarchy(doc)[1].depth,1);
const next=doc.apply(0,[{kind:'block',ref:{entityId:'root',position:[0,0,0]},state:null}]);
assert.equal(view.sync(next).lighting,true);assert.equal(released,1);view.dispose();assert.equal(typeof resolveStarMadeRailPose,'function');
async function* input() { yield {kind:'entity',path:'ship',parentPath:null,name:'ship'}; yield {kind:'segment',entityPath:'ship',x:0,y:0,z:0,headerVersion:6,words:new Uint32Array(32768)}; yield {kind:'end',status:'complete',diagnostics:[]}; }
async function* frames() { for await(const event of streamStarMadeInspection(input())) yield encodeStarMadeInspectionFrame(event); }
const events=[];for await(const event of readStarMadeInspectionStream(frames()))events.push(event);
assert.deepEqual(events.map(e=>e.kind),['entity','segment','end']);assert.equal(events[1].segment.blockCount,0);
assert.equal(getStarMadeLodCacheDirectory('/data/ship.0.0.0.smd3'),'/data/ship.0.0.0');
assert.equal(typeof buildStarMadeLodCache,'function');assert.equal(typeof readStarMadeLodCache,'function');
const lod=createStarMadeBlueprintLod({segments:[],cellSize:2});assert.equal(lod.triangleCount,0);
const lodView=createStarMadeBlueprintLodScene({entities:[],regions:[]});assert.equal(lodView.root.isGroup,true);lodView.dispose();
console.log('consumer imports, shared Three.js, external shaders, sync and disposal PASS');`;
  writeFileSync(join(work, 'consumer.mjs'), consumer); const output = run(process.execPath, ['consumer.mjs']);
  writeFileSync(join(work, 'consumer.ts'), `import { getStarMadeLodCacheDirectory, type StarMadeLodCacheOptions } from 'starmade-3d/node';\nimport { createStarMadeBlueprintLod, type StarMadeBlueprintLodSceneData } from 'starmade-3d';\nconst cache:StarMadeLodCacheOptions={sourcePath:'ship.smd3',configurationKey:'hash'};const lod:StarMadeBlueprintLodSceneData={entities:[],regions:[]};void getStarMadeLodCacheDirectory;void createStarMadeBlueprintLod;void cache;void lod;\nimport { prepareNativeBake, executeBakeJob, bakeTransfers, createViewerInspection, StarMadeViewer, createNativeViewerScene, InspectionDocument, InspectionScene, type BlockReference, loadStarMadeShaderSources, StarMadeDisplayValues, type StarMadeDisplayPanelOptions, streamStarMadeInspection, type StarMadeBlueprintStreamEvent } from 'starmade-3d';\nimport { Group } from 'three';\nconst ref: BlockReference={entityId:'root',position:[0,0,0]};\nconst view=new InspectionScene(()=>({object:new Group(),dispose(){}}));\nview.sync(new InspectionDocument('typed',0,[]));\nconst values=new StarMadeDisplayValues();values.set('ship',{power:42});const options:Pick<StarMadeDisplayPanelOptions,'values'>={values:values.forEntity('ship')};const stream: AsyncIterable<StarMadeBlueprintStreamEvent> = { async *[Symbol.asyncIterator]() { yield {kind:'end',status:'complete',diagnostics:[]}; } };void streamStarMadeInspection(stream);void options;void ref;void loadStarMadeShaderSources;\n`);
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', 'consumer.ts']);
  const tree = JSON.parse(run(npm, ['ls', 'three', '--json']));
  assert.equal(tree.dependencies.three.version,'0.164.1');
  const installed = readFileSync(join(work,'node_modules/starmade-3d/dist/shaders/sources.js'),'utf8');
  assert(!installed.includes('gl_FragColor')); assert(installed.length<6000);
  // Keep the first installation independent of the optional Decoder peer.
  const decoder = JSON.parse(readFileSync(join(root, 'references.lock.json'), 'utf8')).decoder.version;
  const manifest = JSON.parse(readFileSync(join(work, 'node_modules/starmade-3d/package.json'), 'utf8'));
  assert.equal(manifest.peerDependencies['starmade-decoder'], '^' + decoder);
  assert.equal(manifest.peerDependenciesMeta['starmade-decoder'].optional, true);
  // Decoder 2.5.4 is distributed as a GitHub release asset.
  const archive = 'starmade-decoder-' + decoder + '.tgz';
  run('curl', ['-fsSL', '--retry', '3', '--output', archive,
    'https://github.com/blackcancer/StarMade-Decoder/releases/download/v' + decoder + '/' + archive]);
  assert.equal(createHash('sha256').update(readFileSync(join(work, archive))).digest('hex'),
    '167c229212a91b234aae4f34c500cda8da7f06296938fe33742fde411281d080');
  run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', './' + archive]);
  assert.equal(JSON.parse(readFileSync(join(work,'node_modules/starmade-decoder/package.json'),'utf8')).version, decoder);
  run(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { BlueprintGeometryHost, GeometryView, loadStarMadeGeometryResources } from 'starmade-3d/node/geometry';
    assert.equal(typeof loadStarMadeGeometryResources, 'function');
    const host = new BlueprintGeometryHost('./cache', 1);
    try {
      const view = new GeometryView();
      view.focus({ x: 0, y: 0, z: 0 });
      assert.equal(typeof view.selection.priority, 'function');
    } finally { await host.close(); }
  `]);
  const report = { ok:true, decoder, package:packed.filename, size:packed.size, unpackedSize:packed.unpackedSize, files:packed.files.length, integrity:packed.integrity, output, types:true, noBundledShaderCorpus:true };
  const outputDirectory=process.env.STARMADE_PACKAGE_OUTPUT ?? 'validation/v1';
  mkdirSync(outputDirectory, { recursive:true }); writeFileSync(join(outputDirectory,'package.json'),JSON.stringify(report,null,2)+'\n'); console.log(JSON.stringify(report,null,2));
} finally { rmSync(work,{recursive:true,force:true}); }
