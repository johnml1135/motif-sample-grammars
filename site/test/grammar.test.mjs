import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGrammar, hasOwnCard, isAffixType } from '../lib/grammar.mjs';
import { readEntries, readSnapshot } from '../lib/snapshot.mjs';
import { madeUpSnapshot, writeSnapshot } from './made-up-grammar.mjs';

async function build(referenced = [], snapshot = madeUpSnapshot()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-grammar-'));
  const file = writeSnapshot(path.join(dir, 'xx.json'), snapshot);
  const lexicon = {};
  try {
    return await buildGrammar(await readSnapshot(file), readEntries(file, { lexicon }), referenced, lexicon);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test('only affix morph types count as affixes; clitics, bound stems and phrases still get cards', () => {
  for (const type of ['prefix', 'suffix', 'infix', 'circumfix']) assert.ok(isAffixType(type), type);
  for (const type of ['enclitic', 'proclitic', 'bound stem', 'bound root', 'phrase']) {
    assert.ok(!isAffixType(type), type);
    assert.ok(hasOwnCard(type), type);
  }
  assert.ok(!hasOwnCard('stem'));
});

test('the entries are read one at a time whatever way the file is split into chunks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-entries-'));
  for (const entries of [madeUpSnapshot().lexicon.entries, []]) {
    const file = writeSnapshot(path.join(dir, 'xx.json'), { ...madeUpSnapshot(), lexicon: { entries, msaEquality: [] } });
    for (const chunkSize of [1, 7, 64, 1 << 20]) {
      const read = [];
      for await (const e of readEntries(file, { chunkSize })) read.push(e);
      assert.deepEqual(read, entries, `chunks of ${chunkSize}`);
    }
  }
  const whole = writeSnapshot(path.join(dir, 'cut.json'), madeUpSnapshot());
  fs.writeFileSync(whole, fs.readFileSync(whole, 'utf8').split('"e-phrase"')[0]);
  const drain = async (file) => {
    for await (const e of readEntries(file)) assert.ok(e.guid);
  };
  await assert.rejects(drain(whole), /no complete lexicon/);
  const bad = writeSnapshot(path.join(dir, 'bad.json'), madeUpSnapshot());
  fs.writeFileSync(bad, fs.readFileSync(bad, 'utf8').replace('"guid": "e-stem",', '"guid": oops,'));
  await assert.rejects(drain(bad), /bad\.json: a lexicon entry is not valid JSON/);
  fs.rmSync(dir, { recursive: true });
});

test('a snapshot with CRLF line endings reads the same', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-crlf-'));
  const snapshot = madeUpSnapshot();
  snapshot.lexicon.missingLexemeForms = ['e-stem'];
  const file = writeSnapshot(path.join(dir, 'xx.json'), snapshot);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('\n', '\r\n'));
  assert.equal((await readSnapshot(file)).schemaVersion, 4);
  for (const chunkSize of [1, 7, 1 << 20]) {
    const lexicon = {};
    const read = [];
    for await (const e of readEntries(file, { chunkSize, lexicon })) read.push(e);
    assert.deepEqual(read, snapshot.lexicon.entries);
    assert.deepEqual([...lexicon.missingLexemeForms], ['e-stem']);
  }
  fs.rmSync(dir, { recursive: true });
});

test('a snapshot without phonology, morphology or a lexicon is refused, naming the part', async () => {
  for (const part of ['phonology', 'morphology', 'lexicon']) {
    const snapshot = madeUpSnapshot();
    delete snapshot[part];
    await assert.rejects(build([], snapshot), new RegExp(`xx\\.json has no ${part}`));
  }
});

test('a gloss that several senses share is shown once, in order', async () => {
  const snapshot = madeUpSnapshot();
  const sense = (guid, form) => ({ guid, gloss: [{ ws: 'fr', form }] });
  snapshot.lexicon.entries[2].senses = [sense('1', 'maisons'), sense('2', 'toit'), sense('3', 'maisons'), sense('4', 'toits'), sense('5', 'toit')];
  const data = await build([], snapshot);
  assert.equal(data.objects['e-phrase'].description, 'maisons; toit; toits');
  assert.deepEqual(data.objects['e-phrase'].fields.find((f) => f[0] === 'Gloss'), ['Gloss', 'maisons; toit; toits']);
});

test('an entry with no lexeme form does not show an alternate as its headword', async () => {
  const snapshot = madeUpSnapshot();
  snapshot.lexicon.entries[0].allomorphs.pop();
  snapshot.lexicon.missingLexemeForms = ['e-stem'];
  const data = await build([], snapshot);
  assert.equal(data.lexicon.rows.find((r) => r[0] === 'e-stem')[1], '(no lexeme form)');
  const fields = Object.fromEntries(data.objects['e-stem'].fields);
  assert.equal(fields['Lexeme form'], 'PanGloss read none; the allomorphs are alternate forms');
  assert.equal(fields.Allomorphs, 'mot (/ _ #)');
  assert.deepEqual(data.morphIndex.f['a-alt'], ['e-stem', 'mot']);
});

test('lexicon rows, counts and the morph index come from the snapshot', async () => {
  const data = await build();
  assert.deepEqual(data.summary, {
    vernacularWs: ['xx'], analysisWs: ['fr'], entries: 4, stems: 3, affixes: 1, templates: 1,
    inflClasses: 2, adHocRules: 1, stemNames: 1, compounds: 1, partsOfSpeech: 2,
  });
  // The lexeme form is the last allomorph; the gloss follows the analysis writing systems.
  assert.deepEqual(data.lexicon.rows.find((r) => r[0] === 'e-stem'), ['e-stem', 'mota', 'maison', 'n', 'stem']);
  assert.equal(data.morphIndex.f['a-stem'], 'e-stem');
  assert.deepEqual(data.morphIndex.f['a-alt'], ['e-stem', 'mot']);
  assert.deepEqual(data.morphIndex.m['m-suffix'], ['n', 'Plural', 'inflaff']);
});

test('templates, classes, stem names, compounds and ad hoc rules are resolved to names', async () => {
  const { rules, objects } = await build();
  assert.deepEqual(rules.templates[0].suffixSlots, [{ guid: 's-plural', name: 'Plural', optional: true }]);
  assert.equal(rules.templates[0].pos, 'noun');
  assert.deepEqual(rules.inflClasses.map((c) => [c.name, c.pos]), [['Strong', 'noun'], ['Strong, umlaut', 'noun']]);
  assert.deepEqual(rules.stemNames[0].regions, ['num=pl']);
  // An exocentric compound states its result itself.
  assert.equal(rules.compounds[0].resultPos, 'noun');
  assert.deepEqual(rules.adHocRules[0].first, { guid: 'e-suffix', label: 'ku', gloss: 'PL', kind: 'msa' });
  assert.equal(rules.adHocRules[0].adjacency, 'adjacent to left');
  assert.equal(objects['env-1'].notation, '/ _ #');
  assert.equal(objects['f-num'].fields[0][1], 'pl');
});

test('affixes and linked objects get cards, and other stems only when something links to them', async () => {
  const plain = await build();
  assert.equal(plain.objects['e-stem'], undefined);
  assert.equal(plain.objects['e-phrase'].kind, 'Lexical Entry');
  assert.equal(plain.objects['e-suffix'].kind, 'Affix Entry');
  const linked = await build(['e-stem', 'a-process', 'x-exception', 'nowhere']);
  assert.deepEqual(linked.objects['e-stem'].fields.find((f) => f[0] === 'Allomorphs'), ['Allomorphs', 'mot (/ _ #)']);
  assert.equal(linked.objects['a-process'].kind, 'Affix Process');
  assert.equal(linked.objects['x-exception'].name, 'no softening');
  assert.equal(linked.objects.nowhere, undefined);
});
