// The Guide's "Decision records" section: closed at first, and opened by every way into it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDecisionRecords, joinGuideSections, tocEntry } from '../lib/decision-records.mjs';
import { parseAndRenderGuide } from '../lib/fwmd-guide.mjs';
import { JSDOM } from 'jsdom';
import { makePage } from './dom.mjs';

const node = (slug, title, children = []) => ({ slug, title, children });
const tree = [
  node('one', 'Sounds', [node('nested', 'Decision records')]),
  node('rec', ' Decision Records ', [node('why', 'Why', [node('how', 'How')]), node('old', 'Old')]),
];
const records = [];
(function walk(nodes, depth) {
  for (const n of nodes) {
    records.push({ ...n, depth });
    walk(n.children, depth + 1);
  }
})(tree, 0);
const link = (slug, text) => `<a href="#sec-${slug}" class="in-text">${text}</a>`;
const article = (r) =>
  `<article class="guide-section" id="sec-${r.slug}" data-record="g-${r.slug}" data-search="${r.title.toLowerCase()} ${r.slug}text"><h2>${r.title}</h2>` +
  (r.slug === 'one' ? link('why', 'Why') + '<a href="#obj-g-how" class="fw-obj-link" data-guid="g-how">How</a>' : '') +
  `</article>`;
const toc = (nodes, top) =>
  `<ul class="toc-list">${nodes
    .map((n) => `<li class="toc-item" data-target="sec-${n.slug}">${tocEntry(n, top, `<a class="toc-link" href="#sec-${n.slug}">${n.title}</a>`, n.children.length ? toc(n.children, false) : '')}</li>`)
    .join('')}</ul>`;

const window = makePage(
  `<main id="explorer-root">
    <button class="tab-btn active" data-tab="try"></button><button class="tab-btn" data-tab="guide"></button>
    <section class="tab-panel active" data-tab-panel="try"></section>
    <section class="tab-panel" data-tab-panel="guide">
      <div class="guide-layout">
        <aside class="guide-sidebar" aria-label="Contents"><input class="guide-search">${toc(tree, true)}</aside>
        <div class="guide-content">${joinGuideSections(records, records.map(article))}</div>
      </div>
    </section>
  </main>
  <div id="drawer-backdrop"></div>
  <aside id="obj-drawer"><button id="drawer-close">Close</button><div id="drawer-body"></div></aside>`,
  // A shared address of a section inside the records.
  { url: 'https://example.test/grammar/x/#sec-how' },
);
const { document, history, location } = window;
window.scrollTo = () => {};
const text = document.querySelector('.guide-records');
const listed = document.querySelector('.toc-records');
const closedAtFirst = [text.open, listed.open];
await import('../assets/app.js?records');
globalThis.ResizeObserver = class {
  observe() {}
};
await import('../assets/layout.js?records');

const $ = (id) => document.getElementById(id);
// jsdom navigates and tells of it in chained zero-length timers. Timers of one length run in the order
// they were set, so a few rounds of our own outlast the chain however busy the machine is.
const settle = async () => {
  for (let round = 0; round < 10; round++) await new Promise((done) => setTimeout(done, 0));
};
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const search = (value) => {
  const box = document.querySelector('.guide-search');
  box.value = value;
  box.dispatchEvent(new window.Event('input'));
};
const shut = () => {
  search('');
  text.open = listed.open = false;
};
const both = () => [text.open, listed.open];

test('the section and all under it are in one closed part, counted', () => {
  assert.deepEqual(closedAtFirst, [false, false]);
  assert.equal(document.querySelectorAll('details').length, 2); // a title that is not top-level changes nothing
  for (const group of [text, listed]) assert.equal(group.querySelector('summary').textContent, 'Decision records (3)');
  assert.deepEqual([...text.querySelectorAll('.guide-section')].map((s) => s.id), ['sec-rec', 'sec-why', 'sec-how', 'sec-old']);
  assert.deepEqual([...listed.querySelectorAll('.toc-link')].map((a) => a.hash), ['#sec-rec', '#sec-why', '#sec-how', '#sec-old']);
});

test('a section number may stand before the title, and nothing else may', () => {
  for (const number of ['10\\.', '10.', '10', '10.2', '10)', '10\\)']) {
    const guide = parseAndRenderGuide(`---\nfwmd: 1\nposition: 1\n---\n::: {field=title}\n${number} Decision records\n:::\n`);
    assert.ok(isDecisionRecords(guide.records[0].title), number);
  }
  for (const title of ['Decision records of 2025', '10. Decision records of 2025', 'Old decision records', '10.Decision records']) {
    assert.ok(!isDecisionRecords(title), title);
  }
});

test('the built page has the section closed, in the text and in the contents list', () => {
  const site = fileURLToPath(new URL('..', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-records-'));
  try {
    const grammars = path.join(dir, 'grammars');
    fs.cpSync(path.join(site, 'test/fixtures/issues-grammar'), grammars, { recursive: true });
    const part = (guid, parent, position, title) =>
      `---\nfwmd: 1\nrecord: "/lists/GDR/GDR-${position}"\nguid: ${guid}\nparent: "${parent}"\nposition: ${position}\n---\n\n::: {field=title}\n${title}\n:::\n\n`;
    fs.mkdirSync(path.join(grammars, 'zzz/guide'));
    fs.writeFileSync(path.join(grammars, 'zzz/guide/guide-zzz.fwmd'), part('a1', '', 1, 'Sounds') + part('b2', '', 2, 'Decision records') + part('c3', 'b2', 3, 'Why'));
    execFileSync(process.execPath, [
      path.join(site, 'build.mjs'), '--out', path.join(dir, 'out'), '--grammars', grammars,
      '--packs', path.join(dir, 'none'), '--wasm', path.join(dir, 'none'),
      '--snapshots', path.join(site, 'test/fixtures/issues-snapshots'),
    ], { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' });
    const page = new JSDOM(fs.readFileSync(path.join(dir, 'out/zzz/index.html'), 'utf8')).window.document;
    const panel = page.querySelector('[data-tab-panel="guide"]');
    const ids = (selector, name) => [...panel.querySelectorAll(selector)].map((e) => e.getAttribute(name));
    assert.deepEqual(ids('details.guide-records:not([open]) > .guide-section', 'id'), ['sec-gdr-2', 'sec-gdr-3']);
    assert.deepEqual(ids('details.toc-records:not([open]) .toc-link', 'href'), ['#sec-gdr-2', '#sec-gdr-3']);
    assert.deepEqual(ids('.guide-section', 'id'), ['sec-gdr-1', 'sec-gdr-2', 'sec-gdr-3']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a Guide without the section is left as it was', () => {
  const plain = [{ title: 'Sounds', depth: 0 }, { title: 'Decision records', depth: 1 }];
  assert.equal(joinGuideSections(plain, ['a', 'b']), 'a\nb');
  assert.equal(tocEntry(tree[0].children[0], false, 'L', 'C'), 'LC');
});

test('a shared address opens it', () => {
  assert.deepEqual(both(), [true, true]);
});

test('a link, a contents entry and a Guide object link open it, again after it was closed', async () => {
  for (const way of ['.in-text', '.toc-link[href="#sec-why"]', '.fw-obj-link', '.in-text']) {
    shut();
    click(document.querySelector(way));
    await settle();
    assert.deepEqual(both(), [true, true], way);
  }
  shut();
  click(document.querySelector('.in-text')); // the address is already this section's
  await settle();
  assert.deepEqual(both(), [true, true]);
});

test('Back and forward into it open it', async () => {
  shut();
  history.replaceState(null, '', '#sec-one');
  location.hash = 'sec-old';
  await settle();
  location.hash = 'sec-one';
  await settle();
  shut();
  history.back();
  await settle();
  assert.equal(location.hash, '#sec-old');
  assert.deepEqual(both(), [true, true]);
});

test('Back to a link that stands inside opens it again', async () => {
  const from = document.createElement('a');
  from.href = '#obj-g-one';
  from.className = 'fw-obj-link';
  from.dataset.guid = 'g-one';
  $('sec-how').append(from);
  history.replaceState(null, '', '#sec-how');
  text.open = true;
  click(from);
  await settle();
  shut();
  history.back();
  await settle();
  assert.equal(text.open, true);
});

test('a search opens it only for a match inside, and hides it otherwise', () => {
  shut();
  search('sounds');
  assert.deepEqual(both(), [false, false]);
  assert.ok(text.classList.contains('hidden'));
  search('howtext');
  assert.deepEqual(both(), [true, true]);
  assert.ok(!text.classList.contains('hidden'));
  search('');
  assert.ok(!text.classList.contains('hidden'));
});

test('printing shows it and then closes it again', () => {
  shut();
  window.dispatchEvent(new window.Event('beforeprint'));
  assert.equal(text.open, true);
  window.dispatchEvent(new window.Event('afterprint'));
  assert.equal(text.open, false);
});
