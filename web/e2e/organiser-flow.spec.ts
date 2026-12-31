import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark'] as const) {
  test(`organiser follows a quiet sequential workspace in ${theme}`, async ({ page }) => {
    await page.routeWebSocket(/.*/, socket => socket.close());
    await page.addInitScript(theme => localStorage.setItem('av-theme', theme), theme);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (text: string) => { document.body.dataset.keyCopied = String(text.startsWith('nsec1')); },
      } });
    });
    await page.goto('/dashboard.html?role=coordinator');
    const language = page.locator('.simple-coordinator-sidebar .av-language-switcher');
    await language.selectOption('fr');
    await expect(page.getByLabel('Titre', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gardien', exact: true })).toBeVisible();
    await language.selectOption('ta');
    await expect(page.getByText('கேள்வித்தாள் அமைப்புகள்', { exact: true })).toBeVisible();
    await language.selectOption('en');
    await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Description', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Description', { exact: true })).toHaveAttribute('required', '');
    await expect.poll(async () => {
      const title = await page.locator('.simple-questionnaire-editor-title').boundingBox();
      const toolbar = await page.locator('.simple-questionnaire-build-toolbar').boundingBox();
      return Boolean(title && toolbar && title.y >= toolbar.y + toolbar.height);
    }).toBe(true);
    await expect(page.getByLabel('Question 1 prompt', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Questionnaire ID', { exact: true })).toBeHidden();
    await expect(page.getByLabel('Enable close timer', { exact: true })).toBeHidden();
    await page.getByText('Questionnaire settings', { exact: true }).click();
    await expect(page.getByLabel('Questionnaire ID', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Enable close timer', { exact: true })).toBeVisible();
    await page.getByLabel('Enable close timer', { exact: true }).press('Space');
    await page.getByText('Questionnaire settings', { exact: true }).click();
    await page.getByText('Questionnaire settings', { exact: true }).click();
    await expect(page.getByLabel('Enable close timer', { exact: true })).toBeChecked();
    const next = page.locator('.simple-prepare-next');
    await expect(next.getByRole('button').first()).toHaveText('Go Live');
    await next.getByRole('button', { name: 'Next: Guardian', exact: true }).click();
    await expect(next.getByRole('status')).toContainText('still a draft');
    await next.getByRole('button', { name: 'Preview Guardian' }).click();
    await expect(page.getByRole('button', { name: 'Back: Prepare', exact: true })).toBeVisible();
    await expect(page.locator('.simple-coordinator-sidebar .av-language-switcher')).toBeVisible();
    await expect(page.locator('.guardian-dot')).toHaveCount(0);
    await expect(page.getByLabel('Private key', { exact: true })).toBeHidden();
    const account = page.getByText('Guardian account', { exact: true });
    await account.click();
    const key = page.getByLabel('Private key', { exact: true });
    await expect(key).toHaveValue('');
    await page.getByRole('button', { name: 'Copy private key', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-key-copied', 'true');
    await expect(key).toHaveValue('');
    await page.getByRole('button', { name: 'Reveal', exact: true }).click();
    await expect(key).not.toHaveValue('');
    await account.click();
    await expect(key).toHaveValue('');
    await account.click();
    await expect(page.getByLabel('Guardian npub', { exact: true })).toBeVisible();
    // Opening the Guardian step must not silently switch a Browser-only round
    // to delegated mode.
    const draftMode = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((entry) => entry.includes('coordinator.questionnaire-draft-data'));
      return key ? (JSON.parse(localStorage.getItem(key) ?? '{}') as { delegationMode?: string }).delegationMode : null;
    });
    expect(draftMode).toBe('browser_only');
    await expect(page.getByText('Last heartbeat', { exact: true })).toBeHidden();
    await page.getByRole('button', { name: 'Next: Voters', exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: 'Voters', exact: true })).toBeFocused();
    await expect(page.getByLabel('Questionnaire', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Voter npub', { exact: true })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Ballot issuer status' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Printed admission codes', exact: true })).toBeHidden();
    await page.locator('summary').filter({ hasText: 'Paper ballots' }).click();
    await expect(page.getByRole('heading', { name: 'Printed admission codes', exact: true })).toBeVisible();
    await expect(page.getByText('Print before leaving. New codes do not cancel old ones.', { exact: true })).toBeVisible();
    await language.selectOption('fr');
    await expect(page.getByRole('heading', { name: 'Codes d’accès imprimés', exact: true })).toBeVisible();
    await language.selectOption('en');
    for (const width of [1280, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await expect(page.getByRole('navigation', { name: 'Questionnaire navigation' }).getByText('3', { exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Next: Results', exact: true }).click();
    await expect(page.getByLabel('Voter npub', { exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Back: Voters', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back: Voters', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Printed admission codes', exact: true })).toBeVisible();
  });
}
