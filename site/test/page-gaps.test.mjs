import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeProjectZip, readChanged, readReleases, renderDownloads, zipFooter } from '../lib/download.mjs';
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
    variant('empty', 'e-phrase', [{ guid: 's2', gloss: [] }]),
  );
  const data = await build(snapshot);
  for (const guid of ['var', 'of-sense']) {
    assert.equal(row(data, guid)[2], 'variant of mota mota');
    assert.deepEqual(data.objects[guid].links, [['Variant of', [['mota mota', 'e-phrase']]]]);
  }
  assert.equal(row(data, 'own')[2], 'toit');
  assert.equal(row(data, 'empty')[2], '', 'a sense of its own with no gloss stays visibly empty');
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

  snapshot.lexicon.entries[1].allomorphs[0].process = {
    input: [{ kind: 'variable' }, { kind: 'segment', phoneme: 'ph' }, { kind: 'variable' }],
    output: [{ kind: 'copyFromInput', part: 3 }, { kind: 'copyFromInput', part: 1 }],
  };
  assert.equal((await build(snapshot)).objects['e-suffix'].notation, 'X1tX2 → X2X1');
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
  assert.match(html, /<p class="muted" data-aside-note>The list leaves out 1 more feature that the table hides too/);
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

const release = (tag_name, published_at, draft = false) => ({
  tag_name,
  published_at,
  draft,
  html_url: `https://github.com/o/r/releases/tag/${tag_name}`,
});
const api = (answer) => ({ api: async () => answer });

test('the zip is offered with its size and date, beside only the latest release', async () => {
  const releases = await readReleases(
    api([release('xx-v1.0.0', '2001-01-01'), release('xx-v1.1.0', '2002-01-01'), release('yy-v1.0.0', '2003-01-01'), release('xx-v2.0.0', '2004-01-01', true)]),
  );
  const zip = { name: 'xx-fieldworks.zip', size: 3 * 1024 * 1024 };
  const changed = await readChanged(api([{ commit: { committer: { date: '2005-06-07T08:09:10Z' } } }]), 'xx');
  const html = renderDownloads({ code: 'xx', zip, changed, releases });
  assert.match(html, /href="xx-fieldworks\.zip" download>Download the FieldWorks project \(zip, 3\.0 MB, 2005-06-07\)</);
  assert.deepEqual([...html.matchAll(/>Latest release \(([^)]+)\)</g)].map((m) => m[1]), ['xx-v1.1.0']);
  assert.ok(html.includes('<code>Projects/xx/xx.fwdata</code>. If you already have a project named xx, rename or back it up first.'));
  assert.match(html, /Unzip it directly into your FieldWorks Projects folder/);
  // The instruction belongs to the zip's button, so the release comes after it.
  assert.ok(html.indexOf('download-note') < html.indexOf('Latest release'));
  assert.doesNotMatch(renderDownloads({ code: 'zz', zip, changed, releases }), /release/i);
  const offline = renderDownloads({ code: 'xx', zip, changed: await readChanged(api(null), 'xx'), releases: await readReleases(api(null)) });
  assert.match(offline, /\(zip, 3\.0 MB\)/);
  assert.match(offline, /\/releases"[^>]*>Releases</);
});

test('the build writes the zip, and goes on without a download when there is no Python', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-zip-'));
  const grammar = path.join(dir, 'xx');
  fs.mkdirSync(path.join(grammar, 'project'), { recursive: true });
  fs.writeFileSync(path.join(grammar, 'project', 'xx.fwdata'), 'x');
  const zip = makeProjectZip(grammar, dir, 'xx');
  assert.equal(zip.size, fs.statSync(path.join(dir, 'xx-fieldworks.zip')).size);
  assert.equal(makeProjectZip(grammar, dir, 'xx', ['no-such-python']), null);
  assert.doesNotMatch(renderDownloads({ code: 'xx', zip: null, changed: '', releases: [] }), /Download/);
  fs.rmSync(dir, { recursive: true });
});

test('the home page claims a zip for each grammar only when each has one', () => {
  assert.match(zipFooter([{ hasZip: true }]), /offers its FieldWorks project as a zip/);
  assert.equal(zipFooter([{ hasZip: true }, { hasZip: false }]), '');
});
