import { expect, it } from 'vitest';
import { nextVersion, noteProblems, pendingNotes, stampChangelog } from '../../../../scripts/release/next-version.mjs';

const log = (...lines: string[]) => `# Изменения\n\n## Следующая версия\n\n${lines.map(line => `- ${line}`).join('\n')}\n\n## 1.9.1 — 29 декабря 2026\n\n- Добавлено старое. <!-- en: Added old. -->\n`;
const fixed = 'Исправлен повтор. <!-- en: Fixed repeat. -->', added = 'Добавлена обрезка. <!-- en: Added trimming. -->';
it('chooses the number by what is waiting for the release', () => {
  expect(nextVersion('1.9.1', pendingNotes(log(fixed)))).toBe('1.9.2');
  expect(nextVersion('1.9.1', pendingNotes(log(fixed, added)))).toBe('1.10.0');
  expect(pendingNotes('## 1.9.1 — 29 декабря 2026\n\n- Добавлено. <!-- en: Added. -->\n')).toEqual([]);
});
it('finds entries that are not ready', () => {
  expect(noteProblems(pendingNotes(log(fixed, added, 'Оптимизирован запуск с версии 1.9. <!-- en: Optimized start since 1.9. -->')))).toEqual([]);
  expect(noteProblems(pendingNotes(log('Исправлен повтор.')))).toHaveLength(1);
  expect(noteProblems(pendingNotes(log('ПК: исправлен повтор. <!-- en: Fixed. -->', 'Исправлен повтор. Он прыгал в начало. <!-- en: Fixed. -->')))).toHaveLength(2);
});
it('stamps only the waiting section', () => {
  const stamped = stampChangelog(log(fixed), '1.9.2', new Date(2027, 0, 5));
  expect(stamped).toContain('## 1.9.2 — 5 января 2027\n\n- Исправлен повтор.'); expect(stamped).not.toContain('Следующая версия'); expect(stamped).toContain('## 1.9.1 — 29 декабря 2026');
});
