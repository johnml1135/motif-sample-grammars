import test from 'node:test';
import assert from 'node:assert/strict';
import { parserNote } from '../lib/parser-note.mjs';

const snapshot = (parserParameters) => ({ morphology: { parserParameters } });

test('a project that does not name HermitCrab tells the reader to choose it', () => {
  for (const s of [snapshot({ activeParser: 'xAmple' }), snapshot({}), snapshot(undefined)]) {
    const html = parserNote(s, 'A<b>');
    assert.match(html, /Parser &gt; Choose Parser &gt; Phonological Rule-based Parser\s+\(HermitCrab\.NET\)/);
    assert.match(html, /The A&lt;b&gt; grammar/);
  }
});

test('a project that names HermitCrab needs no note', () => {
  assert.equal(parserNote(snapshot({ activeParser: 'hc' }), 'A'), '');
});
