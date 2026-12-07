import { test, expect } from '@playwright/test';
import { ready, openPlayer, goTab } from './helpers';

for (const width of [412, 900]) {
  test('paired lyrics and timing at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height:915 });
    await page.addInitScript(() => localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone:true, translationLanguage:'en' })));
    await page.route('https://translate.googleapis.com/**', route => {
      const q = new URL(route.request().url()).searchParams.get('q')!;
      return route.fulfill({ json:[[[q.split('\n').map((_,i) => 'Translation ' + i).join('\n')]]] });
    });
    await ready(page); await page.evaluate(() => document.documentElement.dataset.runtime = 'native'); await openPlayer(page);
    await page.getByRole('button',{name:'Текст песни', exact:true}).click();
    const translate = page.getByRole('button',{name:'Перевод',exact:true});
    await translate.click();
    const line = page.locator('[data-line="0"]');
    await expect(line).toContainText('Translation 0');
    const onSameRow = await line.evaluate(button => {
      const [a,b] = [...button.children].map(element => element.getBoundingClientRect());
      return Math.abs(a!.top - b!.top) < 2;
    });
    expect(onSameRow).toBe(width >= 640);
    await page.getByRole('button',{name:'Позже',exact:true}).click();
    await expect(page.locator('.tools output')).toHaveText('0.1 с');
    await page.getByRole('button',{name:'Сброс',exact:true}).click();
    await expect(page.locator('.tools output')).toHaveText('0.0 с');
    await translate.click(); await expect(line).not.toContainText('Translation');
  });
}
test('share sheet retains the copyable title and artist', async ({page}) => {
  await ready(page); await goTab(page,'Мне нравится');
  await page.getByRole('button',{name:'Меню трека Полутона',exact:true}).click();
  await page.getByRole('button',{name:'Поделиться',exact:true}).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading',{name:'Файл',exact:true})).toBeVisible();
  await expect(sheet.getByRole('heading',{name:'Ссылки',exact:true})).toBeVisible();
  await expect(sheet.locator('textarea')).toHaveValue(/Полутона/);
});
