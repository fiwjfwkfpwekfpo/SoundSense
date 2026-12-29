import { existsSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import manifest from '../../package.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../', import.meta.url));
const [command = 'apk', ...args] = process.argv.slice(2);
const compileOnly = args.includes('--compile-only');
const buildType = args.includes('--debug') || command !== 'apk' ? 'debug' : 'release';
if (!['apk', 'run', 'test'].includes(command) || (command !== 'apk' && compileOnly) || args.some(arg => !['--debug', '--compile-only'].includes(arg))) throw new Error('Usage: node scripts/build/android.mjs apk|run|test [--debug] [--compile-only]');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || resolve(root, '.toolchain/android-sdk');
const jdk = process.env.JAVA_HOME || resolve(root, '.toolchain/jdk-21');
if (!existsSync(sdk) || !existsSync(jdk)) throw new Error('Run npm run android:setup, or set ANDROID_HOME and JAVA_HOME.');
// Preserve the certificate used by earlier local releases; never generate or replace a key.
const legacyHome = [join(homedir(), '.config/.android'), join(homedir(), '.android')].find(path => existsSync(join(path, 'debug.keystore')));
const androidUserHome = process.env.ANDROID_USER_HOME || legacyHome;
const signingStore = process.env.SS_ANDROID_KEYSTORE || (androidUserHome && join(androidUserHome, 'debug.keystore'));
if (buildType === 'release' && !compileOnly && (!signingStore || !existsSync(signingStore))) throw new Error('Release signing key missing. Set SS_ANDROID_KEYSTORE and signing credentials, or use --debug for a development APK.');
const env = { ...process.env, ...(androidUserHome ? { ANDROID_USER_HOME: androidUserHome } : {}), ...(signingStore ? { SS_ANDROID_KEYSTORE: signingStore } : {}), ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk, JAVA_HOME: jdk, PATH: `${jdk}/bin:${sdk}/platform-tools:${process.env.PATH}` };
function run(cmd, list, cwd = root) {
  const result = spawnSync(cmd, list, { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// The release builds the web part once for every platform.
if (!process.env.SS_WEB_READY) run(process.execPath, ['scripts/build/web.mjs', 'build']);
if (!existsSync(resolve(root, 'android'))) run('npx', ['cap', 'add', 'android']);
writeFileSync(resolve(root, 'android/local.properties'), `sdk.dir=${sdk.replaceAll('\\', '\\\\')}\n`);
run('npx', ['cap', 'sync', 'android']);
const variant = buildType === 'release' ? 'Release' : 'Debug';
if (command === 'test') {
  run('./gradlew', [':app:testDebugUnitTest', '--console=plain'], resolve(root, 'android'));
} else if (compileOnly) {
  run('./gradlew', [`:app:compile${variant}JavaWithJavac`, `:app:prepare${variant}WebAssets`, '--console=plain'], resolve(root, 'android'));
} else {
  run('./gradlew', [`:app:assemble${variant}`, '--console=plain'], resolve(root, 'android'));
  const directory = resolve(root, 'artifacts/android');
  const apk = resolve(root, `android/app/build/outputs/apk/${buildType}/app-${buildType}.apk`);
  const output = join(directory, `SoundSense-${manifest.version}${buildType === 'debug' ? '-debug' : ''}.apk`);
  mkdirSync(directory, { recursive: true });
  copyFileSync(apk, output);
  console.log(`APK: ${output}`);
  if (command === 'run') run('npx', ['cap', 'run', 'android', '--no-sync']);
}
