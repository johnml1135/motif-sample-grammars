// Every control on every page and tab, at four screen sizes. Nothing is compared as a picture.
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, HAS_LAYOUT, SMALL, data, exampleWords, tabIds, typos } from './support/site.mjs';
import { VIEWPORTS } from './support/viewports.mjs';
import { expectClicksDoSomething, expectControlsUsable, expectNoSidewaysScroll } from './support/controls.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

// The grammar walked in full: the one with the most tabs, the smallest of those.
const FULL = [...SMALL].sort((a, b) => a.packBytes - b.packBytes)[0];

// Known layout faults, cured by the layout stylesheet (assets/layout.css). Until a site is built
// with it, they are expected failures; with it they are ordinary tests. Delete them when it is in.
const SIDEWAYS = HAS_LAYOUT ? {} : { swh: { guide: ['normal', 'half', 'phone'] } };
const known = (code, tab, size) => SIDEWAYS[code]?.[tab]?.includes(size);
const COVERS_GUIDE = /covered by (a\.toc-link|span\.toc-id)/;

for (const { name: size, ...screen } of VIEWPORTS) {
  test.describe(`${size} screen`, () => {
    test.use(screen);
    const touch = Boolean(screen.hasTouch);
    const narrow = screen.viewport.width <= 880;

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
          if (!known(code, id, size)) {
            const ignore = !HAS_LAYOUT && narrow && id === 'guide' ? COVERS_GUIDE : undefined;
            await expectControlsUsable(page, `${code} ${id}`, 'body', { ignore });
            await expectNoSidewaysScroll(page, `${code} ${id}`);
          }
        }
      });

      for (const tab of Object.keys(SIDEWAYS[code] || {})) {
        if (!known(code, tab, size)) continue;
        test(`${name}: the ${tab} tab fits the ${size} screen`, async ({ page }) => {
          test.fail(true, 'known: the page scrolls sideways; assets/layout.css cures it');
          const g = grammarPage(page, code);
          await g.open(tab);
          await g.expectContent(tab);
          await expectNoSidewaysScroll(page, `${code} ${tab}`);
        });
      }
    }

    if (narrow) {
      test(`${FULL.name}: the Guide contents list leaves the Guide text clear`, async ({ page }) => {
        test.fail(!HAS_LAYOUT, 'known: the sticky contents list lies over the text in one column; assets/layout.css cures it');
        const g = grammarPage(page, FULL.code);
        await g.open('guide');
        await g.expectContent('guide');
        await expectControlsUsable(page, `${FULL.code} guide`);
        if (!HAS_LAYOUT) return;
        await page.locator('.toc-toggle:visible').first().click();
        await expectControlsUsable(page, `${FULL.code} guide, contents unfolded`, '.guide-sidebar:visible');
        await expectNoSidewaysScroll(page, `${FULL.code} guide, contents unfolded`);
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
            // Without assets/layout.css the contents list lies over the text here (the test above
            // says so); set it aside so that the links under it can still be clicked.
            if (!HAS_LAYOUT && narrow && id === 'guide') await page.addStyleTag({ content: '.guide-sidebar { position: static; }' });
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
        const ignore = !HAS_LAYOUT && narrow && id === 'guide' ? COVERS_GUIDE : undefined;
        await expectControlsUsable(page, `${FULL.code} ${id}, unfolded`, 'body', { ignore });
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
