// Turkish locale search folding, drawer retry focus preservation, and hashchange drawer closing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePage } from './dom.mjs';

const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

let runs = 0;

async function setupTurkishPage(fetchImpl) {
  const window = makePage(
    `<main id="explorer-root" data-lang="tur">
      <button class="tab-btn active" data-tab="guide"></button>
      <button class="tab-btn" data-tab="rules"></button>
      <button class="tab-btn" data-tab="lexicon"></button>
      <button class="tab-btn" data-tab="sources"></button>
      <section class="tab-panel active" data-tab-panel="guide">
        <div class="guide-layout">
          <aside class="guide-sidebar" aria-label="Contents">
            <input class="guide-search">
            <ul class="toc-list">
              <li class="toc-item" data-target="sec-imp"><a class="toc-link" href="#sec-imp">Imperative</a></li>
              <li class="toc-item" data-target="sec-ibr"><a class="toc-link" href="#sec-ibr">İbrahim</a></li>
            </ul>
          </aside>
          <article class="guide-section" id="sec-imp" data-record="s1" data-search="1.1 Imperative mood"><h2>Imperative mood</h2></article>
          <article class="guide-section" id="sec-ibr" data-record="s2" data-search="1.2 İbrahim example"><h2>İbrahim example</h2></article>
        </div>
      </section>
      <section class="tab-panel" data-tab-panel="rules">
        <a href="#obj-t1" class="fw-obj-link" id="rule-link" data-guid="t1">Imperative template</a>
        <div id="rules-container"></div>
      </section>
      <section class="tab-panel" data-tab-panel="lexicon">
        <div id="lexicon-container"></div>
      </section>
      <section class="tab-panel" data-tab-panel="sources"></section>
    </main>
    <div id="drawer-backdrop"></div>
    <aside id="obj-drawer" aria-hidden="true">
      <div id="drawer-kind"></div>
      <h3 id="drawer-title"></h3>
      <div id="drawer-subtitle"></div>
      <button id="drawer-close">Close</button>
      <div id="drawer-body"></div>
    </aside>`,
    { url: 'https://example.test/tur/' },
  );
  globalThis.CSS = { escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&') };
  globalThis.fetch = fetchImpl;
  await import(`../assets/app.js?tur=${++runs}`);
  return window;
}

test('tur: Guide, Rules, and Lexicon search match both English Imperative and Turkish İbrahim', async () => {
  const rulesData = {
    templates: [{ guid: 't1', name: 'Imperative template', pos: 'v', prefixSlots: [], suffixSlots: [], final: true }],
    inflClasses: [],
    adHocRules: [{ guid: 'a1', first: { label: 'İbrahim', gloss: 'proper noun' }, rest: [], adjacency: 'anywhere', disabled: false }],
    compounds: [],
    stemNames: [],
  };
  const lexData = {
    rows: [
      ['g-imp', 'gel', 'Imperative verb', 'v', 'stem'],
      ['g-ibr', 'İbrahim', 'Abraham', 'nprop', 'stem'],
    ],
  };
  const window = await setupTurkishPage(async (url) => {
    if (url === 'data/rules.json') return { ok: true, json: async () => rulesData };
    if (url === 'data/lexicon.json') return { ok: true, json: async () => lexData };
    return { ok: true, json: async () => ({ t1: { guid: 't1', name: 'Imperative template', fields: [] } }) };
  });
  const { document } = window;
  const input = (el, val) => {
    el.value = val;
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  // Guide search
  const guideSearch = document.querySelector('.guide-search');
  input(guideSearch, 'Imperative');
  assert.equal(document.getElementById('sec-imp').classList.contains('hidden'), false);
  assert.equal(document.getElementById('sec-ibr').classList.contains('hidden'), true);

  input(guideSearch, 'ibrahim');
  assert.equal(document.getElementById('sec-imp').classList.contains('hidden'), true);
  assert.equal(document.getElementById('sec-ibr').classList.contains('hidden'), false);

  // Rules filter (English template name + vernacular ad hoc label)
  document.querySelector('[data-tab="rules"]').click();
  await tick();
  const rulesFilter = document.getElementById('rules-filter');
  input(rulesFilter, 'Imperative');
  assert.match(document.getElementById('rules-list').textContent, /Imperative template/);

  document.querySelector('.subtab-btn[data-view="adHocRules"]').click();
  input(rulesFilter, 'ibrahim');
  assert.match(document.getElementById('rules-list').textContent, /İbrahim/);

  // Lexicon search (English gloss + vernacular dotted-İ form)
  document.querySelector('[data-tab="lexicon"]').click();
  await tick();
  const lexSearch = document.getElementById('lex-search');
  input(lexSearch, 'Imperative');
  await tick(120);
  assert.ok(document.querySelector('#lex-tbody tr[data-guid="g-imp"]'));
  assert.equal(document.querySelector('#lex-tbody tr[data-guid="g-ibr"]'), null);

  input(lexSearch, 'ibrahim');
  await tick(120);
  assert.ok(document.querySelector('#lex-tbody tr[data-guid="g-ibr"]'));
  assert.equal(document.querySelector('#lex-tbody tr[data-guid="g-imp"]'), null);
});

test('drawer retry preserves opener focus, and tab hashchange closes the drawer', async () => {
  let failObjects = true;
  const window = await setupTurkishPage(async (url) => {
    if (url === 'data/objects.json') {
      if (failObjects) return { ok: false, status: 404 };
      return { ok: true, json: async () => ({ t1: { guid: 't1', name: 'Imperative template', fields: [] } }) };
    }
    return { ok: true, json: async () => ({ rows: [], templates: [], inflClasses: [], adHocRules: [], compounds: [], stemNames: [] }) };
  });
  const { document } = window;
  const drawer = document.getElementById('obj-drawer');
  const link = document.getElementById('rule-link');

  document.querySelector('[data-tab="rules"]').click();
  await tick();
  link.focus();
  link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(drawer.classList.contains('open'), true);
  assert.ok(document.getElementById('drawer-retry-btn'));

  // Retry succeeds and closing the drawer returns focus to the original opener link.
  failObjects = false;
  document.getElementById('drawer-retry-btn').click();
  await tick();
  assert.equal(drawer.classList.contains('open'), true);
  assert.equal(document.getElementById('drawer-title').textContent, 'Imperative template');
  document.getElementById('drawer-close').click();
  assert.equal(drawer.classList.contains('open'), false);
  assert.equal(document.activeElement, link);

  // Navigating to a tab hash closes an open drawer.
  window.location.hash = '#obj-t1';
  await tick();
  assert.equal(drawer.classList.contains('open'), true);
  window.location.hash = '#sources';
  await tick();
  assert.equal(drawer.classList.contains('open'), false);
  assert.equal(document.querySelector('[data-tab-panel="sources"]').classList.contains('active'), true);
});
