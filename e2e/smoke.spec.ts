import { expect, test } from '@playwright/test';

async function waitForDesktop(page: import('@playwright/test').Page) {
  await page.goto('/');
  // Wait for initial boot splash to complete (18s max hold) or appear immediately
  await expect(page.locator('.top-bar')).toBeVisible({ timeout: 28_000 });
}

test('boots desktop, toggles light theme with Daylight Mist, and exercises core apps', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await waitForDesktop(page);

  // Toggle theme Dark -> Light -> Dark
  const themeBtn = page.getByRole('button', { name: 'Toggle theme' });
  await themeBtn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.desktop')).toHaveClass(/desktop--light-wp/);

  await themeBtn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.desktop')).toHaveClass(/desktop--dark-wp/);

  // Launcher categories & favorites
  await page.getByRole('button', { name: 'Search apps and files' }).click();
  await expect(page.getByRole('dialog', { name: 'AKOS Launcher' })).toBeVisible();
  await page.getByRole('button', { name: 'Favorite Calculator' }).click();
  await page.getByRole('tab', { name: /Favorites/i }).click();
  await expect(page.getByRole('option', { name: /Calculator/i })).toBeVisible();
  await page.keyboard.press('Escape');

  // File Explorer sorting
  await page.locator('.dock').getByRole('button', { name: 'File Explorer', exact: true }).click();
  await expect(page.getByLabel('Sort by')).toBeVisible();
  await page.getByLabel('Sort by').selectOption('size');
  await page.getByRole('button', { name: /List view/i }).click();
  await expect(page.locator('.data-table')).toBeVisible();

  // Task Manager real telemetry (no fake CPU%)
  await page.locator('.dock').getByRole('button', { name: 'Task Manager', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Uptime' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'CPU' })).toHaveCount(0);

  // Terminal defaults to Alpine Linux and exposes Quick Shell toggle near font controls
  await page.locator('.dock').getByRole('button', { name: 'Terminal', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open Quick Shell' })).toBeVisible();
  await page.getByRole('button', { name: 'Open Quick Shell' }).click();
  await expect(page.getByLabel('Shell command input')).toBeVisible();
  await page.getByRole('button', { name: 'Close Quick Shell' }).click();
  await expect(page.getByRole('button', { name: 'Open Quick Shell' })).toBeVisible();

  // Compare Files (Diff) modal & Clock app via Launcher
  await page.getByRole('button', { name: 'Search apps and files' }).click();
  const launcher = page.getByRole('dialog', { name: 'AKOS Launcher' });
  await launcher.locator('input').fill('> Compare');
  await launcher.getByRole('option', { name: /Compare Files/i }).click();
  await expect(page.getByRole('dialog', { name: 'Compare files' })).toBeVisible();
  await page.getByRole('button', { name: 'Close diff tool' }).click();

  await page.getByRole('button', { name: 'Search apps and files' }).click();
  await launcher.locator('input').fill('Clock');
  await launcher.getByRole('option', { name: /Clock & Timer/i }).click();
  await expect(page.getByRole('tab', { name: 'Pomodoro' })).toBeVisible();

  // Show Desktop minimize / restore check
  await page.getByRole('button', { name: 'Show desktop' }).click();
  await expect(page.locator('.window')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show desktop' }).click();
  await expect(page.locator('.window').first()).toBeVisible();

  // Tablet viewport layout check (768x1024)
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('.top-bar')).toBeVisible();
  await expect(page.locator('.dock')).toBeVisible();

  // Mobile viewport shell check (allow 140ms open scale animation to finish)
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => Math.round((await page.locator('.window').last().boundingBox())?.width ?? 0))
    .toBe(390);
  await expect
    .poll(async () => Math.round((await page.locator('.window').last().boundingBox())?.x ?? -1))
    .toBe(0);

  expect(pageErrors).toEqual([]);
});
