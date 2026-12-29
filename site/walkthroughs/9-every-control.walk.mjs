// Every control on every page and tab, and in every state that shows more of them, at four screen
// sizes. support/kinds.mjs says what each kind of control is. Nothing is compared as a picture.
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, SMALL, data, exampleWords, hasExamples, hasGuide, hasPhonemes, hasWords, nonsense, notWalked, readText, smallest, tabIds, typos } from './support/site.mjs';
import { KINDS, required } from './support/kinds.mjs';
import { VIEWPORTS } from './support/viewports.mjs';
import { expectClicksDoSomething, expectControlsUsable, expectNoSidewaysScroll } from './support/controls.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

const BY_SIZE = [...SMALL].sort((a, b) => a.packBytes - b.packBytes);
const HTML = new Map(GRAMMARS.map((g) => [g.code, readText(`${g.code}/index.html`)]));

/** Half way down a Guide or Issues page, the contents list and the text do not lie over each other. */
async function expectContentsClearOfText(page, where) {
  const overlap = await page.locator('.tab-panel.active .guide-layout').evaluate((layout) => {
    window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2);
    const list = layout.querySelector('.guide-sidebar').getBoundingClientRect();
    const text = layout.querySelector('.guide-content').getBoundingClientRect();
    const width = Math.min(list.right, text.right) - Math.max(list.left, text.left);
    const height = Math.min(list.bottom, text.bottom) - Math.max(list.top, text.top);
    window.scrollTo(0, 0);
    return width > 1 && height > 1 ? `${Math.round(width)}x${Math.round(height)}px` : '';
  });
  expect(overlap, `${where}: the contents list lies over the text`).toBe('');
}

/** A link in the Guide to a sound, class or rule of the Phonology tab, whose drawer offers to show it. */
function linkToSound(grammar) {
  const html = HTML.get(grammar.code);
  const sounds = new Set([...html.matchAll(/id="ph-([^"]+)"/g)].map((m) => m[1]));
  return [...html.matchAll(/class="fw-obj-link[^"]*" data-guid="([^"]+)"/g)].map((m) => m[1]).find((guid) => sounds.has(guid));
}

/** Wait for the parts of the page that a state is about. */
async function onTab(page, grammar, id) {
  const g = grammarPage(page, grammar.code);
  await page.goto('about:blank');
  await g.open(id);
  await g.expectContent(id);
  return g;
}

async function onScratchpad(page, grammar) {
  await onTab(page, grammar, 'scratchpad');
  const sp = scratchpad(page, grammar.code);
  await sp.ready();
  return sp;
}

/** Type likely misspellings and leave the suggestions of the first that has any open. */
async function suggestions(page, grammar) {
  const sp = await onScratchpad(page, grammar);
  await sp.type(`${exampleWords(grammar)[0]} ${typos(grammar).join(' ')}`);
  for (const unknown of await sp.unknownWords()) {
    await sp.openSuggestions(unknown);
    if (await sp.tiles.count()) return sp;
    await sp.popoverClose.click();
  }
  throw new Error('no likely misspelling got a suggestion');
}

// How each tab is brought to the state in which it is used.
const TABS = {
  async try(page, grammar) {
    const g = grammarPage(page, grammar.code);
    if (grammar.hasPack) await g.ready();
    if (grammar.hasPack && hasExamples(grammar)) await g.parse(exampleWords(grammar)[0]);
  },
  async scratchpad(page, grammar) {
    const sp = scratchpad(page, grammar.code);
    await sp.ready();
    // Something to clear, and a word to go to.
    await sp.type(`${exampleWords(grammar)[0]} ${nonsense(grammar)}`);
  },
};

// The states that show controls a freshly opened tab does not. `has` reads the grammar's data.
const OPENED = [
  {
    name: 'Guide word card',
    scope: '.gw-card',
    has: (g) => hasGuide(g) && hasWords(g.code),
    lacking: 'no grammar has a Guide with marked words',
    async arrange(page, grammar) {
      const g = await onTab(page, grammar, 'guide');
      const words = g.panel('guide').locator('.lw[role="button"][tabindex="0"]');
      const card = page.locator('.gw-card');
      // The first word whose card leads on to an entry or slot.
      for (let i = 0; i < 20; i++) {
        await words.nth(i).click();
        await expect(card).toBeVisible();
        if (await card.locator('.wc-link').count()) return;
        await card.locator('.wc-close').click();
      }
      throw new Error('none of the first twenty marked words has a card with a link');
    },
  },
  {
    name: 'drawer',
    scope: '#obj-drawer',
    has: (g) => g.hasPack && hasExamples(g),
    lacking: 'no grammar has example words to parse',
    async arrange(page, grammar) {
      const g = await onTab(page, grammar, 'try');
      await g.ready();
      await g.parse(exampleWords(grammar)[0]);
      await page.locator('#parse-output .morph-chip.root').first().click();
      await g.expectDrawer(true);
    },
  },
  {
    name: 'drawer of a sound',
    scope: '#obj-drawer',
    has: (g) => Boolean(linkToSound(g)),
    lacking: 'no Guide links a sound, class or rule of its Phonology tab',
    async arrange(page, grammar) {
      const g = await onTab(page, grammar, 'guide');
      await g.panel('guide').locator(`.guide-section .fw-obj-link[data-guid="${linkToSound(grammar)}"]`).first().click();
      await g.expectDrawer(true);
    },
  },
  {
    name: 'word card',
    scope: '.wc-card',
    has: hasExamples,
    lacking: 'no grammar has example words to type',
    async arrange(page, grammar) {
      const [word] = exampleWords(grammar);
      const sp = await onScratchpad(page, grammar);
      await sp.type(word);
      await sp.openCard(word);
      // The card shows before its readings, and its morphemes become links after those: until
      // then it lacks controls that are about to be there.
      await expect(sp.card.locator('.wc-link').first()).toBeVisible();
    },
  },
  { name: 'suggestions', scope: '#sp-popover', has: hasExamples, lacking: 'no grammar has example words to misspell', arrange: suggestions },
  {
    name: 'after a replacement',
    scope: '.sp-samples',
    has: hasExamples,
    lacking: 'no grammar has example words to misspell',
    async arrange(page, grammar) {
      const sp = await suggestions(page, grammar);
      await sp.tiles.first().locator('.wc-pick').click();
      await expect(page.locator('#sp-undo-btn')).toBeVisible();
    },
  },
  {
    name: 'interlinear view',
    scope: '#sp-interlinear-view',
    has: hasExamples,
    lacking: 'no grammar has example words to type',
    async arrange(page, grammar) {
      const sp = await onScratchpad(page, grammar);
      await sp.type(exampleWords(grammar).slice(0, 2).join(' '));
      await sp.mode('interlinear');
      await sp.interlinear.first().locator('.il-w-surface').click();
      await expect(sp.analysis).toBeVisible();
    },
  },
  {
    name: 'lexicon page 2',
    scope: '.pagination',
    has: (g) => data(g.code, 'lexicon').rows.length > 100,
    lacking: 'no lexicon is longer than a page',
    async arrange(page, grammar) {
      await onTab(page, grammar, 'lexicon');
      await page.locator('#lex-next').click();
      await expect(page.locator('#lex-prev')).toBeEnabled();
    },
  },
  {
    name: 'phonology classes view',
    scope: '.phonology',
    has: (g) => HTML.get(g.code).includes('data-show-view="classes"'),
    lacking: 'no Phonology tab has a second view',
    async arrange(page, grammar) {
      await onTab(page, grammar, 'phonology');
      await page.locator('[data-show-view="classes"]').click();
      await expect(page.locator('.ph-view[data-view="classes"]')).toBeVisible();
    },
  },
  {
    name: 'phoneme details',
    scope: '.phonology .ph-detail',
    has: hasPhonemes,
    lacking: 'no grammar has phonemes',
    async arrange(page, grammar) {
      const g = await onTab(page, grammar, 'phonology');
      await g.panel('phonology').locator('.ph-view:visible .ph-pick').first().click();
      await expect(page.locator('.ph-detail')).toBeVisible();
    },
  },
  {
    name: 'contents unfolded',
    scope: '.tab-panel.active .guide-sidebar',
    screens: ['half', 'phone'],
    has: hasGuide,
    lacking: 'no grammar has a Guide',
    async arrange(page, grammar) {
      await onTab(page, grammar, 'guide');
      await page.locator('.tab-panel.active .toc-toggle').click();
    },
  },
  {
    name: 'tabs scrolled to the end',
    scope: '.tabs-wrap',
    screens: ['phone'],
    frame: true,
    has: () => true,
    async arrange(page, grammar) {
      await onTab(page, grammar, 'try');
      await page.locator('.tabs').evaluate((tabs) => (tabs.scrollLeft = tabs.scrollWidth));
      await expect(page.locator('.tabs-more-left')).toBeVisible();
    },
  },
];

const STATES = ['home', 'pangloss/', ...GRAMMARS.flatMap((g) => tabIds(g.code).map((id) => `${id} tab`)), ...OPENED.map((s) => s.name)];
const PAGES = [
  ['home', './', 'index.html'],
  ['pangloss/', 'pangloss/', 'pangloss/index.html'],
];

/** Of the grammars that have the tab, the one whose data promises the most kinds of control on it. */
function richest(id, size) {
  const has = BY_SIZE.filter((g) => tabIds(g.code).includes(id));
  const promised = (g) => required(`${id} tab`, HTML.get(g.code), size, g).length;
  return has.reduce((best, g) => (promised(g) > promised(best) ? g : best), has[0]);
}

for (const { name: size, ...screen } of VIEWPORTS) {
  test.describe(`${size} screen`, () => {
    test.use(screen);

    test('home and About PanGloss: every control can be used', async ({ page }) => {
      for (const [state, address, file] of PAGES) {
        await page.goto(address);
        await expectControlsUsable(page, address, 'body', required(state, readText(file), size));
        await expectNoSidewaysScroll(page, address);
      }
    });

    for (const [state, address, file] of PAGES) {
      test(`${state}: using each control does something`, async ({ page }) => {
        test.slow();
        await expectClicksDoSomething(page, {
          where: address,
          frame: true,
          expected: required(state, readText(file), size),
          restore: async () => {
            await page.goto(address);
          },
        });
      });
    }

    for (const grammar of GRAMMARS) {
      const { code, name } = grammar;
      const html = HTML.get(code);

      test(`${name}: every control on every tab can be used`, async ({ page }) => {
        test.slow();
        const g = grammarPage(page, code);
        const usable = async (state, where) => {
          await expectControlsUsable(page, where, 'body', required(state, html, size, grammar));
          await expectNoSidewaysScroll(page, where);
        };
        await g.open('guide');
        for (const id of tabIds(code)) {
          await g.showTab(id);
          await g.expectContent(id);
          // The page's own header and footer are checked with each tab. A large grammar's parser is
          // not loaded here, so nothing that needs it is expected.
          const live = id !== 'try' && id !== 'scratchpad' ? null : SMALL.find((s) => s.code === code);
          if (live) await TABS[id](page, live);
          if (id === 'try' || id === 'scratchpad') {
            if (live) await usable(`${id} tab`, `${code} ${id}`);
            else await usable('', `${code} ${id}`);
          } else await usable(`${id} tab`, `${code} ${id}`);
          if (id === 'rules') {
            const views = g.panel(id).locator('.subtab-btn');
            for (let i = 1; i < (await views.count()); i++) {
              await views.nth(i).click();
              await usable('', `${code} ${id}, view ${i + 1}`);
            }
          }
          if (id === 'lexicon' && data(code, 'lexicon').rows.length > 100) {
            await page.locator('#lex-next').click();
            await usable('lexicon page 2', `${code} ${id}, page 2`);
          }
          if (id === 'phonology' && html.includes('data-show-view="classes"')) {
            await page.locator('[data-show-view="classes"]').click();
            await usable('', `${code} ${id}, classes`);
          }
          if (!(await g.panel(id).locator('.guide-layout').count())) continue;
          await expectContentsClearOfText(page, `${code} ${id}`);
          // Where the contents list folds, it is checked unfolded as well.
          const unfold = g.panel(id).locator('.toc-toggle:visible');
          if (!(await unfold.count())) continue;
          await unfold.click();
          await usable(id === 'guide' ? 'contents unfolded' : '', `${code} ${id}, contents unfolded`);
          await unfold.click();
        }
      });
    }

    for (const id of [...new Set(SMALL.flatMap((g) => tabIds(g.code)))]) {
      const grammar = richest(id, size);
      test(`${grammar.name}, ${id} tab: using each control does something`, async ({ page }) => {
        test.setTimeout(180_000);
        await expectClicksDoSomething(page, {
          where: `${grammar.code} ${id}`,
          // The header, tabs and footer are the same round every tab: used once.
          frame: id === 'try',
          expected: required(`${id} tab`, HTML.get(grammar.code), size, grammar),
          restore: async () => {
            // A fresh page each time keeps one click from hiding the next one's effect.
            await onTab(page, grammar, id);
            await TABS[id]?.(page, grammar);
          },
        });
      });
    }

    for (const state of OPENED) {
      if (state.screens && !state.screens.includes(size)) continue;
      const grammar = BY_SIZE.find(state.has);
      test(`${grammar?.name || 'no grammar'}: controls in the state "${state.name}"`, async ({ page }) => {
        test.skip(!grammar, state.lacking);
        test.setTimeout(180_000);
        const restore = () => state.arrange(page, grammar);
        const expected = required(state.name, HTML.get(grammar.code), size, grammar);
        await restore();
        await expectControlsUsable(page, state.name, state.scope, expected);
        await expectNoSidewaysScroll(page, state.name);
        await expectClicksDoSomething(page, { where: state.name, scope: state.scope, frame: state.frame, expected, restore });
      });
    }

    test('controls in the folded parts of every tab', async ({ page }) => {
      const grammar = smallest();
      const g = grammarPage(page, grammar.code);
      await g.open('guide');
      for (const id of tabIds(grammar.code)) {
        await g.showTab(id);
        await g.expectContent(id);
        const folded = g.panel(id).locator('details:not([open])');
        if (!(await folded.count())) continue;
        await folded.evaluateAll((all) => all.forEach((d) => (d.open = true)));
        await expectControlsUsable(page, `${grammar.code} ${id}, unfolded`);
      }
    });
  });
}

test('every kind of control is used in some state, or says why not', () => {
  const faults = [];
  for (const kind of KINDS) {
    const states = [...(kind.in || []), ...(kind.wideIn || [])];
    if (kind.click !== 'each' && !kind.why) faults.push(`${kind.name}: ${kind.click} without a reason`);
    if (kind.click === 'skip') continue;
    if (!states.length && !kind.optional) faults.push(`${kind.name}: in no state, and not said to be optional`);
    const unknown = states.filter((s) => !STATES.includes(s) && !/ tab$/.test(s));
    if (unknown.length) faults.push(`${kind.name}: no such state: ${unknown.join(', ')}`);
    // What no grammar of this build has is not walked, and the run says so.
    if (kind.needs && !SMALL.some(kind.needs)) notWalked(test, kind.name, 'no grammar of this build has it');
  }
  for (const state of OPENED) if (!KINDS.some((k) => k.in?.includes(state.name))) faults.push(`${state.name}: no kind is expected there`);
  expect(faults).toEqual([]);
});

// The check is only as good as its search for controls.
test('the control search finds the controls the data says are there', async ({ page }) => {
  const grammar = smallest();
  const g = grammarPage(page, grammar.code);
  await g.open('try');
  await g.ready();
  const count = await expectControlsUsable(page, 'try tab');
  expect(count).toBeGreaterThan(grammar.examples.length + grammar.sentences.length);
});
