// Live words: what counts as a word, what may be said of it, and the cards. All data is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import {
  analyse,
  formIndex,
  isLetterList,
  judge,
  layoutInterlinear,
  linkLanguages,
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
const forms = formIndex(rows, { a1: ['e-tak', 'dak'] });
const ok = (n) => ({ status: 'ok', analyses: Array.from({ length: n }, () => ({ morphs: [] })) });

test('a mark is split into words, and joined again it is unchanged', () => {
  for (const text of ['lo ba, ki (tak) → mi/ru.', '*nok', "ng' tak’", '  a  e ']) {
    assert.equal(splitMark(text).map((p) => p.text).join(''), text);
  }
  assert.deepEqual(words('lo ba, (tak) → mi/ru.'), ['lo', 'ba', 'tak', 'mi', 'ru']);
  assert.deepEqual(words('*nok'), ['nok']);
  assert.deepEqual(words("ng'"), ["ng'"]);
  assert.ok(isLetterList(['a', 'e', 'ng']));
  assert.ok(!isLetterList(['lo', 'ba']));
  assert.ok(!isLetterList(['a']));
});

test('each kind of mark gets only what PanGloss or the lexicon said', () => {
  const none = { status: 'ok', analyses: [] };
  assert.deepEqual(judge('taku', ok(1), forms), { state: 'reads', incomplete: false });
  assert.deepEqual(judge('-ru', undefined, forms), { state: 'affix', entries: ['e-ru'] });
  assert.deepEqual(judge('mi-', undefined, forms), { state: 'affix', entries: ['e-mi'] });
  assert.equal(judge('-zz', undefined, forms), null, 'an affix the lexicon does not have is only text');
  assert.deepEqual(judge('vel', none, forms), { state: 'affix', entries: ['e-vel'] });
  assert.deepEqual(judge('Dak', none, forms), { state: 'affix', entries: ['e-tak'] });
  assert.deepEqual(judge('nok', none, forms), { state: 'none' });
  assert.deepEqual(judge('qok', { status: 'SKIPPED', analyses: [] }, forms), { state: 'none' });
  assert.equal(judge('mi+tak', { status: 'SKIPPED', analyses: [] }, forms), null);
  assert.equal(judge('a', none, forms), null, 'a letter');
  assert.equal(judge('nok', { ...none, unavailable: ['x'] }, forms), null);
  assert.equal(judge('nok', undefined, forms), null);
  assert.deepEqual(judge('nok', { status: 'TIMEOUT', analyses: [] }, forms), { state: 'stopped' });
  assert.deepEqual(judge('tak', { status: 'CAPPED', analyses: [{ morphs: [] }] }, forms), { state: 'reads', incomplete: true });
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
  assert.match(body, /class="fw-obj-link v"/, 'the attribute on a link gives no language');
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
  const { states, data } = analyse(['mitak', '-ru', 'nok', 'mi+x'], { ask, forms, rows, objects: {}, vernacular: 'qq' });
  assert.deepEqual([...states], [['mitak', 'reads'], ['-ru', 'affix'], ['nok', 'none']]);
  assert.deepEqual(asked[0].map((r) => r.word), ['mitak', 'nok', 'mi+x']);
  const morphs = data.words.mitak.r[0].map((i) => data.morphs[i]);
  assert.deepEqual(morphs.map((m) => m.gloss), ['PL', 'walk']);
  assert.equal(morphs[1].entryId, 'e-tak');
  assert.equal(morphs[1].isRoot, true);
  assert.equal(data.entries[data.words['-ru'].e[0]].id, 'e-ru');
});

/** A stand-in for the PanGloss program: it answers `serve` from a table, or fails. */
function fakePangloss(dir, mode) {
  const file = path.join(dir, `pangloss-${mode}`);
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require('node:fs');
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

test('the page is built with plain words when PanGloss is missing or a batch fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-words-'));
  const pack = path.join(dir, 'qq.pgpack');
  fs.writeFileSync(pack, '');
  const html = guideHtml('<p><span lang="qq">tak nok</span> <span lang="qq">&lt;b&gt; &amp; "x"</span></p>');
  const warnings = [];
  const build = (pangloss, packFile = pack) =>
    liveWords(html, { code: 'qq', extracted, pangloss, pack: packFile, warn: (m) => warnings.push(m) });
  try {
    for (const result of [build(''), build(path.join(dir, 'absent')), build(fakePangloss(dir, 'ok'), path.join(dir, 'no.pgpack'))]) {
      assert.equal(result.data, null);
      assert.doesNotMatch(result.html, /class="lw|lw-legend/);
      assert.match(result.html, /<span class="lv" lang="qq">tak nok<\/span>/);
    }
    assert.equal(warnings.length, 0);
    for (const mode of ['fail', 'short']) {
      const result = build(fakePangloss(dir, mode));
      assert.equal(result.data, null);
      assert.match(result.html, />tak nok</);
    }
    assert.equal(warnings.length, 2);

    const live = build(fakePangloss(dir, 'ok'));
    assert.match(live.html, /<span class="lw lw-affix">tak<\/span>|<span class="lw lw-reads">tak<\/span>/);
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

async function page() {
  const lw = (w, s = 'reads') => `<span class="lw lw-${s}">${w}</span>`;
  const dom = new JSDOM(
    `<section data-tab-panel="guide"><article class="guide-section" id="one"><p><span lang="qq">${lw('tak')} ${lw('nok', 'none')} ${lw('-ru', 'affix')}</span></p></article>` +
      `<article class="guide-section" id="two"><p>${lw('ko', 'stopped')} ${lw('unknown')}</p></article></section><button id="after">after</button>`,
    { pretendToBeVisual: true },
  );
  const tried = [];
  const doc = dom.window.document;
  const api = createGuideWords({ tryWord: (w) => tried.push(w), fetchData: async () => DATA, doc });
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
    const out = linkLanguages(body, { vernacular: code, analysis: 'en' });
    const doc = new JSDOM(out).window.document;
    const links = [...doc.querySelectorAll('a')];
    assert.deepEqual(links.slice(0, 4).map((a) => a.lang), [code, code, code, 'en']);
    assert.equal(links[0].dir, /dir="([^"]*)"/.exec(span)?.[1] ?? '');
    assert.equal(links[0].dataset.guid, guid);
    assert.equal(links[0].dataset.tool, 'lexiconEdit');
    assert.equal(links[1].dataset.bold, 'on');
    assert.equal(links[1].dataset.italic, 'on');
    assert.ok(links[1].classList.contains('name'));
    assert.equal(linkLanguages(out, { vernacular: code, analysis: 'en' }), out, 'a link with lang is left alone');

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
  assert.match(live.html, /<span class="lv" lang="qx" dir="auto"><span class="lw lw-(reads|affix)">tak<\/span><\/span>/);
  assert.match(live.html, /lw-legend/);
});
