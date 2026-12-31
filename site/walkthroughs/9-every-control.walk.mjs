// Every control on every page and tab, and in every state that shows more of them, at four screen
// sizes. support/kinds.mjs says what each kind of control is. Nothing is compared as a picture.
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, LARGE, SMALL, data, exampleWords, hasExamples, hasGuide, hasPhonemes, hasWords, nonsense, notWalked, readText, smallest, tabIds, typos } from './support/site.mjs';
import { KINDS, required } from './support/kinds.mjs';
import { VIEWPORTS } from './support/viewports.mjs';
import { expectClicksDoSomething, expectControlsUsable, expectNoSidewaysScroll } from './support/controls.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

const BY_SIZE = [...SMALL].sort((a, b) => a.packBytes - b.packBytes);
const ANY_SIZE = [...GRAMMARS].sort((a, b) => a.packBytes - b.packBytes);
const TAB_IDS = [...new Set(GRAMMARS.flatMap((g) => tabIds(g.code)))];
// These tabs start the parser, which a large grammar asks about first; the others never do.
const NEEDS_PARSER = ['try', 'scratchpad'];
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

/** A word of the Guides' word list that the parser reads in more than one way. */
function ambiguousWord(grammar) {
  if (!hasWords(grammar.code)) return undefined;
  return Object.entries(data(grammar.code, 'words').words).find(([word, item]) => item.r?.length > 1 && !/[-\s]/.test(word))?.[0];
}

/** A link of the Guide whose object names other objects, which the drawer then links. */
function linkWithRelated(grammar) {
  if (!hasGuide(grammar)) return undefined;
  const objects = data(grammar.code, 'objects');
  return [...HTML.get(grammar.code).matchAll(/class="fw-obj-link[^"]*" data-guid="([^"]+)"/g)]
    .map((m) => m[1])
    .find((guid) => objects[guid]?.links?.some(([, links]) => links.length));
}

/** Open the drawer from the Guide's link to `guid`. */
async function drawerFromGuide(page, grammar, guid) {
  const g = await onTab(page, grammar, 'guide');
  await g.panel('guide').locator(`.guide-section .fw-obj-link[data-guid="${guid}"]`).first().click();
  await g.expectDrawer(true);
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
    if (await sp.tiles.count()) {
      // The pointer stays where it clicked, and a tile that comes under it opens its card.
      await page.mouse.move(0, 0);
      await expect(sp.card).toHaveCount(0);
      return sp;
    }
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
      // The first word whose card leads on both to an entry or slot and to Try a Word.
      for (let i = 0; i < 20; i++) {
        await words.nth(i).click();
        await expect(card).toBeVisible();
        if ((await card.locator('.wc-link').count()) && (await card.locator('.gw-try').count())) return;
        await card.locator('.wc-close').click();
      }
      throw new Error('none of the first twenty marked words has a card that links to an entry and to Try a Word');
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
    arrange: (page, grammar) => drawerFromGuide(page, grammar, linkToSound(grammar)),
  },
  {
    name: 'drawer with related objects',
    scope: '#obj-drawer',
    has: (g) => Boolean(linkWithRelated(g)),
    lacking: 'no Guide links an object that names others',
    arrange: (page, grammar) => drawerFromGuide(page, grammar, linkWithRelated(grammar)),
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
    name: 'a word nothing is like',
    scope: '#sp-popover',
    has: hasExamples,
    lacking: 'no grammar has example words to take letters from',
    async arrange(page, grammar) {
      const sp = await onScratchpad(page, grammar);
      await sp.type(nonsense(grammar));
      await sp.openSuggestions(nonsense(grammar));
      await expect(page.locator('.sp-look-further')).toBeVisible();
    },
  },
  {
    name: 'a word with several readings',
    scope: '#sp-interlinear-view',
    has: (g) => Boolean(ambiguousWord(g)),
    lacking: 'no grammar has a word with several readings in its Guide',
    async arrange(page, grammar) {
      const sp = await onScratchpad(page, grammar);
      // A second word, so that choosing the other one does something.
      await sp.type(`${ambiguousWord(grammar)} ${exampleWords(grammar)[0]}`);
      await sp.mode('interlinear');
      // Chosen first: a click on the reading button that only reached the word would then change nothing.
      await sp.interlinear.first().locator('.il-w-surface').click();
      await expect(sp.analysis).toBeVisible();
      await expect(page.locator('.il-reading-btn')).toBeVisible();
    },
  },
  ...['templates', 'inflClasses', 'adHocRules', 'compounds', 'stemNames'].map((view) => ({
    name: `rules view ${view}`,
    scope: '#rules-list',
    has: (g) => data(g.code, 'rules')[view].length > 0,
    lacking: 'no grammar has anything in this view',
    async arrange(page, grammar) {
      await onTab(page, grammar, 'rules');
      await page.locator(`.subtab-btn[data-view="${view}"]`).click();
      await expect(page.locator('#rules-list > *').first()).toBeVisible();
    },
  })),
  ...[
    ['try', 'Try a Word'],
    ['scratchpad', 'the Scratchpad'],
  ].map(([id, tab]) => ({
    name: `large parser on ${tab}`,
    scope: `[data-tab-panel="${id}"] [data-load-engine]`,
    from: LARGE,
    has: () => true,
    lacking: 'no grammar is large enough to ask before loading',
    async arrange(page, grammar) {
      await onTab(page, grammar, id);
      await expect(page.locator(`[data-tab-panel="${id}"] [data-load-engine]`)).toBeVisible();
    },
  })),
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
    name: 'phonology with columns to show',
    scope: '[data-tab-panel="phonology"] .ph-view:not([hidden]) .ph-toggle',
    // It needs no parser, so a large grammar will do.
    from: ANY_SIZE,
    has: (g) => HTML.get(g.code).includes('data-show-aside'),
    lacking: 'no Phonology tab keeps columns out of the way',
    async arrange(page, grammar) {
      await onTab(page, grammar, 'phonology');
      const view = await page.locator('.ph-view:has([data-show-aside])').first().getAttribute('data-view');
      if (view !== 'features') await page.locator(`[data-show-view="${view}"]`).click();
      await expect(page.locator('.ph-view:not([hidden]) [data-show-aside]')).toBeVisible();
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
  ...[
    ['download menu', '.pop-download'],
    ['status note', '.pop-status'],
  ].map(([name, pop]) => ({
    name,
    scope: pop,
    frame: true,
    has: () => true,
    async arrange(page, grammar) {
      await onTab(page, grammar, 'try');
      await page.locator(`${pop} > summary`).click();
      await expect(page.locator(`${pop} .pop-box`)).toBeVisible();
    },
  })),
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

/** The grammar a state is walked on: the smallest that has what it needs. */
const grammarFor = (state) => (state.from || BY_SIZE).find(state.has);

const PAGES = [
  ['home', './', 'index.html'],
  ['pangloss/', 'pangloss/', 'pangloss/index.html'],
];

/** Slice the static HTML of one tab panel (supporting nested <section> elements inside it). */
function panelHtml(html, id) {
  const marker = new RegExp(`<section\\b[^>]*\\bdata-tab-panel="${id}"[^>]*>`).exec(html);
  if (!marker) return '';
  const start = marker.index + marker[0].length;
  const ends = [html.indexOf('<section class="tab-panel"', start), html.indexOf('</main>', start)].filter((i) => i >= 0);
  return html.slice(start, ends.length ? Math.min(...ends) : html.length);
}

/** Count static interactive controls in a tab panel to break ties when KINDS promises none. */
function panelControlEstimate(html, id) {
  const panel = panelHtml(html, id);
  return (panel.match(/<(?:a\b[^>]*\bhref=|button\b|input\b|select\b|textarea\b|summary\b)|\brole="button"/gi) || []).length;
}

/**
 * The grammars a tab's controls are used on: the one whose data promises the most kinds of control
 * on it, then any that adds a kind those before it lack.
 */
function walkedOn(id, size) {
  const has = (NEEDS_PARSER.includes(id) ? BY_SIZE : ANY_SIZE).filter((g) => tabIds(g.code).includes(id));
  const promised = (g) => required(`${id} tab`, HTML.get(g.code), size, g);
  const fallback = (g) => panelControlEstimate(HTML.get(g.code), id);
  const richest = has.reduce((best, g) => {
    const p = promised(g).length;
    const bp = promised(best).length;
    if (p !== bp) return p > bp ? g : best;
    return fallback(g) > fallback(best) ? g : best;
  }, has[0]);
  const chosen = richest ? [richest] : [];
  const covered = new Set(chosen.flatMap(promised));
  for (const g of has) {
    const more = promised(g).filter((name) => !covered.has(name));
    if (!more.length) continue;
    chosen.push(g);
    more.forEach((name) => covered.add(name));
  }
  return chosen;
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

    for (const id of TAB_IDS) {
      for (const grammar of walkedOn(id, size)) {
        test(`${grammar.name}, ${id} tab: using each control does something`, async ({ page }) => {
          const expected = required(`${id} tab`, HTML.get(grammar.code), size, grammar);
          if (!expected.length && panelControlEstimate(HTML.get(grammar.code), id) === 0) {
            notWalked(test, `${grammar.code} ${id} clicks`, 'no grammar has controls on this tab');
            test.skip(true, `no grammar has controls on the ${id} tab`);
          }
          test.setTimeout(180_000);
          await expectClicksDoSomething(page, {
            where: `${grammar.code} ${id}`,
            // The header, tabs and footer are the same round every tab: used once.
            frame: id === 'try',
            expected,
            restore: async () => {
              // A fresh page each time keeps one click from hiding the next one's effect.
              await onTab(page, grammar, id);
              await TABS[id]?.(page, grammar);
            },
          });
        });
      }
    }

    for (const state of OPENED) {
      if (state.screens && !state.screens.includes(size)) continue;
      const grammar = grammarFor(state);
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

test('every kind of control is used in some state, or says why it is skipped', () => {
  // What the walks above require, and so click: each page, tab and state on its grammar.
  const clicked = new Set();
  const add = (names) => names.forEach((name) => clicked.add(name));
  for (const { name: size } of VIEWPORTS) {
    for (const [state, , file] of PAGES) add(required(state, readText(file), size));
    for (const id of TAB_IDS) {
      for (const grammar of walkedOn(id, size)) add(required(`${id} tab`, HTML.get(grammar.code), size, grammar));
    }
    for (const state of OPENED) {
      const grammar = !state.screens || state.screens.includes(size) ? grammarFor(state) : undefined;
      if (grammar) add(required(state.name, HTML.get(grammar.code), size, grammar));
    }
  }
  const faults = [];
  for (const kind of KINDS) {
    if (kind.click !== 'each' && !kind.why) faults.push(`${kind.name}: ${kind.click} without a reason`);
    if (kind.click === 'skip' || clicked.has(kind.name)) continue;
    // What no grammar of this build has is not walked, and the run says so.
    const had = GRAMMARS.some((g) => (!kind.needs || kind.needs(g)) && (!kind.when || kind.when.test(HTML.get(g.code))));
    if ((kind.in || kind.wideIn) && (kind.needs || kind.when) && !had) notWalked(test, kind.name, 'no grammar of this build has it');
    else faults.push(`${kind.name}: no walk clicks it`);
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
