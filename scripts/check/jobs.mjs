import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
/** Runs npm scripts side by side, each into its own log; the end of a log is printed only when its script fails. */
export async function runJobs(jobs, { directory, env = {}, tail = 40 }) {
  const logs = join(root, directory); mkdirSync(logs, { recursive: true });
  const results = await Promise.all(jobs.map(([name, script]) => new Promise(done => {
    const started = Date.now(), log = join(logs, `${script.replaceAll(':', '-')}.log`), out = createWriteStream(log);
    const child = spawn('npm', ['run', script], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(out, { end: false }); child.stderr.pipe(out, { end: false });
    child.on('close', code => out.end(() => { console.log(`${code === 0 ? '✔' : '✘'} ${name}: ${Math.round((Date.now() - started) / 1000)} s`); done({ name, code, log }); }));
  })));
  const failed = results.filter(result => result.code !== 0);
  for (const result of failed) console.log(`\n--- ${result.name} (${result.log}) ---\n${readFileSync(result.log, 'utf8').trimEnd().split('\n').slice(-tail).join('\n')}`);
  if (failed.length) throw new Error(`Failed: ${failed.map(result => result.name).join(', ')}`);
}
