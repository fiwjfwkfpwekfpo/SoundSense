import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
/*
 * ONNX Runtime for the DJ mode. The npm package carries every platform and downloads GPU
 * libraries, so only the CPU files of one platform are unpacked: .toolchain/onnx-<platform>/.
 */
const VERSION = '1.31.1';
const PACKAGES = { 'onnxruntime-node': 'sha512-ijnSghbDHVWaQ2nDPmVccPlCHI8kH1Mx1aJ4a/qzRP16bBcVs4E3EqZQKZCkhWnbqN1tuQWxagimFtDpbPYYQw==', 'onnxruntime-common': 'sha512-F+nnYNiQtmNJ95V6R/isBJqiVpdANCrsMEg1OaF+Bkbl3GAtzWLR7Ng17Ld0QtYtYJyotOHPJzOQn1Y6PLZjpg==' };
const FILES = { linux: ['libonnxruntime.so.1', 'onnxruntime_binding.node'], win32: ['onnxruntime.dll', 'DirectML.dll', 'onnxruntime_binding.node'] };
const root = fileURLToPath(new URL('../../', import.meta.url)), target = process.argv[2] ?? process.platform;
if (!FILES[target]) throw new Error('Expected linux or win32');
const out = resolve(root, '.toolchain', `onnx-${target}`), marker = resolve(out, 'version');
if (await readFile(marker, 'utf8').then(text => text.trim() === VERSION, () => false)) { console.log(`ONNX Runtime ${VERSION} is ready.`); process.exit(0); }
await rm(out, { recursive: true, force: true });
for (const [name, integrity] of Object.entries(PACKAGES)) {
  const url = `https://registry.npmjs.org/${name}/-/${name}-${VERSION}.tgz`;
  console.log(`Downloading ${name} ${VERSION}…`);
  const response = await fetch(url); if (!response.ok) throw new Error(`Download failed: ${url} → ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (`sha512-${createHash('sha512').update(data).digest('base64')}` !== integrity) throw new Error(`${name}: wrong checksum`);
  const temp = resolve(root, '.toolchain', `${name}.tmp`), archive = `${temp}.tgz`;
  await rm(temp, { recursive: true, force: true }); await mkdir(temp, { recursive: true }); await writeFile(archive, data);
  if (spawnSync('tar', ['-xzf', archive, '-C', temp], { stdio: 'inherit' }).status !== 0) throw new Error('Cannot unpack');
  const from = resolve(temp, 'package'), to = resolve(out, 'node_modules', name);
  await mkdir(to, { recursive: true });
  for (const item of ['package.json', 'dist']) await cp(resolve(from, item), resolve(to, item), { recursive: true, filter: source => !/\.(map|d\.ts|min\.js|mjs)$/.test(source) && !/dist\/esm/.test(source) });
  if (name === 'onnxruntime-node') for (const file of FILES[target]) await cp(resolve(from, `bin/napi-v6/${target}/x64`, file), resolve(to, `bin/napi-v6/${target}/x64`, file));
  await rm(temp, { recursive: true, force: true }); await rm(archive, { force: true });
}
const license = await fetch(`https://raw.githubusercontent.com/microsoft/onnxruntime/v${VERSION}/LICENSE`); if (!license.ok) throw new Error('License not found');
await writeFile(resolve(out, 'LICENSE'), await license.text());
await writeFile(resolve(out, 'package.json'), '{ "private": true }\n'); await writeFile(marker, `${VERSION}\n`);
console.log(`ONNX Runtime ${VERSION} for ${target} is in ${out}`);
