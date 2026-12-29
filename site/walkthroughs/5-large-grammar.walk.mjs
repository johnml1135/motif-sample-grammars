import { test, expect } from './support/walk.mjs';
import { LARGE, exampleWords, hasExamples, smallest, typos } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

// If no grammar is over the limit any more, the smallest one is served as if it were.
const grammar = LARGE.find(hasExamples) || smallest();

test.describe(`${grammar.name}, too large to load without asking`, () => {
  let packs;
  test.beforeEach(({ page, server }) => {
    packs = [];
    page.context().on('request', (r) => r.url().endsWith('.pgpack') && packs.push(r.url()));
    if (!LARGE.includes(grammar)) {
      server.faults.rewrite = (path, body) =>
        path.endsWith(`/${grammar.code}/`) || path.endsWith(`/${grammar.code}/index.html`)
          ? Buffer.from(body.toString().replace(/data-pack-bytes="\d+"/, 'data-pack-bytes="17000000"'))
          : body;
    }
  });

  test('Try a Word asks first, then loads, and the keyboard stays with the word', async ({ page }) => {
    const g = grammarPage(page, grammar.code);
    await g.open('try');
    await expect(g.status).toContainText('not loaded yet');
    await expect(g.loadButton('try')).toBeVisible();
    // The rest of the page works without the parser.
    await g.showTab('lexicon');
    await g.expectContent('lexicon');
    await g.showTab('try');
    expect(packs, 'nothing is downloaded before the visitor agrees').toEqual([]);

    await g.loadButton('try').focus();
    await page.keyboard.press('Enter');
    await expect(g.wordInput).toBeFocused();
    await g.ready();
    await g.parse(exampleWords(grammar)[0]);
    await expect(g.output.locator('.analysis-card').first()).toBeVisible();

    const sp = scratchpad(page, grammar.code);
    await g.showTab('scratchpad');
    await expect(sp.engineStatus).not.toContainText('not loaded yet');
    await sp.ready();
    expect(packs).toHaveLength(1);
  });

  test('the Scratchpad says it is not loaded, loads, then checks, with the keyboard kept', async ({ page }) => {
    const sp = scratchpad(page, grammar.code);
    await sp.open();
    await expect(sp.engineStatus).toContainText('not loaded yet');
    await expect(sp.statusBar).toContainText('large grammar');
    expect(packs).toEqual([]);

    await sp.loadButton.click();
    await expect(sp.textBox).toBeFocused();
    await sp.ready();
    await expect(sp.engineStatus).not.toContainText('not loaded yet');
    const text = exampleWords(grammar).slice(0, 2).join(' ');
    await sp.type(text);
    await sp.openCard(exampleWords(grammar)[0]);
    await sp.cardClose.click();
    await expect(sp.card).toHaveCount(0);

    // Pick a confirmed unparsed word before checking its suggestions popover.
    await sp.type(`${exampleWords(grammar)[0]} ${typos(grammar).join(' ')}`);
    const typo = (await sp.unknownWords())[0];
    expect(typo, 'an unparsed typo').toBeTruthy();
    await sp.openSuggestions(typo);
    await expect(sp.popover.locator('.sp-sugg-note').first()).toHaveText(/Suggestions|No suggestions/);
    await sp.popoverClose.click();

    await sp.mode('interlinear');
    await sp.type(exampleWords(grammar)[0]);
    await expect(sp.interlinear).toHaveCount(1);
    await expect(sp.interlinear.first().locator('.il-w-gloss')).not.toHaveText('…');

    const g = grammarPage(page, grammar.code);
    await g.showTab('try');
    await page.getByLabel('Rule trace').check();
    await g.parse(exampleWords(grammar)[0]);
    await expect(g.output.locator('.trace-details')).toBeVisible();
  });
});
