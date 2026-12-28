import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { buildPhonology, classMembers, loadPhonology, notation, readSnapshot } from '../lib/phonology.mjs';
import { phonologyCards, renderPhonologyPanel } from '../lib/phonology-html.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A made-up grammar in the shape of a PanGloss snapshot.
const value = (guid, name) => ({ guid, name, abbreviation: '' });
const closed = (feature, v) => ({ feature, value: { kind: 'closed', value: v } });
const phoneme = (guid, forms, values) => ({
  guid,
  name: `name-${guid}`,
  representations: forms.map((form) => ({ form })),
  features: { values: values.map(([f, v]) => closed(f, v)) },
});
const segment = (id) => ({ kind: 'segment', phoneme: id });
const natural = (id, extra = {}) => ({ kind: 'naturalClass', natural_class: id, ...extra });

function fixture({ features = true } = {}) {
  const some = (list) => (features ? list : []);
  return {
    schema: 'pangloss.snapshot',
    schemaVersion: 4,
    project: { vernacularWritingSystems: ['en'] },
    featureSystems: {
      phonological: {
        closedFeatures: some([
          { guid: 'fvoice', name: 'voice', abbreviation: 'vc', values: [value('plus', '+'), value('minus', '-')] },
          { guid: 'fplace', name: 'place', abbreviation: 'pl', values: [value('lips', 'lips'), value('teeth', 'teeth')] },
          { guid: 'fnone', name: 'spare', abbreviation: 'sp', values: [value('spare1', 'one')] },
        ]),
      },
    },
    phonology: {
      phonemes: [
        phoneme('p', ['p', 'P'], some([['fvoice', 'minus'], ['fplace', 'lips']])),
        phoneme('b', ['b'], some([['fvoice', 'plus'], ['fplace', 'lips']])),
        phoneme('t', ['t'], some([['fplace', 'teeth']])),
        phoneme('q', ['<q>'], []),
      ],
      naturalClasses: features
        ? [
            { guid: 'ncVoiceless', name: 'Vl', display_name: 'voiceless', kind: 'features', features: { values: [closed('fvoice', 'minus')] } },
            { guid: 'ncList', name: 'Stops', display_name: 'stops', kind: 'segments', phonemes: ['p', 'b', 't'] },
          ]
        : [{ guid: 'ncList', name: 'Stops', display_name: 'stops', kind: 'segments', phonemes: ['p', 'b', 't'] }],
      boundaryMarkers: [{ guid: 'bm', name: 'morpheme', representations: [{ form: '+' }] }],
      featureConstraints: [{ guid: 'alpha', feature: 'fvoice' }],
      rules: [
        {
          guid: 'r1',
          name: 'voicing',
          kind: 'regular',
          direction: 'leftToRight',
          featureConstraintVariables: ['alpha'],
          structuralDescription: [segment('p')],
          rightHandSides: [
            {
              structuralChange: [segment('b')],
              leftContext: { kind: 'sequence', members: [{ kind: 'wordBoundary' }, natural('ncList', { plus_variables: ['alpha'] })] },
              rightContext: { kind: 'boundary', marker: 'bm' },
              requiredRuleFeatures: ['cond'],
            },
          ],
        },
        { guid: 'r2', name: 'loss', kind: 'regular', direction: 'simultaneous', structuralDescription: [natural('ncList')], rightHandSides: [{}] },
      ],
    },
    morphology: { exceptionFeatures: [{ guid: 'cond', name: 'loanword' }], partsOfSpeech: [] },
    lexicon: { entries: [{ guid: 'never-read' }] },
  };
}

function write(snapshot) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phon-'));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { dir, file };
}

test('reads the wanted snapshot sections and stops before the lexicon', async () => {
  const { dir, file } = write(fixture());
  const read = await readSnapshot(file);
  assert.deepEqual(read.phonology, fixture().phonology);
  assert.equal(read.lexicon, undefined);
  fs.writeFileSync(file, `${JSON.stringify({ ...fixture(), schemaVersion: 99 }, null, 2)}\n`);
  await assert.rejects(readSnapshot(file), /version 4/);
  await assert.rejects(readSnapshot(path.join(dir, 'missing.json')), /not found/);
  fs.rmSync(dir, { recursive: true });
});

test('feature values show as signs or names, and unset differs from minus', () => {
  const model = buildPhonology(fixture());
  assert.deepEqual(model.features.map((f) => f.label), ['voice', 'place', 'spare']);
  assert.equal(model.features[2].aside, 'unused');
  assert.deepEqual(model.features[0].values.map((v) => v.label), ['+', '\u2212']);
  assert.deepEqual(model.features[1].values.map((v) => v.label), ['lips', 'teeth']);
  const html = renderPhonologyPanel(model);
  const row = (id) => html.match(new RegExp(`<tr id="ph-${id}" data-ph.*?</tr>`))[0];
  assert.match(row('p'), /data-col="fvoice" data-value="minus"[^>]*>\u2212</);
  assert.match(row('t'), /<td class="ph-unset" data-col="fvoice" title="voice not set"><\/td>/);
  assert.match(row('p'), /data-col="fplace" data-value="lips"[^>]*>lips</);
  assert.match(html, /Show 1 more feature \(1 set on no phoneme\)/);
  assert.match(html, /&lt;q&gt;/);
  assert.doesNotMatch(html, /<q>/);
});

test('feature classes follow PanGloss: unset matches, a phoneme without features does not', () => {
  const model = buildPhonology(fixture());
  const voiceless = model.classes.find((c) => c.id === 'ncVoiceless');
  assert.deepEqual(voiceless.members, [{ ph: 'p', unset: false }, { ph: 't', unset: true }]);
  assert.equal(classMembers([], model.phonemes).length, 4);
  const html = renderPhonologyPanel(model);
  assert.match(html, /worked out from the features/);
  assert.match(html, /belongs only because it leaves a required feature unset/);
});

test('a grammar with no features says so and shows classes as columns', () => {
  const model = buildPhonology(fixture({ features: false }));
  const html = renderPhonologyPanel(model);
  assert.match(html, /This grammar defines no phonological features/);
  assert.doesNotMatch(html, /data-view="features"/);
  assert.doesNotMatch(html, /data-highlight="value"/);
  assert.match(html, /<tr id="ph-b" data-ph="b">/);
  assert.match(html, /class="ph-yes" data-col="ncList"/);
  assert.match(html, /class="sr-only">member</);
});

test('rules are written in order in ordinary notation', () => {
  const model = buildPhonology(fixture());
  const spell = (token) => token.ph || `[${token.cls}${token.vars ? ` ${token.vars}` : ''}]`;
  assert.equal(notation(model.rules[0].lines[0], spell), 'p \u2192 b / # [ncList \u03b1voice] _ +');
  assert.deepEqual(model.rules[0].lines[0].only, ['only with loanword']);
  assert.equal(notation(model.rules[1].lines[0], spell), '[ncList] \u2192 \u2205');
  assert.deepEqual(model.rules.map((r) => r.order), [1, 2]);
});

test('every link in the tab and every drawer card has a target', () => {
  for (const features of [true, false]) {
    const model = buildPhonology(fixture({ features }));
    const html = renderPhonologyPanel(model);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'ids must be unique');
    for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(target), `no target for #${target}`);
    for (const card of Object.values(phonologyCards(model))) assert.ok(ids.includes(card.anchor), `no target for ${card.anchor}`);
  }
  assert.match(phonologyCards(buildPhonology(fixture())).r1.notation, /^p \u2192 b \/ /);
});

test('the phonology code never opens a .fwdata file', async (t) => {
  for (const name of ['lib/phonology.mjs', 'lib/phonology-html.mjs', 'assets/phonology.js']) {
    const source = fs.readFileSync(path.join(SITE, name), 'utf8');
    assert.doesNotMatch(source, /fwdata/i, name);
  }
  const { dir, file } = write(fixture());
  const opened = [];
  for (const name of ['createReadStream', 'readFileSync', 'openSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (target, ...rest) => {
      opened.push(String(target));
      return real.call(fs, target, ...rest);
    });
  }
  syncBuiltinESMExports();
  renderPhonologyPanel(await loadPhonology(file));
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.ok(opened.includes(file));
  assert.deepEqual(opened.filter((f) => f.endsWith('.fwdata')), []);
  fs.rmSync(dir, { recursive: true });
});
