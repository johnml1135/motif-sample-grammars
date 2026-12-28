import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFwmd } from '@fwmd/editor/core';
import { editorKeyAction, shiftWords, unwrapText, wordIndexAt, wrapText } from '../assets/scratch-text.js';

const TEXTS = [
  '',
  'a',
  '  two  spaces\ttab \n\n\nblank lines\n',
  '**a** _b_ [c]{.v lang=ceb} # not a heading',
  '::: note\n> quote\n- item\n:::',
  '```\nfenced\n```\n~~~~\n````',
  'é́ decomposed é',
  'שלום עולם\nمرحبا *x*',
  '<<<<<<< a\n=======\n>>>>>>> b',
  '    indented\n<!-- comment -->\n---',
];

test('the editor reads any text back exactly as typed, with no formatting of its own', () => {
  for (const text of TEXTS) {
    const markdown = wrapText(text);
    assert.equal(unwrapText(markdown), text);
    const parsed = parseFwmd(markdown);
    assert.ok(parsed.ok, JSON.stringify(text));
    assert.equal(parsed.doc.childCount, 1, JSON.stringify(text));
    assert.equal(parsed.doc.firstChild.type.name, 'code_block');
    assert.equal(parsed.doc.firstChild.textContent, text);
  }
});

test('Markdown that is no longer one plain code block is refused', () => {
  for (const markdown of ['z', '# x', '```\na\n```\n\nb', '```\na\n```\n\n```\nb\n```', '1. ```\n   a\n   ```']) {
    assert.equal(unwrapText(markdown), null, JSON.stringify(markdown));
  }
});

const words = [{ start: 0, end: 3, text: 'abc' }, { start: 4, end: 7, text: 'def' }, { start: 8, end: 11, text: 'abc' }];
const results = ['one', 'two', 'three'];
const shifted = (after) => shiftWords(words, results, 'abc def abc', after);

test('after an edit, untouched words keep their results at their new places', () => {
  assert.deepEqual(shifted('zz abc def abc').words.map((w) => w.start), [3, 7, 11]);
  assert.deepEqual(shifted('abc deXf abc').results, ['one', 'three']);
  assert.deepEqual(shifted('abc def abc').words, words);
});

test('a word typed against is dropped, not left with its old result', () => {
  assert.deepEqual(shifted('abc def abcd').results, ['one', 'two']);
  assert.deepEqual(shifted('xabc def abc').results, ['two', 'three']);
  assert.deepEqual(shifted('abcdef abc').results, ['three']);
  assert.deepEqual(shifted('').words, []);
});

test('the word at an offset includes its end', () => {
  assert.equal(wordIndexAt(words, 0), 0);
  assert.equal(wordIndexAt(words, 3), 0);
  assert.equal(wordIndexAt(words, 5), 1);
  assert.equal(wordIndexAt(words, 12), -1);
  assert.equal(wordIndexAt(words, null), -1);
});

test('formatting keys stay out of the text, and undo, copy and typing stay as they are', () => {
  const action = (key, mods = {}) => editorKeyAction({ key, ...mods });
  assert.equal(action('z', { ctrlKey: true }), 'pass');
  assert.equal(action('я', { ctrlKey: true, code: 'KeyZ' }), 'pass');
  assert.equal(action('v', { metaKey: true }), 'pass');
  assert.equal(action('a'), 'pass');
  assert.equal(action('a', { ctrlKey: true }), 'native');
  assert.equal(action('b', { ctrlKey: true }), 'block');
  assert.equal(action('1', { ctrlKey: true, altKey: true }), 'native');
  assert.equal(action('@', { ctrlKey: true, altKey: true, altGraph: true }), 'pass');
  assert.equal(action('Enter'), 'pass');
  assert.equal(action('Enter', { shiftKey: true }), 'newline');
  assert.equal(action('Enter', { ctrlKey: true }), 'newline');
  assert.equal(action('Enter', { altKey: true }), 'lookup');
  assert.equal(action('.', { ctrlKey: true }), 'lookup');
});

test('a checked word whose letters are not at its offsets is dropped by the next edit', () => {
  const words = [{ start: 0, end: 3, text: 'ONE' }, { start: 4, end: 7, text: 'two' }];
  const kept = shiftWords(words, ['a', 'b'], 'one two', 'one two x');
  assert.deepEqual(kept.words.map((w) => w.text), ['two']);
  assert.deepEqual(kept.results, ['b']);
});
