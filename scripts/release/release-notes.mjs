import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);

export const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

export function readSections(changelog) {
  const sections = [];
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith('## ')) sections.push({ title: line.slice(3).trim(), notes: [] });
    else if (sections.length && line.startsWith('- ')) {
      const match = /^- (.+?) <!-- en: (.+?) -->$/.exec(line);
      sections.at(-1).notes.push(match ? { ru: match[1], en: match[2] } : { ru: line.slice(2).trim() });
    }
  }
  return sections;
}

export function readPlatformNotes(changelog, version) {
  const notes = readSections(changelog).find(section => section.title.split(/\s/)[0] === version)?.notes ?? [];
  const missing = notes.find(note => !note.en);
  if (missing) throw new Error(`${version}: add an English translation to "${missing.ru}"`);
  return { ru: notes.map(note => note.ru), en: notes.map(note => note.en) };
}

function isNewer(version, than) {
  const left = version.split('.').map(Number), right = than.split('.').map(Number);
  const index = left.findIndex((part, i) => part !== right[i]);
  return index >= 0 && left[index] > right[index];
}

/** Every version up to `latest`, newest first. Entries without a translation stay in Russian. */
export function readPlatformHistory(changelog, latest) {
  return readSections(changelog).flatMap(({ title, notes }) => {
    const match = /^(\d+\.\d+\.\d+) — (\d+) (\S+) (\d{4})(?: \((.+)\))?$/.exec(title);
    if (!match || !notes.length || isNewer(match[1], latest)) return [];
    const [, version, day, monthName, year, label = ''] = match, month = MONTHS.indexOf(monthName) + 1;
    if (!month) throw new Error(`${version}: unknown month "${monthName}"`);
    return [{
      version, date: `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`,
      beta: label.includes('бета') && !label.includes('стабильный'),
      ru: notes.map(note => note.ru), en: notes.map(note => note.en ?? note.ru),
    }];
  });
}

const readChangelog = platform => readFileSync(new URL(`docs/CHANGELOG.${platform}.md`, root), 'utf8');

export function readReleaseNotes(version) {
  const read = platform => readPlatformNotes(readChangelog(platform), version);
  return { version, android: read('android'), desktop: read('desktop') };
}

export function readReleaseHistory(latest) {
  const read = platform => readPlatformHistory(readChangelog(platform), latest);
  return { android: read('android'), desktop: read('desktop') };
}

function writeJson(path, value) {
  const target = new URL(path, root), json = JSON.stringify(value, null, 2) + '\n';
  if (!existsSync(target) || readFileSync(target, 'utf8') !== json) writeFileSync(target, json);
}

export function generateReleaseNotes() {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const notes = readReleaseNotes(version);
  writeJson('src/core/updates/release-notes.json', notes);
  writeJson('src/core/updates/release-history.json', readReleaseHistory(version));
  return notes;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) generateReleaseNotes();
