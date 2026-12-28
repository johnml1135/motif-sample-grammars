import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readReleases, renderDownloads } from '../lib/download.mjs';
import { buildGrammar } from '../lib/grammar.mjs';
import { renderIssuesSection } from '../lib/issues-section.mjs';
import { renderPhonologyPanel } from '../lib/phonology-html.mjs';
import { buildPhonology } from '../lib/phonology.mjs';
import { readEntries, readSnapshot } from '../lib/snapshot.mjs';
import { madeUpSnapshot, writeSnapshot } from './made-up-grammar.mjs';

async function build(snapshot) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-gaps-'));
  const file = writeSnapshot(path.join(dir, 'xx.json'), snapshot);
  const lexicon = {};
  try {
    return await buildGrammar(await readSnapshot(file), readEntries(file, { lexicon }), [], lexicon);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

const variant = (guid, component, senses = []) => ({
  guid,
  allomorphs: [{ guid: `a-${guid}`, morphType: 'stem', forms: [{ ws: 'xx', form: guid }] }],
  msas: [],
  senses,
  entryRefs: [{ kind: 'variant', component_lexemes: [component] }],
});
const row = (data, guid) => data.lexicon.rows.find((r) => r[0] === guid);

test("an affix slot's card links to the affixes in it", async () => {
  const data = await build(madeUpSnapshot());
  assert.deepEqual(data.objects['s-plural'].links, [['Affixes in this slot', [['ku (PL)', 'e-suffix']]]]);
  assert.deepEqual(data.objects['s-plural'].fields.at(-1), ['Affixes', '1']);
});

test('a variant without a gloss of its own names and links its main entry; a main entry stays empty', async () => {
  const snapshot = madeUpSnapshot();
  snapshot.lexicon.entries[0].senses[0].gloss = [];
  snapshot.lexicon.entries.push(
    variant('var', 'e-phrase'),
    variant('of-sense', 'e-phrase-sense'),
    variant('own', 'e-phrase', [{ guid: 's', gloss: [{ ws: 'fr', form: 'toit' }] }]),
  );
  const data = await build(snapshot);
  for (const guid of ['var', 'of-sense']) {
    assert.equal(row(data, guid)[2], 'variant of mota mota');
    assert.deepEqual(data.objects[guid].links, [['Variant of', [['mota mota', 'e-phrase']]]]);
  }
  assert.equal(row(data, 'own')[2], 'toit');
  assert.equal(row(data, 'e-stem')[2], '');
});

test("the grammar's own descriptions reach the cards and the inflection class list", async () => {
  const snapshot = madeUpSnapshot();
  snapshot.morphology.descriptions = { 'p-noun': 'Names things.', 'c-strong': 'Changes its vowel.' };
  const data = await build(snapshot);
  assert.equal(data.objects['p-noun'].description, 'Names things.');
  assert.equal(data.objects['c-strong'].description, 'Changes its vowel.');
  assert.equal(data.rules.inflClasses.find((c) => c.guid === 'c-strong').description, 'Changes its vowel.');
  assert.deepEqual(data.objects['t-noun'].links, [['About the part of speech', [['noun', 'p-noun']]]]);
});

test('a process affix with no form is described, not left unnamed', async () => {
  const snapshot = madeUpSnapshot();
  snapshot.phonology.naturalClasses = [{ guid: 'nc', name: 'C' }];
  snapshot.phonology.phonemes = [{ guid: 'ph', name: 't', representations: [{ ws: 'xx', form: 't' }] }];
  const process = {
    input: [{ kind: 'segment', phoneme: 'ph' }, { kind: 'naturalClass', natural_class: 'nc' }, { kind: 'variable' }],
    output: [{ kind: 'copyFromInput', part: 2 }, { kind: 'insertSegments', text: 'a' }, { kind: 'copyFromInput', part: 3 }],
  };
  snapshot.lexicon.entries[1].allomorphs = [{ guid: 'a-red', morphType: 'prefix', process }];
  const data = await build(snapshot);
  assert.equal(row(data, 'e-suffix')[1], 'process: t[C]X → [C]aX');
  assert.equal(data.objects['e-suffix'].notation, 't[C]X → [C]aX');
});

test('the value list marks the features the table sets aside, and the page says they exist', () => {
  const values = [{ guid: 'on', name: 'on' }, { guid: 'off', name: 'off' }];
  const snapshot = madeUpSnapshot();
  snapshot.featureSystems.phonological = {
    closedFeatures: [{ guid: 'voice', name: 'voice', values }, { guid: 'idle', name: 'idle', values }],
  };
  snapshot.phonology.phonemes = [
    { guid: 'ph', name: 'm', representations: [], features: { values: [{ feature: 'voice', value: { kind: 'closed', value: 'on' } }] } },
  ];
  const html = renderPhonologyPanel(buildPhonology(snapshot));
  assert.match(html, /<optgroup label="idle" data-aside>/);
  assert.match(html, /<optgroup label="voice">/);
  assert.match(html, /leaves out 1 more feature that the table hides too/);
});

const record = (slug, title, discussionHtml = '') => ({ slug, title, titleHtml: title, descriptionHtml: '', discussionHtml });
const noIssues = { issues: [], analysisWs: 'en' };

test('without recorded issues the tab says only that, and links the Guide sections with open questions', () => {
  const guide = { records: [record('a', 'Sounds', '<h3>Open questions</h3><ul><li>why?</li></ul>'), record('b', 'Words')] };
  const html = renderIssuesSection(noIssues, guide);
  assert.match(html, /No issues are recorded in the project file yet\./);
  assert.match(html, /<li><a href="#sec-a">Sounds<\/a><\/li><\/ul>/);
  assert.doesNotMatch(html, /why\?|no open issues/i);
  const bare = renderIssuesSection(noIssues, { records: [record('b', 'Words')] });
  assert.equal(bare, '<div class="panel prose"><p>No issues are recorded in the project file yet.</p></div>');
});

test('a project whose recorded issues are all closed does not say that nothing is open', () => {
  const issue = { guid: 'i', number: 1, rawNumber: '1', title: 'Done thing', status: 'done', paragraphs: [], children: [], parent: null };
  const html = renderIssuesSection({ issues: [issue], analysisWs: 'en' }, { records: [] });
  assert.match(html, /all done, answered or dropped/);
  assert.doesNotMatch(html, /no open issues/i);
});

test("the project and the grammar's own releases are linked on GitHub", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-download-'));
  const file = path.join(dir, 'xx.fwdata');
  fs.writeFileSync(file, 'x');
  const release = (tag_name, draft = false) => ({ tag_name, draft, html_url: `https://github.com/o/r/releases/tag/${tag_name}` });
  const releases = await readReleases({ api: async () => [release('xx-v1.0.0'), release('yy-v1.0.0'), release('xx-v2.0.0', true)] });
  const html = renderDownloads('xx', file, releases);
  assert.match(html, /\/raw\/main\/grammars\/xx\/project\/xx\.fwdata"/);
  assert.deepEqual([...html.matchAll(/>Release ([^<]+)</g)].map((m) => m[1]), ['xx-v1.0.0']);
  assert.doesNotMatch(renderDownloads('zz', file, releases), /Release /);
  assert.match(renderDownloads('xx', file, await readReleases({ api: async () => null })), /\/releases"[^>]*>Releases</);
  fs.rmSync(dir, { recursive: true });
});
