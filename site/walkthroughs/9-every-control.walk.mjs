// Every control on every page and tab, at four screen sizes. Nothing is compared as a picture.
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, SMALL, data, exampleWords, hasWords, tabIds, typos } from './support/site.mjs';
import { VIEWPORTS } from './support/viewports.mjs';
import { expectClicksDoSomething, expectControlsUsable, expectNoSidewaysScroll } from './support/controls.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

// The grammar walked in full: the one with the most tabs, the smallest of those.
const FULL = [...SMALL].sort((a, b) => a.packBytes - b.packBytes)[0];

/** Half way down a Guide or Issues page, the contents list and the text do not lie over each other. */
async function expectContentsClearOfText(page, where) {
  const overlap = await page.locator('.tab-panel.active .guide-layout').evaluate((layout) => {
    window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2);
    const list = layout.querySelector('.guide-sidebar').getBoundingClientRect();
    const text = layout.querySelector('.guide-content').getBoundingClientRect();
    const width = Math.min(list.right, text.right) - Math.max(list.left, text.left);
    const height = Math.min(list.bottom, text.bottom) - Math.max(list.top, text.top);
    window.scrollTo(0, 0);
    return width > 1 && height > 1 ? `${Math.round(width)}x${Math.round(height)}px` : '';
  });
  expect(overlap, `${where}: the contents list lies over the text`).toBe('');
}

for (const { name: size, ...screen } of VIEWPORTS) {
  test.describe(`${size} screen`, () => {
    test.use(screen);
    const touch = Boolean(screen.hasTouch);

    test('home and About PanGloss: every control can be used', async ({ page }) => {
      for (const address of ['./', 'pangloss/']) {
        await page.goto(address);
        await expectControlsUsable(page, address);
        await expectNoSidewaysScroll(page, address);
      }
    });

    for (const address of ['./', 'pangloss/']) {
      test(`${address}: clicking does something (first, middle and last of each repeated kind)`, async ({ page }) => {
        test.slow();
        await expectClicksDoSomething(page, {
          where: address,
          touch,
          restore: async () => {
            await page.goto(address);
          },
        });
      });
    }

    for (const grammar of GRAMMARS) {
      const { code, name } = grammar;

      test(`${name}: every control on every tab can be used`, async ({ page }) => {
        const g = grammarPage(page, code);
        await g.open('guide');
        for (const id of tabIds(code)) {
          await g.showTab(id);
          await g.expectContent(id);
          // The page's own header and footer are checked with each tab.
          await expectControlsUsable(page, `${code} ${id}`);
          await expectNoSidewaysScroll(page, `${code} ${id}`);
          if (!(await g.panel(id).locator('.guide-layout').count())) continue;
          await expectContentsClearOfText(page, `${code} ${id}`);
          // Where the contents list folds, it is checked unfolded as well.
          const unfold = g.panel(id).locator('.toc-toggle:visible');
          if (!(await unfold.count())) continue;
          await unfold.click();
          await expectControlsUsable(page, `${code} ${id}, contents unfolded`);
          await expectNoSidewaysScroll(page, `${code} ${id}, contents unfolded`);
          await unfold.click();
        }
      });
    }

    for (const id of tabIds(FULL.code)) {
      test(`${FULL.name}, ${id} tab: clicking does something (first, middle and last of each repeated kind)`, async ({ page }) => {
        test.setTimeout(180_000);
        const g = grammarPage(page, FULL.code);
        await expectClicksDoSomething(page, {
          where: `${FULL.code} ${id}`,
          touch,
          restore: async () => {
            // A fresh page each time keeps one click from hiding the next one's effect.
            await page.goto('about:blank');
            await g.open(id);
            await g.expectContent(id);
            if (id === 'try') {
              await g.ready();
              await g.parse(exampleWords(FULL)[0]);
            }
            if (id === 'scratchpad') await scratchpad(page, FULL.code).ready();
          },
        });
      });
    }

    const opened = (thing, scope, arrange) =>
      test(`${FULL.name}: controls in the ${thing}`, async ({ page }) => {
        test.setTimeout(180_000);
        const g = grammarPage(page, FULL.code);
        const sp = scratchpad(page, FULL.code);
        const fresh = async (tab) => {
          await page.goto('about:blank');
          await g.open(tab);
          await g.expectContent(tab);
        };
        const restore = () => arrange({ page, g, sp, fresh });
        await restore();
        await expectControlsUsable(page, thing, scope);
        await expectNoSidewaysScroll(page, thing);
        await expectClicksDoSomething(page, { where: thing, scope, restore, touch });
      });
    const [word, second = word] = exampleWords(FULL);

    if (hasWords(FULL.code)) {
      opened('Guide word card', '.gw-card', async ({ g, page, fresh }) => {
        await fresh('guide');
        await g.panel('guide').locator('.lw[role="button"][tabindex="0"]').first().click();
        await expect(page.locator('.gw-card')).toBeVisible();
      });
    }
    opened('drawer', '#obj-drawer', async ({ g, fresh }) => {
      await fresh('try');
      await g.ready();
      await g.parse(word);
      await g.chips.first().click();
      await g.expectDrawer(true);
    });
    opened('word card', '.wc-card', async ({ sp, fresh }) => {
      await fresh('scratchpad');
      await sp.ready();
      await sp.type(word);
      await sp.openCard(word);
    });
    opened('suggestions', '#sp-popover', async ({ sp, fresh }) => {
      await fresh('scratchpad');
      await sp.ready();
      await sp.type(`${word} ${typos(FULL).join(' ')}`);
      for (const unknown of await sp.unknownWords()) {
        await sp.openSuggestions(unknown);
        if (await sp.tiles.count()) return;
        await sp.popoverClose.click();
      }
      throw new Error('no likely misspelling got a suggestion');
    });
    opened('interlinear view', '#sp-interlinear-view', async ({ sp, fresh }) => {
      await fresh('scratchpad');
      await sp.ready();
      await sp.type(`${word} ${second}`);
      await sp.mode('interlinear');
      await sp.interlinear.first().locator('.il-w-surface').click();
      await expect(sp.analysis).toBeVisible();
    });
    opened('phoneme details', '.phonology .ph-detail', async ({ page, g, fresh }) => {
      await fresh('phonology');
      await g.panel('phonology').locator('.ph-view:visible .ph-pick').first().click();
      await expect(page.locator('.ph-detail')).toBeVisible();
    });

    test(`${FULL.name}: controls in the folded parts of every tab`, async ({ page }) => {
      const g = grammarPage(page, FULL.code);
      await g.open('guide');
      for (const id of tabIds(FULL.code)) {
        await g.showTab(id);
        await g.expectContent(id);
        const folded = g.panel(id).locator('details:not([open])');
        if (!(await folded.count())) continue;
        await folded.evaluateAll((all) => all.forEach((d) => (d.open = true)));
        await expectControlsUsable(page, `${FULL.code} ${id}, unfolded`);
      }
    });
  });
}

// The check is only as good as its search for controls.
test('the control search finds the controls the data says are there', async ({ page }) => {
  const grammar = SMALL[0];
  const g = grammarPage(page, grammar.code);
  await g.open('try');
  const count = await expectControlsUsable(page, 'try tab');
  expect(count).toBeGreaterThan(grammar.examples.length + data(grammar.code, 'meta').sentences.length);
});
