import test from 'node:test';
import assert from 'node:assert/strict';
import { makePage } from './dom.mjs';
import { createWordCards } from '../assets/word-cards.js';

const window = makePage('<div id="text"><span id="word" tabindex="0">tom</span></div><div id="host"></div>');
const { document } = window;
const posted = [];
const cards = createWordCards({ post: (m) => posted.push(m), esc: (s) => String(s ?? ''), linkable: async () => new Set() });
const card = () => document.querySelector('.wc-card');
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const escape = () => document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const word = document.getElementById('word');
const host = document.getElementById('host');
cards.attachWord(word, 'tom');

test('Close on an accepted word’s card closes it, and it stays closed', () => {
  click(word);
  assert.ok(card());
  click(card().querySelector('.wc-close'));
  assert.equal(card(), null);
});

test('a second click on the word, or Escape, closes its card', () => {
  click(word);
  click(word);
  assert.equal(card(), null);
  click(word);
  escape();
  assert.equal(card(), null);
});

const anchor = { getClientRects: () => word.getClientRects(), getBoundingClientRect: () => word.getBoundingClientRect() };

test('a card for a word inside the editor takes the keyboard and gives it back', () => {
  let returned = 0;
  const open = () => cards.openWord({ key: 0, word: 'tom', anchor, host, focus: true, returnFocus: () => returned++ });
  open();
  assert.equal(card().parentElement, host);
  assert.equal(document.activeElement, card());
  click(card().querySelector('.wc-close'));
  assert.equal(card(), null);
  assert.equal(returned, 1);
  open();
  escape();
  assert.equal(card(), null);
  assert.equal(returned, 2);
});

test('glosses that arrive repaint the open card', () => {
  cards.openWord({ key: 0, word: 'tom', anchor, host });
  assert.equal(posted.at(-1).word, 'tom');
  cards.handleMessage({ type: 'gloss-result', word: 'tom', status: 'ok', readings: [] });
  assert.match(card().textContent, /cannot parse it/);
  cards.reset();
  assert.equal(card(), null);
});

test('a card stays clear of a docked drawer, also one that opens under it', () => {
  window.matchMedia = () => ({ matches: true });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1920 });
  const near = { getClientRects: () => [new DOMRect(1400, 100, 40, 16)], getBoundingClientRect: () => new DOMRect(1400, 100, 40, 16) };
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
  cards.openWord({ key: 0, word: 'tom', anchor: near, host });
  assert.equal(card().style.left, '1400px');
  const drawer = document.body.appendChild(document.createElement('aside'));
  drawer.className = 'drawer open';
  Object.defineProperty(drawer, 'offsetLeft', { value: 1460 });
  document.dispatchEvent(new window.CustomEvent('drawer-change'));
  assert.equal(card().style.left, '1052px');
  drawer.remove();
  delete window.matchMedia;
  cards.reset();
});

test('picking a suggestion tile reports the word', () => {
  const picked = [];
  const tile = cards.suggestionTile({ word: 'tam', edits: 1 }, 'tom', { onPick: (w) => picked.push(w) });
  host.append(tile);
  click(tile.querySelector('.wc-pick'));
  assert.deepEqual(picked, ['tam']);
});
