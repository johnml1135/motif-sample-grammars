import test from 'node:test';
import assert from 'node:assert/strict';
import { commonEnds, shiftWords, wordIndexAt } from '../assets/scratch-text.js';

const words = [{ start: 0, end: 3, text: 'abc' }, { start: 4, end: 7, text: 'def' }, { start: 8, end: 11, text: 'abc' }];
const results = ['one', 'two', 'three'];
const shifted = (after) => shiftWords(words, results, 'abc def abc', after);

test('commonEnds counts shared leading and trailing units without overlap', () => {
  assert.deepEqual(commonEnds('aaa', 'aa'), { head: 2, tail: 0 });
  assert.deepEqual(commonEnds('abc def', 'abc X def'), { head: 4, tail: 3 });
  assert.deepEqual(commonEnds('', 'x'), { head: 0, tail: 0 });
});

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

test('a checked word whose letters are not at its offsets is dropped by the next edit', () => {
  const words = [{ start: 0, end: 3, text: 'ONE' }, { start: 4, end: 7, text: 'two' }];
  const kept = shiftWords(words, ['a', 'b'], 'one two', 'one two x');
  assert.deepEqual(kept.words.map((w) => w.text), ['two']);
  assert.deepEqual(kept.results, ['b']);
});
