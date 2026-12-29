// A grammar's page: its tabs, Try a Word and the object drawer.
import { expect } from '@playwright/test';

export function grammarPage(page, code) {
  const self = {
    tabs: page.getByRole('tab'),
    tab: (id) => page.locator(`.tab-btn[data-tab="${id}"]`),
    panel: (id) => page.locator(`[data-tab-panel="${id}"]`),
    status: page.locator('#engine-status'),
    wordInput: page.locator('#word-input'),
    output: page.locator('#parse-output'),
    chips: page.locator('#parse-output .morph-chip'),
    loadButton: (tab) => self.panel(tab).locator('[data-load-engine]'),
    drawer: page.locator('#obj-drawer'),
    drawerTitle: page.locator('#drawer-title'),
    drawerClose: page.locator('#drawer-close'),

    open: (hash = '') => page.goto(`${code}/${hash ? `#${hash}` : ''}`),
    async showTab(id) {
      await self.tab(id).click();
      await self.expectTab(id);
    },
    async expectTab(id) {
      await expect(self.tab(id)).toHaveAttribute('aria-selected', 'true');
      await expect(self.panel(id)).toBeVisible();
    },
    /** The tab's content has arrived, not only its frame. */
    async expectContent(id) {
      const panel = self.panel(id);
      await expect(panel).not.toContainText(/Open this tab to load|Loading (rules|lexicon)/);
      // Words of the language become controls once their analyses have arrived.
      if (await panel.locator('.guide-section .lw').count()) await expect(panel.locator('.guide-section .lw[role="button"]').first()).toBeAttached();
      await expect.poll(async () => (await panel.innerText()).trim().length, { message: `${id} has no content` }).toBeGreaterThan(20);
    },
    ready: () => expect(self.status).toHaveClass(/\bready\b/, { timeout: 60_000 }),
    /** Parse one word and wait for its answer. */
    async parse(word) {
      await self.wordInput.fill(word);
      // Cleared so that the last word's answer cannot be taken for this one's.
      await self.output.evaluate((el) => (el.innerHTML = ''));
      await self.wordInput.press('Enter');
      await expect(self.output.locator('.parse-meta .badge').first()).toBeVisible();
    },
    async expectDrawer(open) {
      if (open) {
        await expect(self.drawer).toHaveAttribute('aria-hidden', 'false');
        await expect(self.drawerTitle).toBeInViewport();
      } else {
        await expect(self.drawer).toHaveAttribute('aria-hidden', 'true');
      }
    },
  };
  return self;
}
