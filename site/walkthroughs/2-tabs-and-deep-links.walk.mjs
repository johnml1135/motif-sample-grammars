import { test, expect } from './support/walk.mjs';
import { GRAMMARS, hasGuide, hasPhonemes, notWalked, readText } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';

/** Ids in a grammar's page that an address can name. */
const anchors = (code, pattern) => [...readText(`${code}/index.html`).matchAll(pattern)].map((m) => m[1]);

for (const grammar of GRAMMARS) {
  const { code, name } = grammar;

  test(`${name}: every tab opens with content`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('guide');
    const ids = await g.tabs.evaluateAll((tabs) => tabs.map((t) => t.dataset.tab));
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      await g.showTab(id);
      await g.expectContent(id);
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
    }
  });

  test(`${name}: shared addresses open the right place`, async ({ page }) => {
    const g = grammarPage(page, code);
    for (const id of ['guide', 'phonology', 'lexicon', 'sources']) {
      await g.open(id);
      await page.reload();
      await g.expectTab(id);
      await g.expectContent(id);
    }

    if (hasGuide(grammar)) {
      const section = anchors(code, /<article id="(sec-[^"]+)"/g).at(-1);
      expect(section, 'a Guide section in the page').toBeTruthy();
      await g.open(section);
      await page.reload();
      await g.expectTab('guide');
      await expect(page.locator(`[id="${section}"]`)).toBeInViewport();
    } else notWalked(test, 'the address of a Guide section', 'the grammar has no Guide');

    if (hasPhonemes(grammar)) {
      const phoneme = anchors(code, /<tr id="ph-([^"]+)"/g)[0];
      expect(phoneme, 'a phoneme row in the page').toBeTruthy();
      for (const address of [`ph-${phoneme}`, `obj-${phoneme}`]) {
        await g.open(address);
        await page.reload();
        await g.expectTab('phonology');
        await expect(page.locator(`[id="ph-${phoneme}"]`)).toBeInViewport();
      }
    } else notWalked(test, 'the address of a phoneme', 'the grammar has no phonemes');
  });

  test(`${name}: back and forward follow the sections a reader visited`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('rules');
    await g.expectContent('rules');
    await g.panel('rules').getByRole('link', { name: 'Phonology' }).click();
    await g.expectTab('phonology');
    await page.goBack();
    await g.expectTab('rules');
    await page.goForward();
    await g.expectTab('phonology');

    if (!hasGuide(grammar)) return notWalked(test, 'back and forward between Guide sections', 'the grammar has no Guide');
    await g.showTab('guide');
    const toc = g.panel('guide').locator('.toc-link:visible');
    const first = await toc.first().getAttribute('href');
    await toc.first().click();
    await expect(page).toHaveURL(new RegExp(`${first}$`));
    // A tab click changes the address without adding a step, so back leaves the section for the
    // step before it, which now names the Guide.
    await g.showTab('sources');
    await page.goBack();
    await g.expectTab('guide');
    await page.goForward();
    await g.expectTab('sources');
  });
}

test('a link to a rules object, opened in a new page, shows that object', async ({ page }) => {
  // The Rules tab links each affix template by an address of its own.
  const withTemplates = GRAMMARS.find((g) => g.summary.templates > 0);
  test.skip(!withTemplates, 'no grammar has an affix template');
  const g = grammarPage(page, withTemplates.code);
  await g.open('rules');
  await g.expectContent('rules');
  const link = g.panel('rules').locator('a[href^="#obj-"]').first();
  await expect(link, 'a template with an address').toBeVisible();
  const href = await link.getAttribute('href');
  const title = await link.innerText();
  await page.goto('about:blank');
  await g.open(href.slice(1));
  await g.expectDrawer(true);
  await expect(g.drawerTitle).toHaveText(title);
});

test('a cold link to a Guide record opens that section', async ({ page }) => {
  const withGuide = GRAMMARS.find(hasGuide);
  test.skip(!withGuide, 'no grammar has a Guide');
  const html = readText(`${withGuide.code}/index.html`);
  const section = [...html.matchAll(/<article\b[^>]*>/g)]
    .map(([tag]) => ({
      id: /\bid="(sec-[^"]+)"/.exec(tag)?.[1],
      record: /\bdata-record="([^"]+)"/.exec(tag)?.[1],
    }))
    .find((s) => s.id && s.record);
  expect(section, 'a Guide section with a record GUID').toBeTruthy();
  const g = grammarPage(page, withGuide.code);
  await g.open(`obj-${section.record}`);
  await g.expectTab('guide');
  await expect(page.locator(`[id="${section.id}"]`)).toBeInViewport();
});

test('#issues falls back to the first tab when a grammar has no issues', async ({ page }) => {
  const withoutIssues = GRAMMARS.find((gr) => !readText(`${gr.code}/index.html`).includes('data-tab="issues"'));
  test.skip(!withoutIssues, 'every grammar has an Issues tab');
  const g = grammarPage(page, withoutIssues.code);
  await g.open('issues');
  const firstTab = await g.tabs.first().getAttribute('data-tab');
  await g.expectTab(firstTab);
});

test('changing the hash in-page to #obj-<template> opens the object drawer', async ({ page }) => {
  const withTemplates = GRAMMARS.find((g) => g.summary.templates > 0);
  test.skip(!withTemplates, 'no grammar has an affix template');
  const g = grammarPage(page, withTemplates.code);
  await g.open('rules');
  await g.expectContent('rules');
  const link = g.panel('rules').locator('a[href^="#obj-"]').first();
  await expect(link, 'a template with an address').toBeVisible();
  const href = await link.getAttribute('href');
  const title = await link.innerText();
  await g.showTab('sources');
  await page.evaluate((h) => { location.hash = h; }, href);
  await g.expectDrawer(true);
  await expect(g.drawerTitle).toHaveText(title);
});
