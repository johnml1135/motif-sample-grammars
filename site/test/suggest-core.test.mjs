import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceWord, suggestionsToAppend } from '../assets/suggest-core.js';

const at = (text, word, from = 0) => {
  const start = text.indexOf(word, from);
  return { start, end: start + word.length, text: word };
};
const words = (...list) => list.map((word) => ({ word }));
const added = (shown, incoming, limit = 8) => suggestionsToAppend(shown, incoming, limit).map((s) => s.word);

test('replaceWord replaces only the checked span', () => {
  const text = 'ninakla wanasmoa sana';
  assert.equal(replaceWord(text, text, at(text, 'wanasmoa'), 'wanasoma'), 'ninakla wanasoma sana');
});

test('replaceWord refuses offsets from before an earlier replacement', () => {
  const checked = 'ninakla wanasmoa sana';
  const now = 'ninakila wanasmoa sana';
  assert.equal(replaceWord(now, checked, at(checked, 'wanasmoa'), 'wanasoma'), null);
  assert.equal(replaceWord(now, now, at(checked, 'wanasmoa'), 'wanasoma'), null);
});

test('replaceWord changes the chosen occurrence of a repeated word', () => {
  const text = 'bta na bta';
  assert.equal(replaceWord(text, text, at(text, 'bta', 1), 'bata'), 'bta na bata');
});

test('replaceWord refuses a stale text even when the span still reads the same', () => {
  const checked = 'bta bta';
  assert.equal(replaceWord('bta bta bta', checked, at(checked, 'bta'), 'bata'), null);
});

test('replaceWord takes a word with an apostrophe whole', () => {
  const text = 'Atatürk’n evi.';
  assert.equal(replaceWord(text, text, at(text, 'Atatürk’n'), 'Atatürk’ün'), 'Atatürk’ün evi.');
});

test('replaceWord counts Turkish capitals as the engine does, in UTF-16 units', () => {
  const text = 'Işk ve İzmr';
  assert.equal(replaceWord(text, text, at(text, 'İzmr'), 'İzmir'), 'Işk ve İzmir');
  assert.equal(replaceWord(text, text, { start: 7, end: 11, text: 'izmr' }, 'İzmir'), null);
});

test('suggestionsToAppend keeps what is shown and drops duplicates', () => {
  assert.deepEqual(added(['a', 'b'], words('c', 'a', 'd', 'c')), ['c', 'd']);
  assert.deepEqual(added([], words('a', 'a')), ['a']);
});

test('suggestionsToAppend never takes the list past the limit', () => {
  const shown = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(added(shown, words('a', 'g', 'h', 'i', 'j')), ['g', 'h']);
  assert.deepEqual(added([...shown, 'g', 'h'], words('i')), []);
  assert.equal(added([], words(...'abcdefghij')).length, 8);
});
