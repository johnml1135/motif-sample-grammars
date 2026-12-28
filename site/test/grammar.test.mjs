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
  try {
    return await buildGrammar(await readSnapshot(file), readEntries(file), referenced);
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
  await assert.rejects(async () => {
    for await (const e of readEntries(whole)) assert.ok(e.guid);
  }, /no complete lexicon/);
  fs.rmSync(dir, { recursive: true });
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
