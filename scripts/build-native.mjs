import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, existsSync, statSync } from 'node:fs';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'native/Capture.swift'), plist = join(root, 'native/Info.plist'), output = join(root, '.local/sonora-capture');
mkdirSync(join(root, '.local'), { recursive: true });
if (!existsSync(output) || Math.max(statSync(source).mtimeMs, statSync(plist).mtimeMs) > statSync(output).mtimeMs) {
  const result = spawnSync('xcrun', ['swiftc', source, '-o', output, '-framework', 'CoreAudio', '-framework', 'AppKit', '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], { stdio: 'inherit', env: { ...process.env, CLANG_MODULE_CACHE_PATH: join(root, '.local/clang-cache') } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const imagePlist=join(root,'native/ImagesInfo.plist');
const imageSource=join(root,'native/Images.swift'),imageOutput=join(root,'.local/sonora-images');
if(!existsSync(imageOutput)||Math.max(statSync(imageSource).mtimeMs,statSync(imagePlist).mtimeMs)>statSync(imageOutput).mtimeMs){const result=spawnSync('xcrun',['swiftc',imageSource,'-o',imageOutput,'-framework','AppKit','-framework','ScreenCaptureKit','-framework','ImageIO','-framework','UniformTypeIdentifiers','-Xlinker','-sectcreate','-Xlinker','__TEXT','-Xlinker','__info_plist','-Xlinker',imagePlist],{stdio:'inherit',env:{...process.env,CLANG_MODULE_CACHE_PATH:join(root,'.local/clang-cache')}});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}

const mediaSource=join(root,'native/MediaImport.swift'),mediaOutput=join(root,'.local/memora-media-import');
if(!existsSync(mediaOutput)||statSync(mediaSource).mtimeMs>statSync(mediaOutput).mtimeMs){
  const result=spawnSync('xcrun',['swiftc','-parse-as-library',mediaSource,'-o',mediaOutput,'-framework','AVFoundation'],{stdio:'inherit',env:{...process.env,CLANG_MODULE_CACHE_PATH:join(root,'.local/clang-cache')}});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status||1);
}

await import('./build-status.mjs');
