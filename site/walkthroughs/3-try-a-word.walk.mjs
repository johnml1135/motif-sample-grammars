import { test, expect } from './support/walk.mjs';
import { SMALL, data, exampleWords, hasExamples, lexiconRows, nonsense, smallest } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';

for (const grammar of SMALL) {
  const { code, name } = grammar;

  test(`${name}: a known word gives readings with glosses, an impossible one says so`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' && code !== smallest().code, 'one grammar is enough outside Chromium');
    test.skip(!hasExamples(grammar), 'the grammar has no example words to parse');
    const g = grammarPage(page, code);
    const rows = lexiconRows(code);
    const objects = data(code, 'objects');
    await g.open('try');
    await g.ready();

    // The chip is how most visitors start.
    await g.panel('try').locator('.example-chip').first().click();
    await expect(g.wordInput).toHaveValue(exampleWords(grammar)[0]);
    await expect(g.output.locator('.analysis-card').first()).toBeVisible();

    await g.parse(exampleWords(grammar).at(-1));
    await expect(g.output.locator('.analysis-card').first()).toBeVisible();
    // The parser names morphemes by id; the forms and glosses shown come from the site's lexicon.
    const chips = await g.chips.evaluateAll((all) =>
      all.map((c) => ({ guid: c.dataset.guid.toLowerCase(), gloss: c.querySelector('.morph-gloss').textContent })),
    );
    const glossed = chips.filter((c) => rows.get(c.guid)?.[2]);
    expect(glossed.length, 'no morpheme was found in the lexicon').toBeGreaterThan(0);
    for (const chip of glossed) expect(chip.gloss).toBe(rows.get(chip.guid)[2]);

    const { guid } = glossed[0];
    await g.chips.and(page.locator(`[data-guid="${glossed[0].guid}" i]`)).first().click();
    await g.expectDrawer(true);
    await expect(g.drawerTitle).toHaveText(objects[guid]?.name || rows.get(guid)[1]);
    await g.drawerClose.click();
    await g.expectDrawer(false);

    const word = nonsense(grammar);
    await g.parse(word);
    await expect(g.output).toContainText(`No analyses found for ${word} in this grammar.`);
    await expect(g.chips).toHaveCount(0);
  });
}

test('the rule trace can be asked for', async ({ page }) => {
  const grammar = smallest();
  const g = grammarPage(page, grammar.code);
  await g.open('try');
  await g.ready();
  await page.getByLabel('Rule trace').check();
  await g.parse(exampleWords(grammar)[0]);
  await expect(g.output.locator('.trace-details')).toBeVisible();
});

for (const grammar of SMALL) {
  const { code, name } = grammar;

  test(`${name}: every example word parses`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'running all examples once in Chromium is enough');
    test.skip(!hasExamples(grammar), 'the grammar has no example words to parse');
    const g = grammarPage(page, code);
    await g.open('try');
    await g.ready();
    for (const word of exampleWords(grammar)) {
      await g.parse(word);
      await expect(g.output.locator('.analysis-card').first(), `${code}: ${word} did not parse`).toBeVisible();
    }
    if (code === 'tam') {
      const fontStyle = await g.output.locator('.morph-chip .morph-form').first().evaluate((el) => getComputedStyle(el).fontStyle);
      expect(fontStyle, 'Tamil forms must not render italic').toBe('normal');
    }
  });
}
