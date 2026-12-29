// The Scratchpad's page script, run as served: with the bundled editor and a stand-in for the parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleEditor } from '../lib/editor-bundle.mjs';
import { makePage } from './dom.mjs';

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets');
const served = fs.mkdtempSync(path.join(os.tmpdir(), 'site-assets-'));
for (const name of fs.readdirSync(assets)) {
  if (name.endsWith('.js')) fs.copyFileSync(path.join(assets, name), path.join(served, name));
}
fs.writeFileSync(path.join(served, 'package.json'), '{"type":"module"}');
await bundleEditor(served);
test.after(() => fs.rmSync(served, { recursive: true, force: true }));

const window = makePage('', { url: 'https://example.test/grammar/x/' });
const { document } = window;

class StubWorker {
  posted = [];
  addEventListener(type, listener) {
    if (type === 'message') this.listener = listener;
  }
  postMessage(message) {
    this.posted.push(message);
  }
  reply(data) {
    return this.listener({ data });
  }
  last(type) {
    return this.posted.filter((m) => m.type === type).at(-1);
  }
}
let worker;
globalThis.Worker = class extends StubWorker {
  constructor() {
    super();
    worker = this;
  }
};

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition, what) {
  for (let i = 0; i < 300; i++) {
    if (condition()) return;
    await tick(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

const $ = (selector) => document.querySelector(selector);
const textbox = () => $('#sp-textarea');
const editorText = () => {
  const el = $('#sp-editor .cm-content');
  if (!el) return undefined;
  return [...el.querySelectorAll('.cm-line')].map((l) => (l.querySelector('.cm-placeholder') ? '' : l.textContent)).join('\n');
};
const underlined = () => [...document.querySelectorAll('.sp-deco-underline')].map((el) => el.textContent);
const press = (key, more) => $('.cm-content').dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));

/** Answer the latest check: words that start with x are not recognised. */
function answerCheck() {
  const { reqId, text } = worker.last('scratchpad-check');
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
  return worker.reply({
    type: 'scratchpad-check-result',
    reqId,
    words,
    results: words.map((w) => ({ status: w.text.startsWith('x') ? 'misspelled' : 'accepted' })),
    checked: words.length,
    pending: 0,
  });
}

let runs = 0;
/** A fresh page on the Scratchpad tab, its editor held back until `release()`. */
async function openScratchpad(text) {
  document.head.innerHTML = '<link rel="stylesheet" href="style.css">';
  document.body.innerHTML = `<div id="explorer-root" data-lang="x" data-has-pack="true" data-has-wasm="true" data-pack-bytes="1000">
    <button class="tab-btn" data-tab="scratchpad"></button>
    <div class="tab-panel" data-tab-panel="scratchpad">
      <button id="sp-undo-btn" hidden></button><button id="sp-next-btn" hidden></button>
      <label for="sp-textarea">Scratchpad text</label><textarea id="sp-textarea">${text}</textarea>
      <div id="sp-editor" hidden></div><div id="sp-card-host"></div>
      <p id="sp-announce" role="status"></p><div id="sp-statusbar"></div>
      <div id="sp-spell-view"><div id="sp-preview"></div><div id="sp-popover" style="display:none"></div></div>
    </div></div>
    <div id="drawer-backdrop"></div>
    <aside id="obj-drawer" class="drawer"><button id="drawer-close"></button><div id="drawer-kind"></div><div id="drawer-title"></div><div id="drawer-subtitle"></div><div id="drawer-body"></div></aside>`;
  const runId = ++runs;
  const runDir = path.join(served, `r${runId}`);
  fs.mkdirSync(runDir);
  for (const name of fs.readdirSync(served)) {
    if (!name.endsWith('.js') || name === 'editor.js') continue;
    fs.copyFileSync(path.join(served, name), path.join(runDir, name));
  }
  let release;
  (globalThis.__editorGates ||= {})[runId] = new Promise((r) => (release = r));
  fs.writeFileSync(path.join(runDir, 'editor.js'), `await globalThis.__editorGates[${runId}];\nexport * from "../editor.js";\n`);
  await import(pathToFileURL(path.join(runDir, 'app.js')).href);
  $('.tab-btn').click();
  await worker.reply({ type: 'ready' });
  return {
    release: () => release(),
    async mounted() {
      await until(() => textbox().hidden, 'the editor');
    },
  };
}

// First: each page script run leaves its listeners on the shared document.
test('where the drawer covers a phone screen, the phone’s Back closes it', async () => {
  const watchers = [];
  window.CloseWatcher = class {
    constructor() {
      watchers.push(this);
    }
    destroy() {
      this.destroyed = true;
    }
  };
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ g: { guid: 'g', name: 'Slot', fields: [] } }) });
  let phone = false;
  window.matchMedia = (query) => ({ matches: phone && query.includes('max-width: 600px') });
  try {
    await openScratchpad('');
    const link = document.body.appendChild(document.createElement('button'));
    link.className = 'fw-obj-link';
    link.dataset.guid = 'g';
    const open = async () => {
      link.click();
      await until(() => $('#obj-drawer').classList.contains('open'), 'the drawer');
    };
    await open();
    assert.equal(watchers.length, 0, 'a wider screen has no use for it');
    $('#drawer-close').click();
    phone = true;
    await open();
    assert.equal(watchers.length, 1);
    watchers[0].onclose();
    assert.ok(!$('#obj-drawer').classList.contains('open'));
    await open();
    $('#drawer-close').click();
    assert.ok(watchers[1].destroyed, 'a drawer closed another way takes its watcher with it');
  } finally {
    delete window.CloseWatcher;
    delete window.matchMedia;
    globalThis.fetch = real;
  }
});

test('the editor takes over the text and the caret of someone already typing', async () => {
  const page = await openScratchpad('one two');
  textbox().value = 'one AB two';
  textbox().focus();
  textbox().setSelectionRange(6, 6);
  await page.release();
  await page.mounted();
  assert.equal(editorText(), 'one AB two');
  assert.equal(document.activeElement, $('.cm-content'));
  press('Enter', { shiftKey: true });
  assert.equal(editorText(), 'one AB\n two');
});

test('a selection moves to the editor with the text', async () => {
  const page = await openScratchpad('one two three');
  textbox().focus();
  textbox().setSelectionRange(4, 7, 'backward');
  await page.release();
  await page.mounted();
  press('Enter', { ctrlKey: true });
  assert.equal(editorText(), 'one \n three');
});

test('the text box stays while an input method is composing in it', async () => {
  const page = await openScratchpad('one');
  textbox().focus();
  textbox().dispatchEvent(new window.Event('compositionstart'));
  await page.release();
  await tick(50);
  assert.equal(textbox().hidden, false);
  textbox().value = 'one two';
  textbox().dispatchEvent(new window.Event('compositionend'));
  await page.mounted();
  assert.equal(editorText(), 'one two');
});

test('a suggestion replaces exactly the word it was made for', async () => {
  const page = await openScratchpad('one xtwo three');
  await page.release();
  await page.mounted();
  await answerCheck();
  assert.deepEqual(underlined(), ['xtwo']);
  await until(() => $('#sp-announce').textContent, 'the announcement');
  assert.equal($('#sp-announce').textContent, '1 word not recognised.');

  $('#sp-next-btn').click();
  const { reqId } = worker.last('suggest');
  await worker.reply({ type: 'suggest-result', reqId, maxEdits: 1, elapsedMs: 1, response: { results: [{ suggestions: [{ word: 'two' }] }] } });
  [...document.querySelectorAll('.sp-sugg-list button')].find((b) => b.textContent.includes('two')).click();
  assert.equal(editorText(), 'one two three');
});

test('an answer about text that has since changed is dropped', async () => {
  const page = await openScratchpad('one xtwo');
  await page.release();
  await page.mounted();
  const status = $('#sp-statusbar').textContent;
  textbox().focus();
  press('Enter', { shiftKey: true });
  const text = editorText();
  assert.notEqual(text, 'one xtwo');
  await answerCheck(); // for 'one xtwo': the check of the new text is not sent yet
  assert.deepEqual(underlined(), []);
  assert.equal($('#sp-statusbar').textContent, status);
});

const suggest = (reqId, ...words) =>
  worker.reply({ type: 'suggest-result', reqId, maxEdits: 1, elapsedMs: 1, response: { results: [{ suggestions: words.map((word) => ({ word })) }] } });
const escapeOn = (el) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

test('suggestions opened before the editor has loaded still get their glosses', async () => {
  const page = await openScratchpad('one xtwo');
  await answerCheck();
  $('#sp-preview [data-sp-idx]').click();
  await suggest(worker.last('suggest').reqId, 'two', 'tow');
  await page.release();
  await page.mounted();
  for (const word of ['two', 'tow']) {
    assert.equal(worker.last('gloss')?.word, word);
    await worker.reply({ type: 'gloss-result', word, status: 'ok', readings: [] });
  }
  assert.equal(document.querySelectorAll('.wc-tile').length, 2);
  assert.equal(document.querySelectorAll('.wc-tile .wc-wait').length, 0);
});

test('the suggestions are offered in words that fit a finger as well as a mouse', async () => {
  const page = await openScratchpad('one xtwo');
  await page.release();
  await page.mounted();
  await answerCheck();
  $('#sp-next-btn').click();
  await suggest(worker.last('suggest').reqId, 'two');
  assert.match($('.sp-sugg-note').textContent, /choose one to replace the word/);
  assert.doesNotMatch($('.sp-sugg-note').textContent, /click/i);
});

test('Escape in the suggestions closes them and leaves a drawer beside the page open', async () => {
  const page = await openScratchpad('one xtwo');
  await page.release();
  await page.mounted();
  await answerCheck();
  for (const from of ['#sp-popover', '.cm-content']) {
    $('#sp-next-btn').click();
    $('#obj-drawer').classList.add('open');
    escapeOn($(from));
    assert.equal($('#sp-popover').style.display, 'none', from);
    assert.ok($('#obj-drawer').classList.contains('open'), `the drawer stayed open (${from})`);
    escapeOn($(from));
    assert.ok(!$('#obj-drawer').classList.contains('open'), `the next Escape closed the drawer (${from})`);
  }
});

test('Escape closes a suggestion’s card and keeps the suggestions', async () => {
  const page = await openScratchpad('one xtwo');
  await page.release();
  await page.mounted();
  await answerCheck();
  $('#sp-next-btn').click();
  await suggest(worker.last('suggest').reqId, 'two');
  $('.wc-details').click();
  assert.ok($('.wc-card'));
  escapeOn($('.wc-details'));
  assert.equal($('.wc-card'), null);
  assert.equal($('#sp-popover').style.display, 'block');
});

test('replacing a scrolled text box restores scroll on .cm-scroller, not .cm-content', async () => {
  const observed = [];
  const origRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
    }
    observe(el) {
      observed.push({ el, observer: this });
    }
    disconnect() {
      this.disconnected = true;
    }
  };
  try {
    const page = await openScratchpad('one two three');
    Object.defineProperty(textbox(), 'scrollHeight', { value: 200, configurable: true });
    Object.defineProperty(textbox(), 'scrollTop', { value: 50, configurable: true });
    await page.release();
    await page.mounted();
    // scrollWhenDrawn runs after createTextEditor mounts, so its observer is the last one registered.
    const last = observed.at(-1);
    assert.ok(last);
    assert.equal(last.el, $('.cm-scroller'));
    Object.defineProperty(last.el, 'scrollHeight', { value: 400, configurable: true });
    Object.defineProperty(last.el, 'clientHeight', { value: 100, configurable: true });
    last.observer.cb();
    assert.equal(last.el.scrollTop, 100);
    assert.equal(last.observer.disconnected, true);
  } finally {
    globalThis.ResizeObserver = origRO;
  }
});

test('showing the Guide tab fetches the word analyses, and its words open cards', async () => {
  document.body.innerHTML = `<div id="explorer-root" data-lang="x">
    <button class="tab-btn" data-tab="guide"></button>
    <div class="tab-panel" data-tab-panel="guide"><article class="guide-section"><p><span class="lw lw-none">nok</span></p></article></div></div>`;
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => (asked.push(url), { ok: true, json: async () => ({ words: { nok: {} }, morphs: [], entries: [] }) });
  try {
    await import(`${pathToFileURL(path.join(served, 'app.js'))}?run=${++runs}`);
    $('.tab-btn').click();
    await until(() => $('.lw[role="button"]'), 'the word to be live');
    assert.ok(asked.includes('data/words.json'));
    // A choice of tab with no press before it, as some assistive technology makes it.
    $('.lw').click();
    assert.ok($('.gw-card'));
    $('.tab-btn').click();
    assert.equal($('.gw-card'), null, 'changing tab closes the card');
  } finally {
    globalThis.fetch = real;
  }
});
