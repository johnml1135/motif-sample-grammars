// The Scratchpad. Everything that depends on how its text is shown is in this file, so that a
// change of editor changes this file and no walkthrough. The editor underlines words in the text
// itself: they are not elements of their own, so a word is pointed at where its letters are drawn.
import { expect } from '@playwright/test';

const literal = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Notes whether a check has reported since the visitor last did something.
const watchChecks = () => {
  for (const type of ['keydown', 'pointerdown', 'input']) addEventListener(type, () => (window.walkChecked = false), true);
  new MutationObserver((changes) => {
    for (const { target } of changes) {
      const bar = (target.nodeType === 1 ? target : target.parentElement)?.closest('#sp-statusbar');
      if (bar && /^\d+ words? · /.test(bar.textContent) && !/checking \d+ more/.test(bar.textContent)) window.walkChecked = true;
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
};

export function scratchpad(page, code) {
  const editor = page.locator('#sp-editor .cm-content');
  const statusBar = page.locator('#sp-statusbar');
  const popover = page.locator('#sp-popover');
  const card = page.locator('.wc-card');

  /** Where `word` stands in the editor: a point on it, and how many letters come before its second. */
  const spot = (word, occurrence = 0) =>
    editor.evaluate((root, { pattern, occurrence }) => {
      const lineText = (line) => (line.querySelector('.cm-placeholder') ? '' : line.textContent);
      const lines = [...root.querySelectorAll('.cm-line')];
      const text = lines.map(lineText).join('\n');
      const re = new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'gu');
      let match;
      let start;
      for (let i = 0; (match = re.exec(text)); i++) {
        if (i === occurrence) {
          start = match.index;
          break;
        }
      }
      if (start === undefined) throw new Error(`no word /${pattern}/ occurrence ${occurrence} in the text`);
      const firstGrapheme = [...new Intl.Segmenter().segment(text.slice(start))][0]?.segment ?? text.slice(start, start + 1);
      const end = start + firstGrapheme.length;
      let lineOffset = 0;
      let lineEl = lines[0];
      for (const line of lines) {
        const len = lineText(line).length;
        if (start <= lineOffset + len) {
          lineEl = line;
          break;
        }
        lineOffset += len + 1;
      }
      const localStart = start - lineOffset;
      const localEnd = end - lineOffset;
      const range = document.createRange();
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let seen = 0;
      let startSet = false;
      for (let node = walker.nextNode(); node; seen += node.length, node = walker.nextNode()) {
        if (!startSet && localStart < seen + node.length) {
          range.setStart(node, localStart - seen);
          startSet = true;
        }
        if (startSet && localEnd <= seen + node.length) {
          range.setEnd(node, localEnd - seen);
          break;
        }
      }
      range.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = range.getClientRects()[0];
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, before: [...new Intl.Segmenter().segment(text.slice(0, start))].length };
    }, { pattern: literal(word), occurrence });

  /** Point at, tap or reach by keyboard `word` in the editor, and ask about it. */
  async function ask(word, by, occurrence = 0) {
    const { x, y, before } = await spot(word, occurrence);
    if (by === 'touch') return page.touchscreen.tap(x, y);
    if (by === 'mouse') return page.mouse.click(x, y);
    await editor.focus();
    await page.keyboard.press('Control+Home');
    for (let i = 0; i <= before; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+Period');
  }

  const self = {
    statusBar,
    engineStatus: page.locator('#sp-engine-status'),
    popover,
    card,
    cardClose: card.locator('.wc-close'),
    popoverClose: popover.locator('#sp-pop-close'),
    tiles: popover.locator('.wc-tile'),
    interlinear: page.locator('#sp-il-surface .il-word-card'),
    analysis: page.locator('#sp-il-panel'),
    loadButton: page.locator('[data-tab-panel="scratchpad"] [data-load-engine]'),
    samples: page.locator('.sp-sample-btn'),
    textBox: editor,

    async open() {
      await page.addInitScript(watchChecks);
      await page.goto(`${code}/#scratchpad`);
    },
    async ready() {
      await expect(editor).toBeVisible();
      await expect(self.engineStatus).toHaveClass(/\bready\b/, { timeout: 60_000 });
    },

    text: () => editor.evaluate((el) => [...el.querySelectorAll('.cm-line')].map((line) => (line.querySelector('.cm-placeholder') ? '' : line.textContent)).join('\n')),
    expectText: (text) => expect.poll(() => self.text()).toBe(text),
    expectEmpty: () => self.expectText(''),

    /** Put `text` in the editor as a visitor would, and wait until it has been checked. */
    async type(text) {
      // The page object may be used on a page that another one opened.
      await page.evaluate(watchChecks);
      await editor.focus();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Delete');
      await page.keyboard.type(text);
      await self.expectChecked(text);
    },
    /** The marks on the page describe `text`. */
    async expectChecked(text) {
      await self.expectText(text);
      await expect.poll(() => page.evaluate(() => window.walkChecked), { message: 'the text is not checked' }).toBe(true);
      await expect(statusBar).toHaveText(/^\d+ words? · /);
      await expect(statusBar).not.toContainText(/checking \d+ more/);
    },

    /** The words marked as not recognised, in order. */
    unknownWords: () => editor.locator('.sp-deco-underline').allTextContents(),
    async expectUnknown(word, is = true) {
      await expect.poll(async () => (await self.unknownWords()).includes(word), { message: `${word} marked as unknown` }).toBe(is);
    },

    /** Ask about a marked word by mouse or finger, and wait for its suggestions. */
    async openSuggestions(word, { touch = false, occurrence = 0 } = {}) {
      await ask(word, touch ? 'touch' : 'mouse', occurrence);
      await self.expectSuggestionsAnswered(word);
    },
    async openSuggestionsByKeyboard(word) {
      await ask(word, 'keyboard');
      await self.expectSuggestionsAnswered(word);
    },
    async expectSuggestionsAnswered(word) {
      await expect(popover).toBeVisible();
      await expect(popover.locator('.sp-popover-head strong')).toHaveText(word);
      await expect(popover.locator('.sp-sugg-note').first()).toHaveText(/Suggestions|No suggestions/);
    },

    /** Open the card of a recognised word in the text. */
    async openCard(word, { by = 'mouse' } = {}) {
      await ask(word, by);
      await expect(card).toBeVisible();
      // The card shows before its readings, and is drawn again, wider, as they and then their links
      // arrive: until then its buttons move, and some are not there yet.
      await expect(card.locator('.wc-link').first()).toBeVisible();
    },
    /** The keyboard is back in the text the card's word belongs to. */
    expectFocusOnWord: () => expect(editor).toBeFocused(),

    async mode(name) {
      const button = page.locator(`[data-sp-mode="${name}"]`);
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    },
    clear: () => page.locator('#sp-clear-btn').click(),
  };
  return self;
}
