import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, SMALL, exampleWords, hasExamples, smallest } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { VIEWPORTS } from './support/viewports.mjs';

test('with the keyboard alone: tabs, a morpheme, the lexicon and the drawer', async ({ page }) => {
  const grammar = smallest();
  const g = grammarPage(page, grammar.code);
  await g.open('guide');
  const ids = await g.tabs.evaluateAll((all) => all.map((t) => t.dataset.tab));
  await g.tab(ids[0]).focus();
  for (const [i, id] of ids.entries()) {
    if (i) await page.keyboard.press('Tab');
    await expect(g.tab(id)).toBeFocused();
    await page.keyboard.press('Enter');
    await g.expectTab(id);
  }

  await g.tab('try').focus();
  await page.keyboard.press('Enter');
  await g.ready();
  await g.parse(exampleWords(grammar)[0]);
  const chip = g.chips.first();
  await chip.focus();
  await page.keyboard.press('Enter');
  await g.expectDrawer(true);
  await expect(g.drawerClose).toBeFocused();
  await page.keyboard.press('Enter');
  await g.expectDrawer(false);
  await expect(chip).toBeFocused();

  await g.showTab('lexicon');
  await g.expectContent('lexicon');
  const row = page.locator('#lex-tbody tr .row-open').first();
  await row.focus();
  await page.keyboard.press('Enter');
  await g.expectDrawer(true);
  await page.keyboard.press('Escape');
  await g.expectDrawer(false);
  await expect(row).toBeFocused();
});

const MENUS = ['.pop-download', '.pop-status'];

for (const { name: size, ...screen } of VIEWPORTS) {
  test.describe(`header menus, ${size} screen`, () => {
    test.use(screen);

    test('open with the keyboard, stay on the screen, and close', async ({ page }) => {
      const grammar = smallest();
      const g = grammarPage(page, grammar.code);
      await g.open('guide');
      for (const menu of MENUS) {
        const button = page.locator(`${menu} > summary`);
        const box = page.locator(`${menu} .pop-box`);
        await button.focus();
        await page.keyboard.press('Enter');
        await expect(box).toBeVisible();
        await expect(box).toBeInViewport({ ratio: 1 });
        // From inside the menu too, the keyboard comes back to the button.
        if (menu === '.pop-download') {
          await page.keyboard.press('Tab');
          await expect(box.getByRole('link').first()).toBeFocused();
        }
        await page.keyboard.press('Escape');
        await expect(box).toBeHidden();
        await expect(button).toBeFocused();

        await button.click();
        await page.locator('.grammar-banner h1').click();
        await expect(box).toBeHidden();

        // On a phone the open Download menu lies over the tab bar, so only wider screens click a tab directly.
        if (size !== 'phone' || menu !== '.pop-download') {
          await button.click();
          await g.showTab('lexicon');
          await expect(box).toBeHidden();
        }

        await button.click();
        await page.evaluate(() => (location.hash = location.hash === '#guide' ? 'lexicon' : 'guide'));
        await expect(box).toBeHidden();
      }
      // One menu at a time.
      await page.locator('.pop-status > summary').click();
      await page.locator('.pop-download > summary').click();
      await expect(page.locator('.pop-status .pop-box')).toBeHidden();
    });
  });
}

test.describe('one Escape closes one thing', () => {
  // Wide enough for the drawer to stand beside the page, with the header still usable.
  test.use({ viewport: VIEWPORTS[0].viewport });

  test('a menu open beside the drawer closes first', async ({ page }) => {
    const grammar = smallest();
    const g = grammarPage(page, grammar.code);
    await g.open('lexicon');
    await g.expectContent('lexicon');
    await page.locator('#lex-tbody tr .row-open').first().click();
    await g.expectDrawer(true);
    await page.locator('.pop-download > summary').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.pop-download .pop-box')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pop-download .pop-box')).toBeHidden();
    await g.expectDrawer(true);
    await page.keyboard.press('Escape');
    await g.expectDrawer(false);
  });
});

test.describe('automated accessibility check', () => {
  const check = async (page, where, rules) => {
    let axe = new AxeBuilder({ page });
    if (rules) axe = axe.withRules(rules);
    const { violations } = await axe.analyze();
    return violations.map((v) => `${where}: ${v.id} (${v.impact}) ${v.help}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  };

  /** Every tab of one grammar, checked for all rules, or only those named. */
  async function eachTab(page, grammar, rules) {
    const g = grammarPage(page, grammar.code);
    await g.open('guide');
    const found = [];
    for (const id of await g.tabs.evaluateAll((all) => all.map((t) => t.dataset.tab))) {
      await g.showTab(id);
      await g.expectContent(id);
      const live = SMALL.find((s) => s.code === grammar.code);
      if (id === 'try' && live && hasExamples(live)) {
        await g.ready();
        await g.parse(exampleWords(live)[0]);
      }
      found.push(...(await check(page, `${grammar.code} ${id}`, rules)));
    }
    return found;
  }

  test('the home and PanGloss pages, light and dark', async ({ page }) => {
    const found = [];
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      for (const address of ['./', 'pangloss/']) {
        await page.goto(address);
        found.push(...(await check(page, `${address} ${colorScheme}`)));
      }
    }
    expect(found).toEqual([]);
  });

  for (const grammar of GRAMMARS) {
    test(`${grammar.name}: each tab`, async ({ page }) => {
      test.slow();
      expect(await eachTab(page, grammar)).toEqual([]);
    });
  }

  test('the open header menus, light and dark', async ({ page }) => {
    test.slow();
    const grammar = smallest();
    await grammarPage(page, grammar.code).open('guide');
    const found = [];
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      for (const menu of MENUS) {
        await page.locator(`${menu} > summary`).click();
        await expect(page.locator(`${menu} .pop-box`)).toBeVisible();
        found.push(...(await check(page, `${grammar.code} ${menu} ${colorScheme}`)));
        await page.keyboard.press('Escape');
      }
    }
    expect(found).toEqual([]);
  });

  // The colours are the same on every grammar's page, so one grammar shows the dark ones.
  test('each tab in the dark colours', async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await eachTab(page, smallest(), ['color-contrast', 'link-in-text-block'])).toEqual([]);
  });
});
