// app.js on a page with a Guide: where its links go, and where the keyboard is while the drawer opens and closes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePage } from './dom.mjs';

const window = makePage(
  `<main id="explorer-root">
    <button class="tab-btn active" data-tab="try"></button><button class="tab-btn" data-tab="guide"></button>
    <section class="tab-panel active" data-tab-panel="try">
      <a href="#obj-s2" class="fw-obj-link" id="from-try" data-guid="s2">Two</a>
    </section>
    <section class="tab-panel" data-tab-panel="guide">
      <div class="guide-layout">
        <aside class="guide-sidebar" aria-label="Contents"><input class="guide-search"><ul class="toc-list"><li class="toc-item" data-target="sec-two"><a class="toc-link" href="#sec-two">Two</a></li></ul></aside>
        <article class="guide-section" id="sec-one" data-record="s1" data-search="one"><h2>One</h2>
          <a href="#obj-s2" class="fw-obj-link" id="section-link" data-guid="S2">Two</a>
          <a href="#obj-bare" class="fw-obj-link" id="bare-link" data-guid="bare">Bare</a>
        </article>
        <article class="guide-section" id="sec-two" data-record="s2" data-search="two"><h2>Two</h2></article>
      </div>
    </section>
  </main>
  <div id="drawer-backdrop"></div>
  <aside id="obj-drawer"><div id="drawer-kind"></div><h3 id="drawer-title"></h3><div id="drawer-subtitle"></div>
    <button id="drawer-close">Close</button><div id="drawer-body"></div></aside>`,
  { url: 'https://example.test/grammar/x/' },
);
const { document, history, location } = window;
window.scrollTo = () => {};
globalThis.fetch = async () => ({ ok: true, json: async () => ({ bare: { guid: 'bare', name: 'Bare' }, s2: { guid: 's2', name: 'Two' } }) });
await import('../assets/app.js?links');
globalThis.ResizeObserver = class {
  observe() {}
};
await import('../assets/layout.js?links');

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((done) => setTimeout(done, 20));
const open = () => $('obj-drawer').classList.contains('open');
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const key = (el, name, more) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const heading = () => document.querySelector('#sec-two h2');

test('a link to a Guide section goes to it, and Back returns', async () => {
  click(document.querySelector('[data-tab="try"]'));
  $('from-try').focus();
  click($('from-try'));
  await tick();
  assert.equal(open(), false);
  assert.equal(location.hash, '#sec-two');
  assert.ok(document.querySelector('[data-tab-panel="guide"]').classList.contains('active'));
  assert.equal(document.activeElement, heading());
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this.id);
  };
  history.back();
  await tick();
  assert.deepEqual(scrolled, []);
  assert.ok(document.querySelector('[data-tab-panel="try"]').classList.contains('active'));
  assert.equal(document.activeElement, $('from-try'));
});

test('Back to the hash of another section does not scroll to that section', async () => {
  click(document.querySelector('[data-tab="guide"]'));
  history.replaceState(null, '', '#sec-one');
  $('section-link').focus();
  click($('section-link'));
  await tick();
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this.id);
  };
  history.back();
  await tick();
  assert.equal(location.hash, '#sec-one');
  assert.deepEqual(scrolled, []);
  assert.equal(document.activeElement, $('section-link'));
});

test('a search that hides the section is cleared on the way to it', async () => {
  click(document.querySelector('[data-tab="guide"]'));
  const search = document.querySelector('.guide-search');
  search.value = 'one';
  search.dispatchEvent(new window.Event('input'));
  assert.ok($('sec-two').classList.contains('hidden'));
  click($('section-link'));
  await tick();
  assert.equal(search.value, '');
  assert.equal($('sec-two').classList.contains('hidden'), false);
});

test('the drawer takes the keyboard and gives it back by every way of closing', async () => {
  for (const close of [() => click($('drawer-close')), () => key(document.body, 'Escape'), () => click($('drawer-backdrop'))]) {
    $('bare-link').focus();
    click($('bare-link'));
    await tick();
    assert.equal(open(), true);
    assert.equal(document.activeElement, $('drawer-close'));
    close();
    assert.equal(open(), false);
    assert.equal(document.activeElement, $('bare-link'));
  }
});

test('a card with nothing but its GUID says so', async () => {
  click($('bare-link'));
  await tick();
  assert.match($('drawer-body').textContent, /^The project file has no more details\.GUID: bare$/);
  click($('drawer-close'));
});

test('Tab stays in a drawer that covers the page and leaves a docked one', async () => {
  click($('bare-link'));
  await tick();
  const tab = () => {
    const event = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    $('drawer-close').dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(tab(), true);
  window.matchMedia = () => ({ matches: true });
  assert.equal(tab(), false);
  delete window.matchMedia;
  click($('drawer-close'));
});

test('closing leaves focus alone when it has moved on to the page beside the drawer', async () => {
  $('bare-link').focus();
  click($('bare-link'));
  await tick();
  $('section-link').focus();
  key(document.body, 'Escape');
  assert.equal(document.activeElement, $('section-link'));
});

test('the Contents button folds the list even while the search has text', () => {
  const sidebar = document.querySelector('.guide-sidebar');
  const button = sidebar.querySelector('.toc-toggle');
  const search = sidebar.querySelector('.guide-search');
  search.value = 'two';
  search.dispatchEvent(new window.Event('input'));
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  click(button);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(sidebar.classList.contains('toc-open'), false);
  assert.ok($(button.getAttribute('aria-controls')));
});
