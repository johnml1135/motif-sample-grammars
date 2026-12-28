import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeText,
  createLookup,
  diffLetters,
  featureTexts,
  glossSummary,
  moreReadingsText,
  msaIdsOf,
  noGlossText,
  placeCard,
  readingsFromParse,
  slotsByMsa,
} from '../assets/card-core.js';

const entry = (id, form, gloss, kind) => ({
  id: `e-${id}`,
  headword: { qaa: form },
  allomorphs: [{ id: `f-${id}`, form: { qaa: form } }],
  senses: [{ gloss: { en: gloss }, posName: { en: 'Verb' }, msaId: `m-${id}` }],
  msas: [{ id: `m-${id}`, kind }],
});
const morph = (id) => ({ form: `f-${id}`, msa: `m-${id}` });
const entries = [entry('a', 'ba', '1SG', 'inflectional'), entry('b', 'tom', 'walk', 'stem'), entry('c', 'tom', 'fall', 'stem')];
const parse = { analyses: [{ morphs: [morph('a'), morph('b')] }, { morphs: [morph('a'), morph('c')] }] };

test('readings name each morpheme and put the root gloss apart', () => {
  const readings = readingsFromParse(parse, entries, 'qaa');
  assert.equal(readings.length, 2);
  assert.deepEqual(glossSummary(readings[0]), { root: 'walk', line: '1SG-walk' });
  assert.equal(readings[0].morphs[1].form, 'tom');
  assert.equal(readings[0].morphs[1].category, 'Verb');
  assert.deepEqual(msaIdsOf(parse), ['m-a', 'm-b', 'm-c']);
});

test('the gloss line keeps only the first part of a long definition', () => {
  const [reading] = readingsFromParse(parse, [entries[0], entry('b', 'tom', 'walk, go; stroll', 'stem')], 'qaa');
  assert.deepEqual(glossSummary(reading), { root: 'walk, go; stroll', line: '1SG-walk' });
  const [bracketed] = readingsFromParse(parse, [entries[0], entry('b', 'tom', 'pole (of a map, a magnet), axis', 'stem')], 'qaa');
  assert.equal(glossSummary(bracketed).line, '1SG-pole (of a map, a magnet)');
});

test('readings that would read the same are given once', () => {
  const twice = { analyses: [parse.analyses[0], parse.analyses[0]] };
  assert.equal(readingsFromParse(twice, entries, 'qaa').length, 1);
});

test('a guessed root and a missing gloss are said, not left empty', () => {
  const [reading] = readingsFromParse(
    { analyses: [{ morphs: [morph('a'), { form: null, msa: null, guessedString: 'zu' }] }] },
    entries,
    'qaa',
  );
  assert.deepEqual(glossSummary(reading), { root: 'unknown root', line: '1SG-?' });
  assert.equal(noGlossText({ status: 'ok', readings: [] }), 'No gloss: this grammar cannot parse it.');
  assert.equal(noGlossText({ status: 'incomplete', readings: [] }), 'No gloss: the parse did not finish in time.');
  assert.equal(noGlossText({ readings: [reading] }), '');
});

test('the count of further readings', () => {
  assert.equal(moreReadingsText(1), '');
  assert.equal(moreReadingsText(2), '+1 more reading');
  assert.equal(moreReadingsText(3), '+2 more readings');
});

const marked = (typed, word) =>
  diffLetters(typed, word)
    .map((r) => (r.removedBefore ? '^' : '') + (r.changed ? `[${r.text}]` : r.text))
    .join('');

test('the letters that differ from the typed word are marked', () => {
  assert.equal(marked('batomo', 'batoma'), 'batom[a]');
  assert.equal(marked('batom', 'batoma'), 'batom[a]');
  assert.equal(marked('batomaa', 'batoma'), 'batoma^');
  assert.equal(marked('bxatom', 'batom'), 'b^atom');
  assert.equal(marked('abtom', 'batom'), '[ba]tom');
});

test('a mark stays with its letter', () => {
  assert.equal(marked('கி', 'க'), '[க]');
});

test('text pasted decomposed marks only what really changed', () => {
  const nfd = (s) => s.normalize('NFD');
  const cases = [
    ['b\u00f3kinn', 'b\u00f3kin', 'b\u00f3kin^'], // Icelandic: only the last letter went
    ['r\u00f3kinn', 'b\u00f3kinn', '[b]\u00f3kinn'],
    ['\u00feju\u00f0', '\u00fej\u00f3\u00f0', '\u00fej[\u00f3]\u00f0'],
    ['g\u00f6z\u00fcm', 'g\u00f6z\u00fcn', 'g\u00f6z\u00fc[n]'],
    ['\u0130zmir', '\u0130zmit', '\u0130zmi[t]'], // Turkish dotted capital i
    ['isik', '\u0131\u015f\u0131k', '[\u0131\u015f\u0131]k'], // dotless i is another letter
    ['\u0bb5\u0bca\u0bb3\u0bcd', '\u0bb5\u0bca\u0bb2\u0bcd', '\u0bb5\u0bca[\u0bb2\u0bcd]'], // Tamil vowel sign that decomposes
  ];
  for (const [typed, word, want] of cases) {
    assert.equal(marked(nfd(typed), word), want, `NFD ${typed}`);
    assert.equal(marked(typed, nfd(word)), want, `NFD suggestion ${word}`);
  }
});

test('a letter is its base with its marks', () => {
  assert.equal(marked('\u0b95\u0bbf\u0bb3\u0bcd', '\u0b95\u0bc0\u0bb3\u0bcd'), '[\u0b95\u0bc0]\u0bb3\u0bcd');
});

test('the sense is the one of the morpheme, not the first of its entry', () => {
  const two = {
    id: 'e-d',
    allomorphs: [{ id: 'f-d', form: { qaa: 'ku' } }],
    senses: [
      { gloss: { en: 'eat' }, posName: { en: 'Verb' }, msaId: 'm-other' },
      { gloss: { en: 'food' }, posName: { en: 'Noun' }, msaId: 'm-d' },
    ],
    msas: [{ id: 'm-d', kind: 'stem' }, { id: 'm-other', kind: 'stem' }],
  };
  const [reading] = readingsFromParse({ analyses: [{ morphs: [morph('d')] }] }, [two], 'qaa');
  assert.equal(reading.morphs[0].gloss, 'food');
  assert.equal(reading.morphs[0].category, 'Noun');
});

test('a form PanGloss did not give is flagged as the dictionary form', () => {
  const variant = { analyses: [{ morphs: [{ form: 'f-variant', msa: 'm-b', inflType: 'x' }] }] };
  const [irregular] = readingsFromParse(variant, entries, 'qaa');
  assert.equal(irregular.morphs[0].form, 'tom');
  assert.equal(irregular.morphs[0].dictionaryForm, true);
  const [plain] = readingsFromParse(parse, entries, 'qaa');
  assert.equal(plain.morphs[1].dictionaryForm, false);
});

test('the kind of change in plain words', () => {
  assert.equal(changeText({ kind: 'edit', edits: 1 }), 'one letter different');
  assert.equal(changeText({ kind: 'edit', edits: 2 }), 'two letters different');
  assert.equal(changeText({ kind: 'diacritic', edits: 0 }), 'only accents or other marks differ');
});

test('an inflectional affix gets its slot and features from the templates', () => {
  const feature = (label, value) => ({ feature: { id: label, label }, value: { symbolic: [{ id: value, label: value }] } });
  const affix = { msaGuid: 'm-a', features: [feature('num', 'pl'), { feature: {}, value: {} }] };
  const slot = { guid: 's-1', name: 'Person', affixes: [affix] };
  const slots = slotsByMsa({ templates: [{ slots: [slot] }, { slots: [slot] }] });
  const [reading] = readingsFromParse(parse, entries, 'qaa', slots);
  assert.deepEqual(reading.morphs[0].slots, [{ id: 's-1', name: 'Person' }]);
  assert.deepEqual(reading.morphs[0].features, ['num: pl']);
  assert.deepEqual(reading.morphs[1].slots, []);
});

test('words are looked up one at a time, and clearing drops those not sent', () => {
  const sent = [];
  const lookup = createLookup((word) => sent.push(word));
  lookup.want('one');
  lookup.want('two');
  lookup.want('three');
  assert.deepEqual(sent, ['one']);
  lookup.receive('one', { readings: [] });
  assert.deepEqual(sent, ['one', 'two']);
  lookup.clear();
  lookup.receive('two', { readings: [] });
  assert.deepEqual(sent, ['one', 'two']);
  lookup.want('one');
  assert.deepEqual(sent, ['one', 'two'], 'an answered word is not asked again');
});

test('the word whose card is open goes first, and a failure may be asked again', () => {
  const sent = [];
  const lookup = createLookup((word) => sent.push(word));
  lookup.want('one');
  lookup.want('two');
  lookup.want('three', { first: true });
  lookup.receive('one', { error: 'no' });
  assert.deepEqual(sent, ['one', 'three']);
  lookup.receive('three', { readings: [] });
  lookup.receive('two', { readings: [] });
  lookup.want('one');
  assert.equal(sent.at(-1), 'one');
});

test('the card never covers its word and stays on screen', () => {
  const viewport = { width: 360, height: 700 };
  const covers = (anchor, p) => p.top < anchor.bottom && p.top + p.maxHeight > anchor.top;
  for (const top of [0, 100, 350, 600, 660]) {
    for (const height of [100, 500, 2000]) {
      const anchor = { top, bottom: top + 40, left: 300 };
      const p = placeCard(anchor, { width: 500, height }, viewport);
      assert.ok(!covers(anchor, p), `covers at top ${top}, height ${height}`);
      assert.ok(p.top >= 0 && p.top + p.maxHeight <= viewport.height);
      assert.ok(p.left >= 0 && p.left + p.width <= viewport.width);
    }
  }
});

test('a reduplication with no spelling of its own is named, from what its sense says', () => {
  const process = (gloss, definition) => ({
    id: 'e-r',
    headword: {},
    allomorphs: [{ id: 'f-r', form: {} }],
    senses: [{ gloss: { en: gloss }, definition: { en: definition }, msaId: 'm-r' }],
    msas: [{ id: 'm-r', kind: 'derivational' }],
  });
  const read = (entry) =>
    readingsFromParse({ analyses: [{ morphs: [morph('r'), morph('b')] }] }, [entry, entries[1]], 'qaa')[0].morphs[0];
  assert.equal(read(process('REDUP', '')).form, 'reduplication');
  assert.equal(read(process('PL', 'full reduplication of the root')).reduplication, true);
  // Nothing in the answer says it copies, so the form stays unknown.
  assert.equal(read(process('PL', 'plural')).form, '?');
});
