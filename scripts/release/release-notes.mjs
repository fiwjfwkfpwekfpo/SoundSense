import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);

export function readPlatformNotes(changelog, version) {
  const notes = { ru: [], en: [] };
  let section = false;
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      if (section) break;
      section = line.slice(3).split(/\s/)[0] === version;
    } else if (section && line.startsWith('- ')) {
      const match = /^- (.+?) <!-- en: (.+?) -->$/.exec(line);
      if (!match) throw new Error(`${version}: add an English translation to "${line}"`);
      notes.ru.push(match[1]);
      notes.en.push(match[2]);
    }
  }
  return notes;
}

export function readReleaseNotes(version) {
  const read = platform => readPlatformNotes(readFileSync(new URL(`docs/CHANGELOG.${platform}.md`, root), 'utf8'), version);
  return { version, android: read('android'), desktop: read('desktop') };
}

export function generateReleaseNotes() {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const notes = readReleaseNotes(version);
  const target = new URL('src/core/updates/release-notes.json', root);
  const json = JSON.stringify(notes, null, 2) + '\n';
  if (!existsSync(target) || readFileSync(target, 'utf8') !== json) writeFileSync(target, json);
  return notes;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) generateReleaseNotes();
