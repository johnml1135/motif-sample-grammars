// The Guide's own controls: words of the language that open a card, and links between sections.
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, data, hasSectionLinks, hasWords } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';

const WITH_WORDS = GRAMMARS.filter((g) => hasWords(g.code));
// A Guide need not link between its sections.
const WITH_SECTION_LINKS = GRAMMARS.filter((g) => hasSectionLinks(g.code));

/** The Guide, with its words ready, and the first word whose card links to a lexicon entry. */
async function guideWord(page, code) {
  const g = grammarPage(page, code);
  await g.open('guide');
  await g.expectContent('guide');
  const { words, morphs, entries } = data(code, 'words');
  const linked = Object.keys(words).filter((text) => {
    const { r = [], e = [] } = words[text];
    return r.flat().some((i) => morphs[i].entryId) || e.some((i) => entries[i].id);
  });
  const all = g.panel('guide').locator('.guide-section .lw[role="button"]');
  const at = await all.evaluateAll((found, wanted) => found.findIndex((el) => wanted.includes(el.textContent) && el.checkVisibility()), linked);
  test.skip(!linked.length, 'no word of the grammar has a card that links to an entry');
  expect(at, 'a word in the Guide whose card links to an entry').toBeGreaterThanOrEqual(0);
  return { g, all, word: all.nth(at), card: page.locator('.gw-card') };
}

test('the Guides have words to open', () => {
  expect(WITH_WORDS.length).toBeGreaterThan(0);
});

test('a link between Guide sections can be walked', () => {
  test.skip(!WITH_SECTION_LINKS.length, 'no Guide links one of its sections to another');
});

for (const { code, name } of WITH_WORDS) {
  test(`${name}: a marked word shows its glosses and opens its card by mouse`, async ({ page }) => {
    const { word, card } = await guideWord(page, code);
    await word.hover();
    await expect(page.locator('.gw-tip')).toBeVisible();
    await word.click();
    await expect(card).toBeVisible();
    await expect(page.locator('.gw-tip')).toHaveCount(0);
    await expect(card.locator('.wc-card-head strong')).toHaveText(await word.textContent());
    await card.locator('.wc-close').click();
    await expect(card).toHaveCount(0);
    await expect(word).toBeFocused();
  });

  test(`${name}: a marked word opens its card by keyboard`, async ({ page }) => {
    const { word, card } = await guideWord(page, code);
    await word.focus();
    await page.keyboard.press('Enter');
    await expect(card).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(word).toBeFocused();
    await page.keyboard.press('Space');
    await expect(card).toBeVisible();
    await card.locator('.wc-close').focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(word).toBeFocused();
  });

  test(`${name}: from a word's card to its entry and back`, async ({ page }) => {
    const { g, word, card } = await guideWord(page, code);
    await word.click();
    await card.locator('.wc-link').first().click();
    await g.expectDrawer(true);
    await expect(card).toHaveCount(0);
    await g.drawerClose.click();
    await g.expectDrawer(false);
    await expect(word).toBeFocused();
    await expect(word).toBeInViewport();
  });
}

for (const { code, name } of WITH_SECTION_LINKS) {
  test(`${name}: a Guide link to another section, and Back`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('guide');
    await g.expectContent('guide');
    // A link to a section carries the record of that section, not an address of its own.
    const links = g.panel('guide').locator('.guide-section .fw-obj-link[data-guid]');
    const found = await links.evaluateAll((all) => {
      for (const [i, link] of all.entries()) {
        const target = document.querySelector(`.guide-section[data-record="${link.dataset.guid.toLowerCase()}"]`);
        if (target && target !== link.closest('.guide-section') && link.checkVisibility()) return { i, id: target.id };
      }
      return null;
    });
    expect(found, 'a link from one Guide section to another').not.toBeNull();
    const link = links.nth(found.i);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#${found.id}$`));
    await expect(page.locator(`[id="${found.id}"] :is(h2, h3)`).first()).toBeFocused();
    await expect(page.locator(`[id="${found.id}"] :is(h2, h3)`).first()).toBeInViewport();
    await page.goBack();
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
  });
}

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });

  test('a marked word opens and closes its card by touch', async ({ page }) => {
    const { g, word, card } = await guideWord(page, WITH_WORDS[0].code);
    await word.tap();
    await expect(card).toBeVisible();
    await card.locator('.wc-close').tap();
    await expect(card).toHaveCount(0);

    await word.tap();
    await card.locator('.wc-link').first().tap();
    await g.expectDrawer(true);
    await g.drawerClose.tap();
    await g.expectDrawer(false);
    await expect(word).toBeInViewport();
  });

  test('a tap beside the drawer closes it, and Back still leaves the page', async ({ page }) => {
    const { code } = WITH_WORDS[0];
    await page.goto('./');
    const { g, word, card } = await guideWord(page, code);
    await word.tap();
    await card.locator('.wc-link').first().tap();
    await g.expectDrawer(true);
    await page.touchscreen.tap(20, 400);
    await g.expectDrawer(false);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('with the drawer beside the page', () => {
  test.use({ viewport: { width: 1920, height: 1000 } });

  test('one Escape closes a word’s glosses, and the next one the drawer', async ({ page }) => {
    const { g, word, card } = await guideWord(page, WITH_WORDS[0].code);
    await word.click();
    await card.locator('.wc-link').first().click();
    await g.expectDrawer(true);
    await page.mouse.move(0, 0);
    await word.hover();
    const tip = page.locator('.gw-tip');
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
    await g.expectDrawer(true);
    await page.keyboard.press('Escape');
    await g.expectDrawer(false);
  });
});
