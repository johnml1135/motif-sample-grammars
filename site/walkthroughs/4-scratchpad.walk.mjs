import { test, expect } from './support/walk.mjs';
import { SMALL, exampleWords, hasExamples, lexiconRows, notWalked, smallest, typos } from './support/site.mjs';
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
    // Tap the plain status line on the side of the editor the card leaves free, without scrolling.
    const [cardBox, engineBox] = await Promise.all([sp.card.boundingBox(), sp.engineStatus.boundingBox()]);
    const outside =
      engineBox && cardBox && engineBox.y >= 0 && engineBox.y + engineBox.height <= cardBox.y ? sp.engineStatus : sp.statusBar;
    await outside.tap();
    await expect(sp.card).toHaveCount(0);

    const [unknown] = await sp.unknownWords();
    await sp.openSuggestions(unknown, { touch: true });
    await sp.popoverClose.tap();
    await expect(sp.popover).toBeHidden();

    // Tap Details on a suggestion tile to open the card, then pick a replacement directly.
    await sp.type(`${word} ${typos(grammar).join(' ')}`);
    let picked = null;
    for (const candidate of await sp.unknownWords()) {
      await sp.openSuggestions(candidate, { touch: true });
      if (await sp.tiles.count()) {
        picked = candidate;
        break;
      }
      await sp.popoverClose.tap();
    }
    expect(picked, 'a typo with suggestions on touch').toBeTruthy();
    const detailsBtn = sp.tiles.first().locator('.wc-details');
    await expect(detailsBtn).toBeVisible();
    await detailsBtn.tap();
    await expect(sp.card).toBeVisible();
    await expect(sp.card.locator('.wc-link').first()).toBeVisible();
    await sp.cardClose.tap();
    await expect(sp.card).toHaveCount(0);

    const pickBtn = sp.tiles.first().locator('.wc-pick');
    const replacement = await pickBtn.getAttribute('data-sugg');
    await pickBtn.tap();
    await expect(sp.popover).toBeHidden();
    await expect.poll(() => sp.text()).toContain(replacement);
  });
});

test('suggestions asked for before the editor has loaded get their glosses', async ({ page }) => {
  const grammar = smallest();
  // Lookups of glosses wait until told, so that the editor arrives while they are still out.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    let held = [];
    Worker.prototype.postMessage = function (message, ...rest) {
      if (held && message?.type === 'gloss') held.push([this, message]);
      else post.call(this, message, ...rest);
    };
    window.walkSendGlosses = () => {
      for (const [worker, message] of held) post.call(worker, message);
      held = null;
    };
  });
  let arrive;
  const editorMayArrive = new Promise((resolve) => (arrive = resolve));
  await page.route('**/assets/editor.js', async (route) => {
    await editorMayArrive;
    await route.continue();
  });
  const sp = scratchpad(page, grammar.code);
  // Firefox holds the load event for the script that has not arrived.
  await page.goto(`${grammar.code}/#scratchpad`, { waitUntil: 'domcontentloaded' });
  await expect(sp.engineStatus).toHaveClass(/\bready\b/, { timeout: 60_000 });
  await page.locator('#sp-textarea').fill(typos(grammar).join(' '));
  const marked = page.locator('#sp-preview [data-sp-idx]');
  await expect(marked.first()).toBeVisible();
  for (let i = 0; ; i++) {
    expect(i, 'a likely misspelling with a suggestion').toBeLessThan(await marked.count());
    await marked.nth(i).click();
    await expect(sp.popover.locator('.sp-sugg-note').first()).toHaveText(/Suggestions|No suggestions/);
    if (await sp.tiles.count()) break;
    await sp.popoverClose.click();
  }
  arrive();
  await expect(sp.textBox).toBeVisible();
  await page.evaluate(() => window.walkSendGlosses());
  await expect(sp.tiles.locator('.wc-wait')).toHaveCount(0);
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

test('Undo restores replaced text and hides on further edits', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();
  const { text } = await misspelled(sp, grammar);
  const undoBtn = page.locator('#sp-undo-btn');
  await expect(undoBtn).toBeHidden();

  await sp.tiles.first().locator('.wc-pick').click();
  await expect(undoBtn).toBeVisible();
  await undoBtn.click();
  await sp.expectText(text);
  await sp.expectChecked(text);
  await expect(undoBtn).toBeHidden();

  // Making a replacement then typing hides Undo.
  for (const w of await sp.unknownWords()) {
    await sp.openSuggestions(w);
    if (await sp.tiles.count()) break;
    await sp.popoverClose.click();
  }
  await sp.tiles.first().locator('.wc-pick').click();
  await expect(undoBtn).toBeVisible();
  await sp.textBox.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await expect(undoBtn).toBeHidden();
});

test('Next unknown cycles and wraps, and reports when all words are recognised', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();
  const [good] = exampleWords(grammar);
  const [t1, t2] = typos(grammar);
  await sp.type(`${t1} ${good} ${t2}`);
  const unknowns = await sp.unknownWords();
  expect(unknowns.length).toBeGreaterThanOrEqual(2);
  const nextBtn = page.locator('#sp-next-btn');

  // Move caret to the start so Next unknown visits the first flagged word deterministically.
  await sp.textBox.focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await nextBtn.click();
  await sp.expectSuggestionsAnswered(unknowns[0]);
  await nextBtn.click();
  await sp.expectSuggestionsAnswered(unknowns[1]);
  await nextBtn.click();
  await sp.expectSuggestionsAnswered(unknowns[0]);

  await sp.type(good);
  await nextBtn.click();
  await expect(sp.statusBar).toContainText('Every checked word is recognised');
});

test('Look further finishes, deduplicates, and caps suggestions at 8', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();
  await sp.type(typos(grammar).join(' '));
  let found = false;
  for (const word of await sp.unknownWords()) {
    await sp.openSuggestions(word);
    if (await sp.popover.locator('.sp-look-further').isVisible()) {
      found = true;
      break;
    }
    await sp.popoverClose.click();
  }
  if (!found) return notWalked(test, 'Look further', 'every typo already had 8 one-edit suggestions or no wider search');
  await sp.popover.locator('.sp-look-further').click();
  await expect(sp.popover.locator('.sp-sugg-further')).toHaveCount(0, { timeout: 15_000 });
  await expect(sp.popover.locator('.sp-sugg-note').first()).toHaveText(/Suggestions|No suggestions/);
  const words = await sp.tiles.locator('.wc-pick').evaluateAll((els) => els.map((el) => el.getAttribute('data-sugg')));
  expect(words.length).toBeLessThanOrEqual(8);
  expect(new Set(words).size).toBe(words.length);
});

test('replacing the second occurrence of a repeated word leaves the first unchanged', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();
  const [good] = exampleWords(grammar);
  let target = null;
  await sp.type(typos(grammar).join(' '));
  for (const word of await sp.unknownWords()) {
    await sp.openSuggestions(word);
    if (await sp.tiles.count()) {
      target = word;
      break;
    }
    await sp.popoverClose.click();
  }
  expect(target, 'a typo with suggestions').toBeTruthy();
  await sp.popoverClose.click();

  await sp.type(`${target} ${good} ${target}`);
  await sp.openSuggestions(target, { occurrence: 1 });
  const replacement = await sp.tiles.first().locator('.wc-pick').getAttribute('data-sugg');
  await sp.tiles.first().locator('.wc-pick').click();
  await sp.expectText(`${target} ${good} ${replacement}`);
});

test('Interlinear toggles, drawer links, reading cycle, multi-line text, editing, and unparsed jump', async ({ page }) => {
  const grammar = smallest();
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await sp.ready();
  const [first, second] = exampleWords(grammar);
  await sp.type(`${first},\n${second}.`);
  await sp.mode('interlinear');
  await expect(page.locator('#sp-il-surface .il-line')).toHaveCount(2);
  await expect(page.locator('#sp-il-surface .il-punct').first()).toHaveText(',');
  await expect(sp.interlinear.first().locator('.il-w-gloss')).not.toHaveText('…');

  // Display toggles: Glosses, Morphemes, Both
  await page.locator('[data-il-display="glosses"]').click();
  await expect(sp.interlinear.first().locator('.il-w-gloss')).toBeVisible();
  await expect(sp.interlinear.first().locator('.il-w-morphs')).toHaveCount(0);

  await page.locator('[data-il-display="morphemes"]').click();
  await expect(sp.interlinear.first().locator('.il-w-morphs')).toBeVisible();
  await expect(sp.interlinear.first().locator('.il-w-gloss')).toHaveCount(0);

  await page.locator('[data-il-display="both"]').click();
  await expect(sp.interlinear.first().locator('.il-w-morphs')).toBeVisible();
  await expect(sp.interlinear.first().locator('.il-w-gloss')).toBeVisible();

  // Analysis drawer morpheme button opens the object drawer.
  await sp.interlinear.first().locator('.il-w-surface').click();
  await expect(sp.analysis).toBeVisible();
  await sp.analysis.locator('.flex-cell-btn[data-guid]').first().click();
  await expect(page.locator('#obj-drawer')).toHaveAttribute('aria-hidden', 'false');
  await page.locator('#drawer-close').click();
  await expect(page.locator('#obj-drawer')).toHaveAttribute('aria-hidden', 'true');

  // Editing text while #sp-il-panel is open closes it.
  await sp.type(`${first} ${second}`);
  await expect(sp.analysis).toBeHidden();

  // Reading cycle on an ambiguous word, if any example/sentence word has multiple readings.
  const candidates = [...new Set([...exampleWords(grammar), ...grammar.sentences.flatMap((s) => s.text.match(/[\p{L}\p{M}]+/gu) || [])])];
  await sp.type(candidates.join(' '));
  await sp.mode('interlinear');
  await expect(page.locator('#sp-il-surface .il-w-surface')).toHaveText(candidates);
  await expect(page.locator('#sp-il-surface .il-w-gloss', { hasText: /^…$/ })).toHaveCount(0);
  const cycleBtn = page.locator('#sp-il-surface .il-reading-btn').first();
  if (await cycleBtn.count()) {
    const before = await cycleBtn.innerText();
    await cycleBtn.click();
    await expect(cycleBtn).not.toHaveText(before);
  } else {
    notWalked(test, 'Interlinear reading cycle', 'no example or sample word had multiple readings');
  }

  // Clicking an unparsed word switches to Spell Check and opens its suggestions popover.
  await sp.mode('spell');
  await sp.type(`${first} ${typos(grammar).join(' ')}`);
  const bad = (await sp.unknownWords())[0];
  expect(bad, 'an unparsed typo').toBeTruthy();
  await sp.type(`${first} ${bad}`);
  await sp.mode('interlinear');
  await expect(page.locator('#sp-il-surface .il-w-surface')).toHaveText([first, bad]);
  const unparsed = page.locator('#sp-il-surface .il-word-card.is-unparsed').first();
  await expect(unparsed).toBeVisible();
  await unparsed.click();
  await expect(page.locator('[data-sp-mode="spell"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(sp.popover).toBeVisible();
  await expect(sp.popover.locator('.sp-popover-head strong')).toHaveText(bad);
});
