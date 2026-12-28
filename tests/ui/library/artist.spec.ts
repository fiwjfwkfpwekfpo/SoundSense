import { test, expect } from '@playwright/test';
import { actualApp, goTab } from '../helpers';

test('an artist page opens a section in place and keeps it open after an album', async ({ page }) => {
  await page.route('**/public/yandex/**', route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/search') ? { result: { tracks: { results: [{ id: 7, title: 'Signal', artists: [{ id: 1, name: 'Artist' }], durationMs: 8000 }] } } } : {} }));
  await page.route('**/public/deezer/**', route => {
    const path = new URL(route.request().url()).pathname;
    const release = (id: number, type: string) => ({ id, title: `${type} ${id}`, release_date: `${2000 + id}-01-01`, record_type: type });
    return route.fulfill({ json: path.endsWith('/search/artist') ? { data: [{ id: 5, name: 'Artist', nb_fan: 10 }] }
      : path.endsWith('/artist/5/albums') ? { data: [...Array.from({ length: 14 }, (_, i) => release(i + 1, 'album')), release(15, 'single')] }
      : path.includes('/album/') ? { title: 'album 14', artist: { name: 'Artist' }, tracks: { data: [] } } : { data: [] } });
  });
  await actualApp(page); await goTab(page, 'Поиск');
  await page.getByRole('button', { name: 'Музыкальный сервис', exact: true }).click(); await page.getByRole('option', { name: 'Яндекс', exact: true }).click();
  await page.getByRole('textbox', { name: 'Поиск музыки' }).fill('Artist');
  await page.getByRole('tab', { name: 'Исполнители', exact: true }).click(); await page.getByRole('button', { name: 'Открыть исполнителя Artist', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Artist', exact: true })).toBeVisible();
  const heading = page.getByRole('button', { name: /^Альбомы/ }), cards = page.locator('main button', { hasText: /album \d+/ });
  await expect(heading).toHaveAttribute('aria-expanded', 'false'); await expect(cards).toHaveCount(12);
  await expect(page.getByRole('button', { name: /^Синглы/ })).toHaveCount(0);
  await heading.click(); await expect(cards).toHaveCount(14);
  await cards.first().click(); await expect(page.getByRole('heading', { name: 'album 14', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(heading).toHaveAttribute('aria-expanded', 'true'); await expect(cards).toHaveCount(14);
});
