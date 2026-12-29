// Live words: what counts as a word, what may be said of it, and the cards. All data is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import {
  analyse,
  grammarForms,
  isLetterList,
  judge,
  layoutInterlinear,
  liveWords,
  mapMarks,
  splitMark,
} from '../lib/guide-words.mjs';
import { parseAndRenderGuide } from '../lib/fwmd-guide.mjs';
import { renderIssuesPanel } from '../lib/issues.mjs';
import { createGuideWords } from '../assets/guide-words.js';

const langs = new Set(['qq']);
const words = (text) => splitMark(text).filter((p) => p.word).map((p) => p.text);
const rows = [
  ['e-tak', 'tak', 'walk', 'v', 'stem'],
  ['e-mi', 'mi', 'PL', 'n', 'prefix'],
  ['e-ru', 'ru', 'PAST', 'v', 'suffix'],
  ['e-vel', 'vel', 'stem of go', 'v', 'bound stem'],
];
const phonemes = ['a', 'e', 'i', 'o', 'u', 't', 'k', 'n', 'ng', 'th', 'க', '்'];
const grammar = grammarForms({ rows, morphForms: { a1: ['e-tak', 'dak'] }, phonemes });
const ok = (n) => ({ status: 'ok', analyses: Array.from({ length: n }, () => ({ morphs: [] })) });

test('a mark is split into words, and joined again it is unchanged', () => {
  for (const text of ['lo ba, ki (tak) → mi/ru.', '*nok', "ng' tak’", '  a  e ']) {
    assert.equal(splitMark(text).map((p) => p.text).join(''), text);
  }
  assert.deepEqual(words('lo ba, (tak) → mi/ru.'), ['lo', 'ba', 'tak', 'mi', 'ru']);
  assert.deepEqual(words('*nok'), ['nok']);
  assert.deepEqual(words("ng'"), ["ng'"]);
  assert.ok(isLetterList(['a', 'e', 'ng'], grammar));
  assert.ok(!isLetterList(['na', 'u'], grammar), 'a short phrase is not a list of letters');
  assert.ok(!isLetterList(['a'], grammar));
  assert.deepEqual(words('‘mi tak’, ‘ng’’ ng’.'), ['mi', 'tak', 'ng’', 'ng’']);
});

test('each kind of mark gets only what PanGloss or the lexicon said', () => {
  const none = { status: 'ok', analyses: [] };
  const say = (word, parsed) => judge(word, parsed, grammar);
  assert.deepEqual(say('taku', ok(1)), { state: 'reads', incomplete: false });
  assert.deepEqual(say('vel', none), { state: 'stem', entries: ['e-vel'] });
  assert.deepEqual(say('-vel', undefined), { state: 'stem', entries: ['e-vel'] });
  assert.deepEqual(say('Dak', none), { state: 'stem', entries: ['e-tak'] });
  assert.deepEqual(say('nok', none), { state: 'none' });
  assert.deepEqual(say('qok', { status: 'SKIPPED', analyses: [] }), { state: 'none' });
  assert.equal(say('mi+tak', { status: 'SKIPPED', analyses: [] }), null);
  assert.equal(say('nok', { ...none, unavailable: ['x'] }), null);
  assert.equal(say('nok', undefined), null);
  assert.deepEqual(say('nok', { status: 'TIMEOUT', analyses: [] }), { state: 'stopped' });
  assert.deepEqual(say('tak', { status: 'CAPPED', analyses: [{ morphs: [] }] }), { state: 'reads', incomplete: true });
});

test('phonemes, letters and affixes on their own are not words unless PanGloss reads them', () => {
  const none = { status: 'ok', analyses: [] };
  for (const word of ['th', 'TH', 'ng', 'a', 'q', 'க்']) assert.equal(judge(word, none, grammar), null, word);
  assert.equal(judge('th', { status: 'TIMEOUT', analyses: [] }, grammar), null);
  for (const word of ['-ru', 'mi-', '-zz']) assert.equal(judge(word, undefined, grammar), null, word);
  assert.equal(judge('ru', none, grammar), null, 'an affix written without its hyphen');
  assert.deepEqual(judge('a', ok(1), grammar), { state: 'reads', incomplete: false });
  assert.deepEqual(judge('கக', none, grammar), { state: 'none' }, 'two letters make a word');
});

test('only marked text outside links and code is offered', () => {
  const seen = [];
  const out = mapMarks(
    '<p>mi <em>ru</em> <code>tak</code> <span lang="qq" dir="ltr">lo <strong>ba</strong></span> ' +
      '<a href="#x"><span lang="qq">ko</span></a> <span lang="qq"><a href="#y">ni</a></span> ' +
      '<span lang="en">no</span></p>',
    langs,
    (text) => {
      seen.push(text.trim());
      return text;
    },
  );
  assert.deepEqual(seen.filter(Boolean), ['lo', 'ba']);
  assert.match(out, /<span class="lv" lang="qq" dir="ltr">/);
  assert.doesNotMatch(out, /class="lv" lang="en"/);
});

const guideHtml = (body) =>
  `<main><section class="tab-panel" data-tab-panel="try"><span lang="qq">outside</span></section>` +
  `<section class="tab-panel" data-tab-panel="guide"><div class="guide-content">${body}</div></section></main>`;
const extracted = {
  summary: { vernacularWs: ['qq'] },
  lexicon: { rows },
  morphIndex: { f: {} },
  objects: {},
};

test('a mark in a link stays a link to the object, however the Guide writes it', () => {
  const guid = '00000000-0000-4000-8000-000000000001';
  const source = [
    `See [[tak]{.lang lang=qq}](/objects/${guid}).`,
    `See [[tak]{.v}](/objects/${guid}) and [the form [tak]{.v} here](/objects/${guid}).`,
    `Also [tak](/objects/${guid}){.v} and [[tak](/objects/${guid})]{.v}.`,
  ].join('\n\n');
  const guide = parseAndRenderGuide(source, { vernacular: 'qq', analysis: 'en' });
  const body = guide.records[0].discussionHtml;
  assert.match(body, /<a [^>]*class="fw-obj-link"[^>]*><span lang="qq"/, 'the mark is inside the link');
  assert.match(body, /<a [^>]*class="fw-obj-link"[^>]*lang="qq"[^>]*>tak<\/a>/, 'the attribute on a link gives the language');
  const live = liveWords(guideHtml(body), { code: 'qq', extracted, pangloss: '', pack: '' });
  const marked = mapMarks(body, langs, (t) => {
    assert.ok(!t.includes('tak'), `a word in a link was offered: ${t}`);
    return t;
  });
  assert.equal((marked.match(/fw-obj-link/g) || []).length, 5);
  assert.doesNotMatch(live.html, /class="lw /);
});

test('interlinear lines become columns without changing a word', () => {
  const html =
    '<div class="interlinear">\n<p>word: <span lang="qq">mitak</span>\nmorphemes: <span lang="qq">mi tak</span>\n' +
    'gloss: PL walk\ntranslation: they walk</p>\n</div>';
  const out = layoutInterlinear(html);
  assert.match(out, /<th scope="row">morphemes:<\/th><td><span lang="qq">mi<\/span><\/td><td><span lang="qq">tak<\/span><\/td>/);
  assert.match(out, /<td>PL<\/td><td>walk<\/td>/);
  assert.match(out, /<td colspan="2">they walk<\/td>/);
  const uneven = layoutInterlinear(html.replace('PL walk', 'PL'));
  assert.doesNotMatch(uneven, /colspan/);
  assert.equal(layoutInterlinear('<div class="interlinear">\n<p>free text</p>\n</div>'), '<div class="interlinear">\n<p>free text</p>\n</div>');
});

test('analyse gives the card data and escapes nothing into markup', () => {
  const asked = [];
  const ask = (requests) => {
    asked.push(requests);
    return requests.map((r) => {
      if (r.op === 'parse') {
        return r.word === 'mitak'
          ? { status: 'ok', analyses: [{ morphs: [{ form: 'f1', msa: 's1' }, { form: 'f2', msa: 's2' }] }] }
          : { status: 'ok', analyses: [] };
      }
      if (r.op === 'templates') return { templates: [] };
      return {
        entries: [
          { id: 'E-MI', headword: { qq: 'mi' }, msas: [{ id: 's1', kind: 'inflectional' }], senses: [{ msaId: 's1', gloss: { en: 'PL' } }] },
          { id: 'e-tak', headword: { qq: 'tak' }, msas: [{ id: 's2', kind: 'stem' }], senses: [{ msaId: 's2', gloss: { en: 'walk' } }] },
        ],
      };
    });
  };
  const { states, data } = analyse(['mitak', '-vel', 'nok', 'mi+x'], { ask, grammar, rows, objects: {}, vernacular: 'qq' });
  assert.deepEqual([...states], [['mitak', 'reads'], ['-vel', 'stem'], ['nok', 'none']]);
  assert.equal(asked[0][0].casePolicy, 'written-then-lower');
  assert.deepEqual(asked[0].map((r) => r.word), ['mitak', 'nok', 'mi+x']);
  const morphs = data.words.mitak.r[0].map((i) => data.morphs[i]);
  assert.deepEqual(morphs.map((m) => m.gloss), ['PL', 'walk']);
  assert.equal(morphs[1].entryId, 'e-tak');
  assert.equal(morphs[1].isRoot, true);
  assert.equal(data.entries[data.words['-vel'].e[0]].id, 'e-vel');
});

/** A stand-in for the PanGloss program: it answers `serve` from a table, or fails. */
function fakePangloss(dir, mode) {
  const file = path.join(dir, `pangloss-${mode}`);
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(__filename + '.args', JSON.stringify(process.argv.slice(2)));
if (${JSON.stringify(mode)} === 'fail') { process.stderr.write('broken'); process.exit(1); }
for (const line of fs.readFileSync(0, 'utf8').trim().split('\\n')) {
  const r = JSON.parse(line);
  const analyses = r.word === 'tak' ? [{ morphs: [] }] : [];
  if (${JSON.stringify(mode)} === 'short' && r.id !== '0') continue;
  console.log(JSON.stringify({ type: 'result', id: r.id, status: 'ok', analyses }));
}
`,
    { mode: 0o755 },
  );
  return file;
}

test('a build without PanGloss warns, a missing program or pack stops it, a failing batch does not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-words-'));
  const pack = path.join(dir, 'qq.pgpack');
  fs.writeFileSync(pack, '');
  const html = guideHtml('<p><span lang="qq">tak nok</span> <span lang="qq">&lt;b&gt; &amp; "x"</span></p>');
  const warnings = [];
  const build = (pangloss, packFile = pack) =>
    liveWords(html, { code: 'qq', extracted, pangloss, pack: packFile, warn: (m) => warnings.push(m) });
  try {
    const result = build('');
    assert.equal(result.data, null);
    assert.doesNotMatch(result.html, /class="lw|lw-legend/);
    assert.match(result.html, /<span class="lv" lang="qq">tak nok<\/span>/);
    assert.match(warnings.pop(), /marked words shown plain.*--pangloss/);
    assert.throws(() => build(path.join(dir, 'absent')), /program is not there/);
    assert.throws(() => build(fakePangloss(dir, 'ok'), path.join(dir, 'no.pgpack')), /no pack/);
    for (const mode of ['fail', 'short']) {
      const result = build(fakePangloss(dir, mode));
      assert.equal(result.data, null);
      assert.match(result.html, />tak nok</);
    }
    assert.equal(warnings.length, 2);

    const live = build(fakePangloss(dir, 'ok'));
    assert.match(live.html, /<span class="lw lw-reads">tak<\/span>/);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'pangloss-ok.args'), 'utf8')).includes('--guess=false'));
    assert.match(live.html, /<span class="lw lw-none">nok<\/span>/);
    assert.match(live.html, /lw-legend/);
    assert.match(live.html, /&lt;b&gt; &amp; &quot;x&quot;/, 'text stays text');
    assert.match(live.html, /<span lang="qq">outside<\/span>/, 'other tabs are left alone');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- The cards in a page ----

const DATA = {
  words: { tak: { r: [[0]] }, nok: {}, ko: {}, '-ru': { e: [0] }, '<i>': {} },
  morphs: [{ form: '<tak>', gloss: 'walk & go', isRoot: true, entryId: 'e-tak' }],
  entries: [{ id: 'e-ru', form: 'ru', gloss: 'PAST', pos: 'v', type: 'suffix' }],
};

async function page(data = DATA) {
  const lw = (w, s = 'reads') => `<span class="lw lw-${s}">${w}</span>`;
  const dom = new JSDOM(
    `<section data-tab-panel="guide"><article class="guide-section" id="one"><p><span lang="qq">${lw('tak')} ${lw('nok', 'none')} ${lw('-ru', 'stem')}</span></p></article>` +
      `<article class="guide-section" id="two"><p>${lw('ko', 'stopped')} ${lw('unknown')}</p></article></section><button id="after">after</button>`,
    { pretendToBeVisual: true },
  );
  const tried = [];
  const doc = dom.window.document;
  const api = createGuideWords({ tryWord: (w) => tried.push(w), fetchData: async () => data, doc });
  await api.load();
  const word = (w) => [...doc.querySelectorAll('.lw')].find((e) => e.textContent === w);
  const key = (el, name, extra = {}) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra }));
  return { dom, doc, tried, word, key };
}

test('each section is one tab stop, and arrow keys move among its words', async () => {
  const { doc, word, key } = await page();
  const stops = () => [...doc.querySelectorAll('.lw[tabindex="0"]')].map((e) => e.textContent);
  assert.deepEqual(stops(), ['tak', 'ko']);
  assert.equal(word('unknown').getAttribute('role'), null, 'a word without data stays text');
  word('tak').focus();
  key(word('tak'), 'ArrowRight');
  assert.equal(doc.activeElement, word('nok'));
  assert.deepEqual(stops(), ['nok', 'ko']);
  key(word('nok'), 'End');
  assert.equal(doc.activeElement, word('-ru'));
  key(word('-ru'), 'ArrowRight');
  assert.equal(doc.activeElement, word('-ru'), 'it stops at the section’s end');
  key(word('-ru'), 'Home');
  assert.equal(doc.activeElement, word('tak'));
});

test('Enter or a click opens one card, and Escape, Close and Tab return the focus', async () => {
  const { doc, tried, word, key } = await page();
  const cards = () => doc.querySelectorAll('.gw-card');
  word('tak').focus();
  key(word('tak'), 'Enter');
  assert.equal(cards().length, 1);
  assert.equal(doc.activeElement, cards()[0]);
  assert.match(cards()[0].innerHTML, /&lt;tak&gt;/);
  assert.match(cards()[0].textContent, /walk & go/);
  assert.equal(cards()[0].querySelector('.wc-link').dataset.guid, 'e-tak');
  key(doc.activeElement, 'Escape');
  assert.equal(cards().length, 0);
  assert.equal(doc.activeElement, word('tak'));

  word('nok').click();
  assert.match(cards()[0].textContent, /PanGloss gives no reading for this form/);
  word('-ru').click();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /-ru/);
  assert.match(cards()[0].textContent, /PAST/);
  assert.equal(cards()[0].querySelector('.gw-try'), null);
  cards()[0].querySelector('.wc-close').click();
  assert.equal(doc.activeElement, word('-ru'));

  word('ko').click();
  assert.match(cards()[0].textContent, /reached a limit/);
  const last = cards()[0].querySelector('.gw-try');
  last.focus();
  key(last, 'Tab');
  assert.equal(cards().length, 0);
  assert.equal(doc.activeElement, word('ko'));

  word('tak').click();
  cards()[0].querySelector('.gw-try').click();
  assert.deepEqual(tried, ['tak']);
  assert.equal(cards().length, 0);
});

test('a resize places the open card again, and leaving the tab closes it', async () => {
  const { dom, doc, word } = await page();
  let top = 10;
  word('tak').getClientRects = () => [{ top, bottom: top + 16, left: 10, right: 50, width: 40, height: 16 }];
  word('tak').click();
  const card = doc.querySelector('.gw-card');
  const before = card.style.top;
  top = 300;
  const errors = [];
  dom.window.addEventListener('error', (e) => errors.push(e.message));
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.deepEqual(errors, []);
  assert.notEqual(card.style.top, before);
  for (const name of ['hashchange', 'popstate']) {
    if (!doc.querySelector('.gw-card')) word('tak').click();
    dom.window.dispatchEvent(new dom.window.Event(name));
    assert.equal(doc.querySelector('.gw-card'), null, name);
  }
});

test('a press outside closes the card, and a partial reading says it reached a limit', async () => {
  const { dom, doc, word } = await page({ ...DATA, words: { ...DATA.words, tak: { r: [[0]], i: 1 } } });
  word('tak').click();
  assert.match(doc.querySelector('.gw-card').textContent, /reached a limit.*before that/);
  doc.getElementById('after').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  assert.equal(doc.querySelector('.gw-card'), null);
});

test('a card link puts the focus on the word before the page opens the drawer', async () => {
  const { doc, word } = await page();
  let had = null;
  doc.addEventListener('click', (e) => {
    if (e.target.closest('.fw-obj-link')) had = doc.activeElement;
  });
  word('tak').click();
  doc.querySelector('.gw-card .wc-link').click();
  assert.equal(doc.querySelector('.gw-card'), null);
  assert.equal(had, word('tak'), 'the drawer records the word as what to return to');
});

test('a docked drawer keeps the card beside it, a covering one closes it, and Escape takes the card first', async () => {
  const { dom, doc, word, key } = await page();
  doc.body.insertAdjacentHTML('beforeend', '<aside class="drawer" id="obj-drawer"></aside>');
  const drawer = doc.getElementById('obj-drawer');
  let wide = true;
  dom.window.matchMedia = () => ({ matches: wide });
  Object.defineProperty(drawer, 'offsetLeft', { value: 400 });
  word('tak').getClientRects = () => [{ top: 10, bottom: 26, left: 900, right: 940, width: 40, height: 16 }];
  word('tak').click();
  drawer.classList.add('open');
  doc.dispatchEvent(new dom.window.CustomEvent('drawer-change'));
  assert.ok(parseFloat(doc.querySelector('.gw-card').style.left) < 400);
  let reached = false;
  doc.addEventListener('keydown', () => (reached = true));
  key(doc.querySelector('.gw-card'), 'Escape');
  assert.equal(doc.querySelector('.gw-card'), null);
  assert.equal(reached, false, 'the drawer’s Escape did not run');

  word('tak').click();
  wide = false;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.equal(doc.querySelector('.gw-card'), null);
});

test('Escape hides a word’s glosses and leaves the drawer beside the page open', async () => {
  const { dom, doc, word, key } = await page();
  dom.window.setTimeout = (fn) => (fn(), 0);
  word('tak').focus();
  word('tak').dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }));
  assert.ok(doc.querySelector('.gw-tip'));
  let reached = 0;
  doc.addEventListener('keydown', () => reached++);
  key(word('tak'), 'Escape');
  assert.equal(doc.querySelector('.gw-tip'), null);
  assert.equal(reached, 0, 'the drawer’s Escape did not run');
  assert.equal(doc.activeElement, word('tak'));
  key(word('tak'), 'Escape');
  assert.equal(reached, 1, 'with nothing on top, Escape goes on to the drawer');
});

test('a drawer that comes to cover the page takes the card and keeps the keyboard on its word', async () => {
  const { dom, doc, word } = await page();
  doc.body.insertAdjacentHTML('beforeend', '<aside class="drawer open"></aside>');
  let wide = true;
  dom.window.matchMedia = () => ({ matches: wide });
  word('tak').click();
  wide = false;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.equal(doc.querySelector('.gw-card'), null);
  assert.equal(doc.activeElement, word('tak'));
});

test('a tab with no live word fetches nothing', () => {
  const doc = new JSDOM('<article class="guide-section"><p>plain</p></article>').window.document;
  let fetched = 0;
  const api = createGuideWords({ tryWord() {}, fetchData: async () => ++fetched && DATA, doc });
  api.load();
  assert.equal(fetched, 0);
});

test('the Pages build gives the site build the PanGloss program it downloaded', () => {
  const read = (name) => fs.readFileSync(new URL(`../../.github/${name}`, import.meta.url), 'utf8');
  const yml = read('actions/build-site/action.yml');
  const build = yml.split('\n').find((line) => line.includes('node build.mjs'));
  assert.match(build, / --pangloss \.\.\/\.bin\/pangloss\b/);
  assert.match(yml, /-o \.bin\/pangloss/);
});

test('build.mjs writes words.json beside the page, and stops when a pack it needs is missing', () => {
  const site = fileURLToPath(new URL('..', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-build-words-'));
  // The fixture's issues are written in swh; say that is the grammar's writing system.
  const snapshot = fs.readFileSync(path.join(site, 'test/fixtures/issues-snapshots/zzz.json'), 'utf8');
  fs.mkdirSync(path.join(dir, 'snapshots'));
  fs.writeFileSync(path.join(dir, 'snapshots', 'zzz.json'), snapshot.replace('"project": {}', '"project": { "vernacularWritingSystems": ["swh"] }'));
  const build = (packs) =>
    spawnSync(
      process.execPath,
      [
        path.join(site, 'build.mjs'), '--out', path.join(dir, 'out'),
        '--grammars', path.join(site, 'test/fixtures/issues-grammar'),
        '--snapshots', path.join(dir, 'snapshots'),
        '--packs', packs, '--wasm', path.join(dir, 'none'), '--pangloss', fakePangloss(dir, 'ok'),
      ],
      { env: { ...process.env, PANGLOSS_VERSION: '' }, encoding: 'utf8' },
    );
  try {
    fs.mkdirSync(path.join(dir, 'packs'));
    fs.writeFileSync(path.join(dir, 'packs', 'zzz.pgpack'), '');
    const good = build(path.join(dir, 'packs'));
    assert.equal(good.status, 0, good.stderr);
    const words = JSON.parse(fs.readFileSync(path.join(dir, 'out/zzz/data/words.json'), 'utf8')).words;
    assert.ok(Object.keys(words).length);
    assert.match(fs.readFileSync(path.join(dir, 'out/zzz/index.html'), 'utf8'), /class="lw lw-/);
    const bad = build(path.join(dir, 'absent'));
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /no pack/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hover shows the short glosses, not the card', async () => {
  const { dom, doc, word } = await page();
  const over = new dom.window.Event('pointerover', { bubbles: true });
  word('tak').dispatchEvent(over);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 160));
  assert.match(doc.querySelector('.gw-tip').textContent, /walk & go/);
  assert.equal(doc.querySelector('.gw-card'), null);
  word('tak').dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }));
  assert.equal(doc.querySelector('.gw-tip'), null);
});

test('every form of a marked link gets the language of a marked span, and stays a link', () => {
  const guid = '00000000-0000-4000-8000-000000000001';
  for (const code of ['ceb', 'isl', 'tur']) {
    const source = [
      `[börn](/objects/${guid}){.v tool=lexiconEdit}`,
      `[börn](/objects/${guid}){.v bold=on italic=on .name}`,
      `[börn](https://example.org/x){.v italic=on}`,
      `[child](/objects/${guid}){.a}`,
      `[[börn]{.v}](/objects/${guid})`,
      `[börn]{.v italic=on} [börn]{.v bold=on}`,
    ].join('\n\n');
    const body = parseAndRenderGuide(source, { vernacular: code, analysis: 'en' }).records[0].discussionHtml;
    const span = /<span lang="[^"]*"( dir="[^"]*")?/.exec(body)[0];
    const doc = new JSDOM(body).window.document;
    const links = [...doc.querySelectorAll('a')];
    assert.deepEqual(links.slice(0, 4).map((a) => a.lang), [code, code, code, 'en']);
    assert.equal(links[0].dir, /dir="([^"]*)"/.exec(span)?.[1] ?? '');
    assert.equal(links[0].dataset.guid, guid);
    assert.equal(links[0].dataset.tool, 'lexiconEdit');
    assert.equal(links[1].dataset.bold, 'on');
    assert.equal(links[1].dataset.italic, 'on');
    assert.ok(links[1].classList.contains('name'));

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-links-'));
    const pack = path.join(dir, 'p');
    fs.writeFileSync(pack, '');
    const live = liveWords(guideHtml(body), {
      code,
      extracted: { ...extracted, summary: { vernacularWs: [code] } },
      pangloss: fakePangloss(dir, 'ok'),
      pack,
    });
    fs.rmSync(dir, { recursive: true, force: true });
    const page = new JSDOM(live.html).window.document;
    assert.equal(page.querySelector('a .lw'), null, 'no word card inside a link');
    assert.equal(page.querySelectorAll('a[lang]').length, 4);
    const marked = [...page.querySelectorAll('.guide-section, .guide-content span[data-italic] .lw, .guide-content span[data-bold] .lw')];
    assert.equal(marked.length, 2, 'a marked word with bold or italic is live like any other');
  }
});

test('the stylesheet shows the source’s bold and italic after the rules that would undo them', () => {
  const css = fs.readFileSync(new URL('../assets/style.css', import.meta.url), 'utf8');
  const at = (text) => {
    assert.ok(css.includes(text), text);
    return css.indexOf(text);
  };
  assert.ok(at('.guide-content [data-bold="on"] {') > at('.guide-body .fw-obj-link {'));
  assert.ok(at('.guide-content [data-italic="on"], .guide-content .lv[data-italic="on"]') > at('.lv:lang(tam) { font-style: normal'));
});

test('words the issues mark with the project’s writing system are live too', () => {
  const run = (text, ws) => ({ text, attrs: { ws } });
  const issue = { guid: 'i1', number: 1, status: 'open', title: 'One', children: [], parent: null, paragraphs: [{ style: '', runs: [run('see ', 'en'), run('tak', 'qx')] }] };
  const html = `<main><section class="tab-panel" data-tab-panel="issues">${renderIssuesPanel({ issues: [issue], analysisWs: 'en' })}</section></main>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-issue-words-'));
  const pack = path.join(dir, 'p');
  fs.writeFileSync(pack, '');
  const live = liveWords(html, {
    code: 'qq',
    extracted: { ...extracted, summary: { vernacularWs: ['qx'] } },
    pangloss: fakePangloss(dir, 'ok'),
    pack,
  });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(live.html, /<span class="lv" lang="qx" dir="auto"><span class="lw lw-(reads|stem)">tak<\/span><\/span>/);
  assert.match(live.html, /lw-legend/);
});

test('analyse requests translation: true and compacts readings, capping at 6', () => {
  const asked = [];
  const makeReadings = (count) =>
    Array.from({ length: count }, (_, i) => ({
      text: `reading ${i + 1}`,
      source: i === 0 ? 'entry' : i === 1 ? 'composed' : 'literal',
      ...(i === 1 ? { uncertain: ['tie'] } : {}),
    }));
  const ask = (requests) => {
    asked.push(requests);
    return requests.map((r) => {
      if (r.op === 'parse') {
        if (r.word === 'mitak') {
          return {
            status: 'ok',
            analyses: [{ morphs: [{ form: 'f1', msa: 's1' }] }],
            translation: {
              status: 'ok',
              readings: makeReadings(8),
              leftOut: [{ analysis: 2, why: 'literal' }, { analysis: 3, why: 'literal' }],
              truncated: true,
            },
          };
        }
        if (r.word === 'unavail') {
          return {
            status: 'ok',
            analyses: [{ morphs: [{ form: 'f1', msa: 's1' }] }],
            translation: { status: 'unavailable', reason: 'disabled', readings: [], truncated: false },
          };
        }
        if (r.word === 'partial') {
          return {
            status: 'CAPPED',
            analyses: [{ morphs: [{ form: 'f1', msa: 's1' }] }],
            translation: { status: 'partial', readings: [{ text: 'walks', source: 'composed' }], truncated: false },
          };
        }
        if (r.word === 'oldbin') {
          return { status: 'ok', analyses: [{ morphs: [{ form: 'f1', msa: 's1' }] }] };
        }
        return { status: 'ok', analyses: [] };
      }
      if (r.op === 'templates') return { templates: [] };
      return {
        entries: [{ id: 'e-tak', headword: { qq: 'tak' }, msas: [{ id: 's1', kind: 'stem' }], senses: [{ msaId: 's1', gloss: { en: 'walk' } }] }],
      };
    });
  };
  const { data } = analyse(['mitak', 'unavail', 'partial', 'oldbin', 'nok'], { ask, grammar, rows, objects: {}, vernacular: 'qq' });
  assert.ok(asked[0].every((r) => r.translation === true), 'every parse request asks for translation: true');
  assert.ok(asked[0].every((r) => !('name' in r)), 'name is not requested until pinned release supports it');
  assert.deepEqual(data.words.mitak.t, {
    s: 'ok',
    r: [
      { text: 'reading 1', source: 'entry' },
      { text: 'reading 2', source: 'composed', uncertain: ['tie'] },
      { text: 'reading 3', source: 'literal' },
      { text: 'reading 4', source: 'literal' },
      { text: 'reading 5', source: 'literal' },
      { text: 'reading 6', source: 'literal' },
    ],
    l: 2,
    tr: true,
  });
  assert.equal(data.words.unavail.t, undefined, 'unavailable translation is omitted');
  assert.equal(data.words.oldbin.t, undefined, 'missing translation field is omitted cleanly');
  assert.deepEqual(data.words.partial.t, { s: 'partial', r: [{ text: 'walks', source: 'composed' }] });
  assert.equal(data.words.nok.t, undefined);
});

test('hover tooltip and click card display translations with source, uncertainty, and omitted count', async () => {
  const withTrans = {
    ...DATA,
    words: {
      ...DATA.words,
      tak: {
        r: [[0]],
        t: {
          s: 'ok',
          r: [
            { text: 'I walk', source: 'entry' },
            { text: 'I go', source: 'composed', uncertain: ['tie'] },
            { text: 'walk-go', source: 'literal' },
            { text: 'Tak', source: 'name' },
            { text: 'walking', source: 'word-gloss' },
          ],
          l: 2,
          tr: true,
        },
      },
      ko: {
        r: [[0]],
        t: {
          s: 'partial',
          r: [{ text: 'walk-ish', source: 'literal' }],
        },
      },
    },
  };
  const { dom, doc, word } = await page(withTrans);
  dom.window.setTimeout = (fn) => (fn(), 0);
  word('tak').dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }));
  const tip = doc.querySelector('.gw-tip');
  assert.match(tip.textContent, /I walk/);
  assert.match(tip.textContent, /\(\+4\)/);
  assert.doesNotMatch(tip.textContent, /lit\.|uncertain/);
  word('tak').dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }));

  word('ko').dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }));
  const koTip = doc.querySelector('.gw-tip');
  assert.match(koTip.textContent, /walk-ish/);
  assert.match(koTip.textContent, /lit\./);
  word('ko').dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }));

  word('tak').click();
  const card = doc.querySelector('.gw-card');
  const text = card.textContent;
  assert.match(text, /Translation/);
  assert.match(text, /I walk \(dictionary\)/);
  assert.match(text, /I go \(composed; tied with another reading\)/);
  assert.match(text, /walk-go \(literal\)/);
  assert.match(text, /Tak \(name\)/);
  assert.match(text, /walking \(word gloss\)/);
  assert.match(text, /2 literal readings omitted/);
  assert.equal(card.querySelectorAll('.gw-trans-cautious').length, 2, 'composed+uncertain and literal readings are styled cautiously');
});
