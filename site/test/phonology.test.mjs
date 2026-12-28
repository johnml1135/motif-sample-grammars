import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { buildPhonology, classMembers, loadPhonology, notation, phonemeRoles } from '../lib/phonology.mjs';
import { readSnapshot } from '../lib/snapshot.mjs';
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

/** The fixture with its rules replaced, each given as [input, structural change, left, right]. */
function withRules(rules) {
  const snapshot = fixture();
  snapshot.phonology.rules = rules.map((rule, i) => ({ guid: `x${i}`, name: `x${i}`, direction: 'leftToRight', ...rule }));
  return buildPhonology(snapshot);
}
const regular = (input, change, left, right, variables = []) => ({
  kind: 'regular',
  featureConstraintVariables: variables,
  structuralDescription: input,
  rightHandSides: [{ structuralChange: change, leftContext: left, rightContext: right }],
});
const repeat = (member, min, max) => ({ kind: 'iteration', member, min, max });
const written = (model) =>
  model.rules.map((r) => notation(r.lines[0], (t) => t.ph || `[${t.cls}${t.vars ? ` ${t.vars}` : ''}]`));
const legendOf = (model) => renderPhonologyPanel(model).match(/<p class="muted ph-legend">(.*?)<\/p>/)[1];

test('an optional part is in parentheses', () => {
  const model = withRules([regular([segment('p')], [segment('b')], repeat(segment('t'), 0, 1))]);
  assert.deepEqual(written(model), ['p \u2192 b / (t) _']);
  assert.match(legendOf(model), /may be absent/);
  assert.doesNotMatch(legendOf(model), /zero or more|or more of|word edge|boundary|Greek|natural class/);
});

test('zero-or-more, one-or-more and a morpheme boundary all look different', () => {
  const boundary = { kind: 'boundary', marker: 'bm' };
  const model = withRules([
    regular([segment('p')], [segment('b')], repeat(segment('t'), 0, -1), boundary),
    regular([segment('p')], [segment('b')], repeat(segment('t'), 1, -1), repeat(segment('t'), 2, 4)),
  ]);
  assert.deepEqual(written(model), ['p \u2192 b / t* _ +', 'p \u2192 b / t{1,} _ t{2,4}']);
  const legend = legendOf(model);
  for (const part of [/\* means zero or more/, /\{n,\} means n or more/, /\{n,m\}/, /\+ is a morpheme boundary/]) {
    assert.match(legend, part);
  }
});

test('metathesis swaps the two parts it names, and says when it names none', () => {
  const swap = (leftSwitchIndex, rightSwitchIndex) => ({
    kind: 'metathesis',
    structuralDescription: [segment('p'), segment('t')],
    leftSwitchIndex,
    rightSwitchIndex,
  });
  const model = withRules([swap(0, 1), swap(0, -1), swap(undefined, undefined)]);
  assert.deepEqual(written(model), ['p t \u2192 t p', 'p t \u2192 p t', 'p t \u2192 p t']);
  assert.deepEqual(model.rules.map((r) => r.lines[0].only.length), [0, 1, 1]);
});

test('a variable that must disagree is written with a minus', () => {
  const input = natural('ncList', { plus_variables: ['alpha'] });
  const output = natural('ncList', { minus_variables: ['alpha'] });
  const model = withRules([regular([input], [output], undefined, undefined, ['alpha'])]);
  assert.deepEqual(written(model), ['[ncList \u03b1voice] \u2192 [ncList \u2212\u03b1voice]']);
  assert.match(legendOf(model), /\u2212\u03b1 is the opposite/);
});

test('input, environment and output roles are kept apart, and output values are not a class', () => {
  const model = withRules([
    regular([segment('p')], [natural('ncVoiceless')]),
    regular([natural('ncList')], [segment('b')], segment('t')),
  ]);
  const voiceless = model.classes.find((c) => c.id === 'ncVoiceless');
  assert.equal(voiceless.outputOnly, true);
  assert.deepEqual(phonemeRoles(model, 't'), { classes: [{ id: 'ncList', unset: false }], input: ['x1'], env: ['x1'], output: [] });
  assert.deepEqual(phonemeRoles(model, 'b'), { classes: [{ id: 'ncList', unset: false }], input: ['x1'], env: [], output: ['x1'] });
  assert.match(phonologyCards(model).ncVoiceless.fields.at(-1)[1], /not a set of sounds/);
  assert.doesNotMatch(renderPhonologyPanel(model), /data-col="ncVoiceless"|data-pick="ncVoiceless"/);
});

test('members that match only through an unset feature are marked in the card and the panel data', () => {
  const model = buildPhonology(fixture());
  const [title, members] = phonologyCards(model).ncVoiceless.fields.at(-1);
  assert.match(title, /\u25CB/);
  assert.equal(members, 'p t\u25CB');
  const data = JSON.parse(renderPhonologyPanel(model).match(/id="phonology-data">(.*?)<\/script>/)[1]);
  assert.deepEqual(data.classes.find((c) => c.id === 'ncVoiceless').unset, ['t']);
  assert.deepEqual(data.phonemes.find((p) => p.id === 't').roles.classes.find((c) => c.id === 'ncVoiceless'), { id: 'ncVoiceless', unset: true });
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
