import { MONTHS, readSections } from './release-notes.mjs';

/** Entries wait for a release under this heading, in the changelog of each platform they concern. */
export const PENDING = 'Следующая версия';
const VERBS = /^(Добавлен|Обновл[её]н|Измен[её]н|Исправлен|Оптимизирован|Удал[её]н)[а-яё]* /;

export function pendingNotes(changelog) { return readSections(changelog).find(section => section.title === PENDING)?.notes ?? []; }
/** What is wrong with the entries; empty when they can be released. */
export function noteProblems(notes) {
  return notes.flatMap(({ ru, en }) => [
    ...(en ? [] : [`no English translation: ${ru}`]), ...(VERBS.test(ru) ? [] : [`starts with something else than Добавлено, Обновлено, Изменено, Исправлено, Оптимизировано: ${ru}`]),
    ...(/^[^.]*\.$/.test(ru.replace(/\d\.\d/g, '')) ? [] : [`has to be one short sentence: ${ru}`]),
  ]);
}
/** A new function raises the middle number; fixes, optimization and looks raise the last one. */
export function nextVersion(current, notes) {
  const [major, minor, patch] = current.split('.').map(Number);
  return notes.some(({ ru }) => ru.startsWith('Добавлен')) ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}
export function stampChangelog(changelog, version, date, prerelease = false) {
  return changelog.replace(`## ${PENDING}`, `## ${version} — ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}${prerelease ? ' (бета)' : ''}`);
}
