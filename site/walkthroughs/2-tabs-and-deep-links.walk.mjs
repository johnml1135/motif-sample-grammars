import { test, expect } from './support/walk.mjs';
import { GRAMMARS, readText } from './support/site.mjs';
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

    const section = anchors(code, /<article id="(sec-[^"]+)"/g).at(-1);
    await g.open(section);
    await page.reload();
    await g.expectTab('guide');
    await expect(page.locator(`[id="${section}"]`)).toBeInViewport();

    const phoneme = anchors(code, /<tr id="ph-([^"]+)"/g)[0];
    for (const address of [`ph-${phoneme}`, `obj-${phoneme}`]) {
      await g.open(address);
      await page.reload();
      await g.expectTab('phonology');
      await expect(page.locator(`[id="ph-${phoneme}"]`)).toBeInViewport();
    }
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
  for (const { code } of GRAMMARS) {
    const g = grammarPage(page, code);
    await g.open('rules');
    await g.expectContent('rules');
    const link = g.panel('rules').locator('a[href^="#obj-"]').first();
    if (!(await link.count())) continue;
    const href = await link.getAttribute('href');
    const title = await link.innerText();
    await page.goto('about:blank');
    await g.open(href.slice(1));
    await g.expectDrawer(true);
    await expect(g.drawerTitle).toHaveText(title);
    return;
  }
  test.skip(true, 'no grammar has a rules object with an address');
});
