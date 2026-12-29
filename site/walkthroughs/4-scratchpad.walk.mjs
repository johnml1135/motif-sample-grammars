import { test, expect } from './support/walk.mjs';
import { SMALL, exampleWords, hasExamples, lexiconRows, smallest, typos } from './support/site.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

/** Type two good words around the grammar's likely misspellings, and pick one with suggestions. */
async function misspelled(sp, grammar) {
  const [first, second] = exampleWords(grammar);
  const text = `${first} ${typos(grammar).join(' ')} ${second}.`;
  await sp.type(text);
  for (const word of await sp.unknownWords()) {
    await sp.openSuggestions(word);
    if (await sp.tiles.count()) return { text, word, good: first };
    await sp.popoverClose.click();
  }
  throw new Error('no likely misspelling got a suggestion');
}

for (const grammar of SMALL) {
  const { code, name } = grammar;
  const only = (browserName) => {
    test.skip(browserName !== 'chromium' && code !== smallest().code, 'one grammar is enough outside Chromium');
    test.skip(!hasExamples(grammar), 'the grammar has no example words to type');
  };

  test(`${name}: type, see the marked word, take a suggestion, and the rest is unchanged`, async ({ page, browserName }) => {
    only(browserName);
    const sp = scratchpad(page, code);
    await sp.open();
    await sp.ready();
    const { text, word, good } = await misspelled(sp, grammar);
    await sp.expectUnknown(good, false);

    // Each suggestion says what it means, from the same lexicon as the Lexicon tab.
    await expect(sp.tiles.locator('.wc-wait')).toHaveCount(0);
    const glossed = sp.tiles.filter({ has: page.locator('.wc-root') });
    await expect(glossed.first()).toBeVisible();
    // A mouse opens the card by resting on the suggestion.
    await glossed.first().locator('.wc-pick').hover();
    await expect(sp.card.locator('.wc-reading').first()).toBeVisible();
    const link = sp.card.locator('.wc-r-form .wc-link').first();
    await expect(link).toBeVisible();
    expect(lexiconRows(code).has((await link.getAttribute('data-guid')).toLowerCase())).toBe(true);
    await sp.cardClose.click();
    await expect(sp.card).toHaveCount(0);

    const replacement = await glossed.first().locator('.wc-pick').getAttribute('data-sugg');
    await glossed.first().locator('.wc-pick').click();
    const after = text.replace(` ${word} `, ` ${replacement} `);
    await sp.expectText(after);
    await sp.expectChecked(after);
    await expect(sp.popover).toBeHidden();
    await sp.expectUnknown(replacement, false);
  });

  test(`${name}: a word's card closes by mouse and by keyboard`, async ({ page, browserName }) => {
    only(browserName);
    const sp = scratchpad(page, code);
    await sp.open();
    await sp.ready();
    const [word, other] = exampleWords(grammar);
    await sp.type(`${word} ${other}`);

    await sp.openCard(word);
    await sp.cardClose.click();
    await expect(sp.card).toHaveCount(0);

    await sp.openCard(word, { by: 'keyboard' });
    await page.keyboard.press('Escape');
    await expect(sp.card).toHaveCount(0);
    await sp.expectFocusOnWord(word);

    await sp.openCard(word, { by: 'keyboard' });
    await sp.cardClose.focus();
    await page.keyboard.press('Enter');
    await expect(sp.card).toHaveCount(0);
    await sp.expectFocusOnWord(word);
  });
}

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });

  test('a card and a list of suggestions open and close by touch', async ({ page }) => {
    const grammar = smallest();
    const sp = scratchpad(page, grammar.code);
    await sp.open();
    await sp.ready();
    const [word] = exampleWords(grammar);
    await sp.type(`${word} ${typos(grammar)[0]}`);

    await sp.openCard(word, { by: 'touch' });
    await sp.cardClose.tap();
    await expect(sp.card).toHaveCount(0);

    await sp.openCard(word, { by: 'touch' });
    await page.getByRole('heading', { level: 1 }).tap();
    await expect(sp.card).toHaveCount(0);

    const [unknown] = await sp.unknownWords();
    await sp.openSuggestions(unknown, { touch: true });
    await sp.popoverClose.tap();
    await expect(sp.popover).toBeHidden();
  });
});

test('Interlinear mode, the sample sentences and Clear', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();

  for (const [i, sample] of grammar.sentences.entries()) {
    await sp.samples.nth(i).click();
    await sp.expectText(sample.text);
    await sp.expectChecked(sample.text);
  }

  const [first, second] = exampleWords(grammar);
  await sp.type(`${first} ${second}`);
  await sp.mode('interlinear');
  await expect(sp.interlinear).toHaveCount(2);
  await expect(sp.interlinear.first().locator('.il-w-gloss')).not.toHaveText('…');
  await sp.interlinear.first().locator('.il-w-surface').click();
  await expect(sp.analysis).toBeVisible();
  await expect(sp.analysis.locator('h3')).toHaveText(first);
  await expect(sp.analysis.locator('.flex-reading').first()).toBeVisible();
  await sp.analysis.getByRole('button', { name: 'Close' }).click();
  await expect(sp.analysis).toBeHidden();

  await sp.mode('spell');
  await sp.clear();
  await sp.expectEmpty();
  await expect(sp.statusBar).toHaveText(/Type or pick a sample/);
});
