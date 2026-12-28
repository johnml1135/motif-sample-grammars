import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpellChecker } from '../assets/spell-check.js';

function setup({ chunk = 2, pause = async () => {}, status = () => 'accepted' } = {}) {
  const asked = [];
  const checker = createSpellChecker({
    segment: (text) => [...text.matchAll(/\S+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] })),
    check: (words) => {
      asked.push(...words);
      return words.map((word) => ({ word, status: status(word) }));
    },
    pause,
    chunk,
  });
  const reports = [];
  return { asked, reports, run: (text) => checker.run(text, (r) => reports.push(r)) };
}

test('each different word is checked once, and only new words later', async () => {
  const { asked, reports, run } = setup();
  await run('a b a c b');
  assert.deepEqual(asked, ['a', 'b', 'c']);
  assert.deepEqual(reports.map((r) => r.pending), [1, 0]);
  assert.equal(reports[0].results[3], null);
  asked.length = 0;
  await run('a b d c');
  assert.deepEqual(asked, ['d']);
  await run('c a');
  assert.deepEqual(asked, ['d']);
  assert.equal(reports.at(-1).results.length, 2);
});

test('a check of older text stops and reports nothing more', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { asked, reports, run } = setup({ pause: () => held });
  const first = run('a b c d');
  const second = run('e');
  release();
  await Promise.all([first, second]);
  assert.deepEqual(asked, ['a', 'b', 'e']);
  assert.equal(reports.length, 2);
  assert.equal(reports.at(-1).words[0].text, 'e');
});

test('an unfinished check is shown, and asked again', async () => {
  const { asked, reports, run } = setup({ status: () => 'incomplete' });
  await run('a');
  await run('a');
  assert.deepEqual(asked, ['a', 'a']);
  assert.equal(reports.at(-1).results[0].status, 'incomplete');
});
