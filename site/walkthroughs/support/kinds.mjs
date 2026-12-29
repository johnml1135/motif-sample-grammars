// Every kind of control on the site, in one place: what is clicked, what is sampled and what is
// skipped, each with its reason. A control that matches no entry fails the walk, so a new kind of
// control cannot go untested by not being noticed. The first entry that matches wins.
//
//   click   'each'    every one of them is clicked
//           'sample'  the first, the middle and the last: many of one kind, drawn by the same code
//           'skip'    none; `why` says who tests it instead, or why nothing would show
// Every kind that is not skipped is shown, and so clicked, by at least one state.
//   act     how it is used: 'click' (default), 'type' (text and Enter), 'choose' (a list),
//           'tick' (a checkbox)
//   in      the states of 9-every-control that must show it (and, unless skipped, click it)
//   wideIn  states that must show it on the wide and normal screens only (the contents list)
//   screens its `in` states need show it only on these sizes
//   when    it need be shown only if the page's HTML matches
//   needs   it need be shown only if the grammar's data says it has what the control is for
//   chrome  the frame round every tab: clicked once on each size, not on every tab
import { sizeToConfirm } from '../../assets/pack-size.js';
import { data, hasExamples, hasGuide, hasGuideLinks, hasWords } from './site.mjs';

const large = (g) => Boolean(sizeToConfirm(g.packBytes));
const many = (g) => data(g.code, 'lexicon').rows.length > 100; // more than one page of the lexicon
const sentences = (g) => g.sentences.length > 0;
const words = (g) => hasGuide(g) && hasWords(g.code);

const each = (name, match, more) => ({ name, match, click: 'each', ...more });
const sample = (name, match, why, more) => ({ name, match, click: 'sample', why, ...more });
const skip = (name, match, why, more) => ({ name, match, click: 'skip', why, ...more });
const chrome = { chrome: true, in: ['try tab'] };

export const KINDS = [
  // ---- Nothing to see when clicked ----
  skip('scrolling box', '[role="group"][tabindex="0"], [role="region"][tabindex="0"], pre[tabindex="0"]', 'takes focus only so that the keyboard can scroll a wide table or block'),
  skip('mail address', 'a[href^="mailto:"]', 'opens the visitor’s mail program, outside the page'),
  each('load a large parser', '[data-load-engine]', { in: ['large parser on Try a Word', 'large parser on the Scratchpad'], needs: large }),

  // ---- The frame round every page ----
  each('site name', '.site-header .brand', chrome),
  each('header link', '.site-header nav a', chrome),
  each('footer link', '.site-footer a', chrome),
  each('download button', '.pop-download > summary', { chrome: true, in: ['try tab', 'download menu'] }),
  each('status button', '.pop-status > summary', { chrome: true, in: ['try tab', 'status note'] }),
  each('download', '.pop-download .dl-item', { in: ['download menu'] }),
  each('grammar banner link', '.grammar-banner a', chrome),
  each('tab', '.tab-btn', chrome),
  each('tab arrow', '.tabs-more', { chrome: true, in: ['try tab', 'tabs scrolled to the end'], screens: ['phone'] }),

  // ---- Home and About ----
  sample('grammar card name', '.grammar-card h3 a', 'one for each grammar', { in: ['home'] }),
  sample('grammar card button', '.card-actions a', 'the same buttons on each grammar’s card', { in: ['home'], byText: true }),
  sample('grammar card link', '.card-meta-links a', 'the same links on each grammar’s card', { in: ['home'], byText: true }),
  sample('grammar card quality link', '.card-quality a', 'one or more for each grammar', { in: ['home'], when: /class="card-quality"/ }),
  each('page contents link', '.page-toc a', { in: ['pangloss/'] }),

  // ---- Try a Word ----
  each('word box', '#word-input', { act: 'type', in: ['try tab'] }),
  each('parse button', '#parse-btn', { in: ['try tab'], fresh: '#parse-output' }),
  each('rule trace box', '#trace-toggle', { act: 'tick', then: 'parse', in: ['try tab'] }),
  sample('example word', '.example-chip', 'one for each example word', { in: ['try tab'], fresh: '#parse-output', needs: hasExamples }),
  sample('morpheme', '.morph-chip', 'one for each morpheme of the answer', { in: ['try tab'], needs: hasExamples }),

  // ---- Scratchpad ----
  each('scratchpad mode', '.sp-mode-btn', { in: ['scratchpad tab'] }),
  sample('sample sentence', '.sp-sample-btn', 'one for each sample sentence', { in: ['scratchpad tab'], needs: sentences }),
  each('clear', '#sp-clear-btn', { in: ['scratchpad tab'] }),
  each('undo replacement', '#sp-undo-btn', { in: ['after a replacement'] }),
  each('next unrecognised word', '#sp-next-btn', { in: ['scratchpad tab'] }),
  each('editor', '#sp-editor [contenteditable="true"], #sp-textarea', { act: 'type', in: ['scratchpad tab'] }),
  each('close suggestions', '#sp-pop-close', { in: ['suggestions'] }),
  sample('suggestion', '.wc-pick', 'one for each suggestion', { in: ['suggestions'] }),
  sample('suggestion details', '.wc-details', 'one for each suggestion', { in: ['suggestions'], screens: ['phone'] }),
  each('look further', '.sp-look-further', { in: ['a word nothing is like'] }),
  each('interlinear lines', '.il-display-btn', { in: ['interlinear view'] }),
  sample('reading of a word', '.il-reading-btn', 'one for each word with several readings', { in: ['a word with several readings'] }),
  sample('interlinear word', '.il-word-card', 'one for each word of the text', { in: ['interlinear view'] }),
  each('close analysis', '#il-panel-close', { in: ['interlinear view'] }),
  sample('morpheme of an analysis', '.flex-cell-btn', 'one for each morpheme of each reading', { in: ['interlinear view'] }),

  // ---- Word cards, of the Scratchpad and the Guide ----
  each('close card', '.wc-close', { in: ['word card', 'Guide word card'] }),
  sample('entry or slot of a card', '.wc-link', 'one for each morpheme and slot of a reading', { in: ['word card', 'Guide word card'] }),
  each('try the card’s word', '.gw-try', { in: ['Guide word card'] }),
  sample('note link of a card', '.wc-card a[href]', 'links to the same tracker', { in: ['word card'] }),

  // ---- Guide and Issues ----
  each('section search', '.guide-search', { act: 'type', in: ['guide tab'], needs: hasGuide }),
  each('contents button', '.toc-toggle', { in: ['guide tab'], screens: ['half', 'phone'], needs: hasGuide }),
  sample('contents link', '.toc-link', 'one for each section or issue', { wideIn: ['guide tab'], in: ['contents unfolded'], screens: ['half', 'phone'], needs: hasGuide }),
  sample('marked word', '.lw[role="button"]', 'one for each word of the language in the text', { in: ['guide tab'], needs: words }),
  // ---- Rules ----
  each('rules view', '.subtab-btn', { in: ['rules tab'] }),
  each('rules filter', '#rules-filter', { act: 'type', in: ['rules tab'] }),
  sample('slot of a template', '.slot-box', 'one for each slot of each template', { in: ['rules tab', 'rules view templates'], needs: (g) => g.summary.templates > 0 }),
  sample('object named in a rules list', '#rules-list a.fw-obj-link', 'one for each card of a view, drawn by that view’s code; each view is its own state', {
    in: ['rules view templates', 'rules view compounds', 'rules view stemNames'],
  }),
  sample('row of a rules table', '#rules-list .row-open', 'one for each row of a view, drawn by that view’s code; each view is its own state', {
    in: ['rules view inflClasses', 'rules view adHocRules'],
  }),

  // ---- Text of any tab ----
  sample('drawer link in text', '.tab-panel .fw-obj-link:not(.slot-box)', 'one for each object or section named in text and tables', { in: ['guide tab'], needs: hasGuideLinks }),
  each('folded part', 'summary', { in: ['sources tab'], when: /About the Grammar Guide export<\/summary>/ }),

  // ---- Phonology ----
  each('phonology columns', '[data-show-view]', { in: ['phonology tab'], when: /data-show-view=/ }),
  each('highlight list', '[data-highlight]', { act: 'choose', in: ['phonology tab'], when: /data-highlight=/ }),
  each('show more columns', '[data-show-aside]', { act: 'tick', in: ['phonology tab', 'phonology with columns to show'], when: /data-show-aside/ }),
  sample('sound or class to choose', '.ph-pick', 'one for each row and column head', { in: ['phonology tab', 'phonology classes view'], when: /class="ph-pick"/ }),
  sample('column head link', '.ph-col', 'one for each column', { in: ['phonology tab'], when: /class="ph-col"/ }),
  sample('sound in a list', '.ph-seg', 'one for each sound named', { in: ['phonology tab'], when: /class="ph-seg"/ }),
  sample('class in a formula', '.ph-cls', 'one for each class named', { in: ['phonology tab'], when: /class="ph-cls"/ }),
  each('close phoneme details', '.ph-detail button:not(.ph-pick)', { in: ['phoneme details'], when: /class="ph-pick"/ }),

  // ---- Lexicon ----
  sample('row of the lexicon', '#lex-tbody .row-open', 'one for each entry on the page, each given its listener by the same code', { in: ['lexicon tab'] }),
  each('lexicon search', '#lex-search', { act: 'type', in: ['lexicon tab'] }),
  each('part of speech', '#lex-pos', { act: 'choose', in: ['lexicon tab'] }),
  each('previous page', '#lex-prev', { in: ['lexicon page 2'] }),
  each('next page', '#lex-next', { in: ['lexicon tab'], needs: many }),

  // ---- Object drawer ----
  each('close drawer', '#drawer-close', { in: ['drawer'] }),
  each('show in Phonology', '.drawer-goto', { in: ['drawer of a sound'] }),
  each('try in the parser', '#drawer-try-btn', { in: ['drawer'] }),
  sample('link in the drawer', '.drawer a[href]', 'one for each related object', { in: ['drawer with related objects'] }),

  // ---- Plain links ----
  sample('button link in a tab', 'main .tab-panel a.btn', 'the licence and other files', { byText: true, in: ['sources tab'] }),
  sample('link in text', 'main a[href]:not([class]), main a.v, main a.a', 'links written in the text; 1-links follows every one', { in: ['pangloss/'] }),
];

/** What the browser needs of an entry. */
export const FOR_PAGE = KINDS.map(({ name, match, click, byText, chrome: frame }) => ({ name, match, click, byText: Boolean(byText), chrome: Boolean(frame) }));

/**
 * The kinds that `state` must show at screen `size`. `html` is the page's; `grammar` is its entry
 * of data/meta.json, or nothing for the pages of no one grammar.
 */
export const required = (state, html, size, grammar) =>
  KINDS.filter((k) => {
    const sized = !k.screens || k.screens.includes(size);
    const wide = k.wideIn?.includes(state) && (size === 'wide' || size === 'normal');
    if (!(wide || (sized && k.in?.includes(state)))) return false;
    return (!k.when || k.when.test(html)) && (!k.needs || Boolean(grammar && k.needs(grammar)));
  }).map((k) => k.name);
