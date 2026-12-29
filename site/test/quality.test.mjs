import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  NOT_MEASURED,
  grade,
  inputsOf,
  loadQuality,
  percent,
  relationOf,
  renderQualityCard,
  renderQualityPanel,
} from '../lib/quality.mjs';
import { inventQuality } from '../walkthroughs/support/invent-quality.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('grade boundaries are inclusive', () => {
  const at = (n) => grade(n, 1000);
  assert.deepEqual(
    [1000, 990, 989, 950, 949, 900, 899, 800, 799, 0].map(at),
    ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'Unusable', 'Unusable'],
  );
});

test('a percentage never rounds up to a boundary', () => {
  assert.equal(percent(9899, 10000), '98.9%');
  assert.equal(percent(1, 1), '100.0%');
});

test('relation comes from where a text is registered and the use SOURCES.yaml records', () => {
  const corpora = [
    { id: 'old', sourceMatch: ['example.org/old/'] },
    { id: 'new', sourceMatch: ['example.org/new/'], revisionOf: 'old' },
    { id: 'h', sourceMatch: ['example.org/h/'], group: 'heldout' },
  ];
  const sources = (...list) => ({ sources: list });
  const copied = { url: 'https://example.org/old/x', use: 'copied' };
  const consulted = { url: 'https://example.org/new/x', use: 'consulted', name: 'A text, held-out evaluation only' };
  assert.equal(relationOf(corpora[0], sources(copied), corpora), 'built');
  assert.equal(relationOf(corpora[1], sources(copied, consulted), corpora), 'built-revision');
  assert.equal(relationOf(corpora[1], sources(consulted), corpora), 'consulted');
  assert.equal(relationOf(corpora[1], sources({ ...consulted, use: 'held-out' }), corpora), 'consulted');
  assert.equal(relationOf(corpora[0], sources(), corpora), 'unknown');
  assert.equal(relationOf(corpora[2], sources(copied), corpora), 'independent');
  assert.equal(relationOf(corpora[2], sources({ url: 'https://example.org/h/x', use: 'consulted' }), corpora), 'consulted');
});

const share = (covered, total) => ({ covered, total });
const row = (covered) => ({ types: share(covered, 10), tokens: share(covered, 10), capped: 0, timedOut: 0, skipped: 0 });

// A throwaway repository with one built-from text and one unlisted text.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const corpus = (id, group) => ({
    id, group, lang: 'xx', title: `Text ${id}`, domain: 'news', attribution: 'Someone.', licence: 'CC-BY-SA-4.0',
    licenceUrl: 'https://example.org/l', sourceMatch: [`example.org/${id}/`],
  });
  write('quality/corpora.json', JSON.stringify({ corpora: [corpus('b', 'other'), corpus('a', 'nt')] }));
  write('quality/wordlists/a.tsv.gz', 'a');
  write('quality/wordlists/b.tsv.gz', 'b');
  write('grammars/xx/project/xx.fwdata', 'grammar');
  write('grammars/xx/project/Store/xx.ldml', 'ldml');
  fs.mkdirSync(path.join(root, 'tools'));
  for (const name of ['quality.py', 'heldout.py', 'wordstates.py']) {
    fs.copyFileSync(path.join(REPO_ROOT, 'tools', name), path.join(root, 'tools', name));
  }
  const edit = (change) => {
    const file = JSON.parse(fs.readFileSync(path.join(root, 'quality/corpora.json'), 'utf8'));
    change(file);
    write('quality/corpora.json', JSON.stringify(file));
  };
  const add = (id, group) => {
    edit((file) => file.corpora.push(corpus(id, group)));
    write(`quality/wordlists/${id}.tsv.gz`, id);
  };
  const addHeldOut = (more = {}) => {
    if (!listed().some((c) => c.id === 'h')) add('h', 'heldout');
    const file = JSON.parse(fs.readFileSync(path.join(root, 'quality/corpora.json'), 'utf8'));
    Object.assign(file.corpora.find((c) => c.id === 'h'), { crossCheck: undefined }, more);
    write('quality/corpora.json', JSON.stringify(file));
    write('quality/added-stems/h.roots.json', 'stems');
    write('quality/added-stems/h.judged.json', 'judged');
  };
  const addUnbuiltNt = () => add('d', 'nt');
  const addSecondOther = () => add('c', 'other');
  const listed = () => JSON.parse(fs.readFileSync(path.join(root, 'quality/corpora.json'), 'utf8')).corpora;
  const heldRow = () => ({
    id: 'h',
    before: {
      ...row(7), tokens: share(729, 1000), fixed: { types: 2, tokens: 31 }, unread: { types: 4, tokens: 61 },
    },
    after: {
      ...row(8), tokens: share(819, 1000), fixed: { types: 3, tokens: 47 }, unread: { types: 6, tokens: 71 },
    },
    states: {
      parses: { types: 7, tokens: 729 },
      needsStem: { types: 1, tokens: 90 },
      grammarGap: { types: 1, tokens: 11 },
      setAside: { types: 4, tokens: 56 },
      notJudged: { types: 1, tokens: 170 },
    },
    judges: { agent: 12, person: 3 },
    limited: { types: 2, tokens: 9 },
    staleGaps: 2,
    stemsAdded: 23,
    namesAdded: 7,
    alreadyInGrammar: 5,
    numerals: 17,
    droppedStems: 2,
    staleFixes: 3,
  });
  const result = () => ({
    ...(listed().some((c) => c.group === 'heldout') ? { heldOut: [heldRow()] } : {}),
    schema: 1,
    language: 'xx',
    date: '2000-01-02',
    inputs: inputsOf(root, 'xx', 'v1.2.3'),
    sources: listed().filter((c) => c.group !== 'heldout').map((c) => ({
      id: c.id,
      group: c.group,
      ...row(9),
    })),
    groups: { nt: row(9), other: row(9) },
    nonWords: { accepted: 1, total: 8 },
  });
  const load = (more = []) =>
    loadQuality({
      root,
      grammarsDir: path.join(root, 'grammars'),
      lang: 'xx',
      sources: { sources: [{ url: 'https://example.org/a/', use: 'copied' }, ...more] },
      version: 'v1.2.3',
      resultsDir: path.join(root, 'results'),
    });
  // As the two jobs write it: the held-out sets' figures are a file of their own.
  const save = (data) => {
    if (typeof data === 'string') return write('results/quality-xx.json', data);
    const { heldOut, ...main } = data;
    write('results/quality-xx.json', JSON.stringify(main));
    fs.rmSync(path.join(root, 'results/quality-heldout-xx.json'), { force: true });
    if (heldOut) write('results/quality-heldout-xx.json', JSON.stringify({ ...main, sources: undefined, heldOut }));
  };
  return { root, write, result, load, save, edit, addHeldOut, addUnbuiltNt, addSecondOther };
}

test('the site and the script hash the inputs alike', (t) => {
  const { root, addHeldOut } = fixture(t);
  addHeldOut();
  const code =
    'import json,sys; sys.path.insert(0, sys.argv[1]); import quality; from pathlib import Path; ' +
    'print(json.dumps(quality.inputs_of("xx", "v1.2.3", Path(sys.argv[2]))))';
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const out = execFileSync(python, ['-B', '-c', code, path.join(REPO_ROOT, 'tools'), root], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), inputsOf(root, 'xx', 'v1.2.3'));
});

const assertNotMeasured = (quality) => {
  assert.equal(quality.data, null);
  for (const html of [renderQualityPanel(quality), renderQualityCard(quality, 'xx/')]) {
    assert.ok(html.includes(NOT_MEASURED));
    assert.doesNotMatch(html, /%|class="grade/);
  }
};

test('a missing, broken or incomplete result shows no figure', (t) => {
  const f = fixture(t);
  assertNotMeasured(f.load());
  f.save('{');
  assertNotMeasured(f.load());
  f.save({ ...f.result(), groups: {} });
  assertNotMeasured(f.load());
  f.save({ ...f.result(), sources: [] });
  assertNotMeasured(f.load());
});

for (const [what, file] of [
  ['grammar', 'grammars/xx/project/xx.fwdata'],
  ['word list', 'quality/wordlists/a.tsv.gz'],
  ['script', 'tools/quality.py'],
  ['file layout', 'tools/heldout.py'],
  ['grouping', 'tools/wordstates.py'],
  ['list of added stems', 'quality/added-stems/h.roots.json'],
  ['list of words judged not valid', 'quality/added-stems/h.judged.json'],
]) {
  test(`a result made before the ${what} changed is not shown`, (t) => {
    const f = fixture(t);
    f.addHeldOut();
    f.save(f.result());
    assert.ok(f.load().data);
    f.write(file, 'changed');
    assertNotMeasured(f.load());
  });
}

test('a result from another PanGloss version is not shown', (t) => {
  const f = fixture(t);
  const data = f.result();
  f.save({ ...data, inputs: { ...data.inputs, pangloss: '0.0.1' } });
  assertNotMeasured(f.load());
});

test('text the grammar was built from gets no grade', (t) => {
  const f = fixture(t);
  f.save(f.result());
  const panel = renderQualityPanel(f.load());
  const [nt, other] = panel.split('class="quality-figure"').slice(1);
  assert.doesNotMatch(nt, /class="grade/);
  assert.match(nt, /built from/);
  assert.match(other, /class="grade grade-c">C</);
  assert.match(panel, /coverage, not accuracy/);
  assert.match(panel, /Non-words accepted: 12\.5%/);
  assert.match(panel, /grade is based on every word in the text/);
});

test('one built-from text keeps the grade off its whole figure', (t) => {
  const f = fixture(t);
  f.addUnbuiltNt();
  f.save(f.result());
  const quality = f.load();
  const nt = renderQualityPanel(quality).split('class="quality-figure"')[1];
  assert.doesNotMatch(nt.split('</h3>')[1].split('<div>')[1], /class="grade/);
  const card = renderQualityCard(quality, 'xx/').split('Other text')[0];
  assert.doesNotMatch(card, /class="grade/);
  assert.match(card, /built from/);
});

test('the grade follows running words, and both shares are shown', (t) => {
  const f = fixture(t);
  const data = f.result();
  data.groups.other = { ...row(1), tokens: share(99, 100) };
  f.save(data);
  const quality = f.load();
  for (const html of [renderQualityPanel(quality), renderQualityCard(quality, 'xx/')]) {
    const other = html.split('Other text')[1];
    assert.match(other, /99\.0%/);
    assert.match(other, /10\.0%/);
    assert.match(other, /class="grade grade-a">A</);
  }
});

test('a home card shows the figures of a current result', (t) => {
  const f = fixture(t);
  f.save(f.result());
  const card = renderQualityCard(f.load(), 'xx/');
  assert.match(card, /New Testament: <strong>90\.0%<\/strong>/);
  assert.match(card, /Other text: <strong>90\.0%<\/strong>/);
  assert.match(card, /Non-words accepted: 12\.5%/);
  assert.match(card, /relation unknown/);
  assert.doesNotMatch(card, new RegExp(NOT_MEASURED));
});

test('sources that stand differently are each named', (t) => {
  const f = fixture(t);
  f.addSecondOther();
  f.save(f.result());
  const quality = f.load([{ url: 'https://example.org/c/', use: 'consulted' }]);
  const other = renderQualityPanel(quality).split('class="quality-figure"')[2].split('</h3>')[1];
  assert.match(other, /Text b: unknown[^;<]*; Text c: consulted/);
  assert.match(renderQualityCard(quality, 'xx/'), /Text b: relation unknown; Text c: consulted/);
});

test('pooled translations are said to be pooled', (t) => {
  const f = fixture(t);
  f.addUnbuiltNt();
  f.save(f.result());
  assert.match(renderQualityPanel(f.load()), /pool 2 translations/);
});

test('a language note comes from the data file and only on that language', (t) => {
  const f = fixture(t);
  f.save(f.result());
  assert.doesNotMatch(renderQualityPanel(f.load()), /A known limit/);
  f.edit((file) => (file.notes = { xx: [{ text: 'A known limit.' }] }));
  assert.match(renderQualityPanel(f.load()), /A known limit\./);
});

const views = (quality) => [renderQualityPanel(quality), renderQualityCard(quality, 'xx/')];

test('a held-out set shows both figures in order, graded on the first', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  f.save(f.result());
  for (const html of views(f.load())) {
    const held = html.slice(html.indexOf('quality-heldout')).split('Non-words accepted: 12.5%</strong>')[0];
    assert.match(held, /Held-out set(: | \()news/);
    assert.doesNotMatch(held, /measuring|test set|coverage/i);
    assert.match(held, /Parses \/ parses with added stems/);
    assert.match(held, /<strong>72% \/ 81%<\/strong>/);
    assert.match(held, /class="grade grade-unusable">Unusable</);
  }
});

test('the home card says who judged in a few words, links to the tab and says no more', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  const result = f.result();
  f.save({ ...result, heldOut: [{ ...result.heldOut[0], judges: { agent: 4, person: 0 } }] });
  const [, card] = views(f.load());
  const held = card.slice(card.indexOf('<div class="quality-heldout">'));
  assert.equal(
    held.replace(/<[^>]+>/g, '').trim(),
    'Held-out set (news). Parses / parses with added stems: 72% / 81% UnusableAI-judged, not checked by a person. Quality tab',
  );
  assert.match(held, /<a href="xx\/">Quality tab<\/a>/);
});

test('the panel reads in order: figures, judge, meaning, states, then the folded detail', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  f.save(f.result());
  const [panel] = views(f.load());
  const at = [
    '<strong>72% / 81%</strong>', 'of 1,000 running words; 70% / 80% of 10 different words', 'Judged by an AI agent',
    'The first figure is the grammar as published.', 'The added stems are not in the grammar or its download.',
    '<th>State of a word', '<summary>How this is counted</summary>',
  ].map((part) => panel.indexOf(part));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.ok(at.every((i) => i > 0));
  assert.match(panel, /adds 23 dictionary stems, 7 of them names, chosen after seeing/);
  assert.match(panel, /“Parses” does not mean “parses correctly”/);
  assert.doesNotMatch(panel.slice(0, panel.indexOf('How this is counted')), /spelling fix is|digest|PanGloss \d/);
});

test('a count of zero is not mentioned', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  const result = f.result();
  const [set] = result.heldOut;
  const none = { types: 0, tokens: 0 };
  const quiet = { ...set.before, fixed: none, unread: none };
  f.save({
    ...result,
    heldOut: [{ ...set, before: quiet, after: quiet, limited: none, namesAdded: 0, alreadyInGrammar: 0,
      droppedStems: 0, staleFixes: 0, staleGaps: 0, numerals: 0 }],
  });
  const [panel] = views(f.load());
  const held = panel.slice(panel.indexOf('quality-heldout')).split('Non-words accepted')[0];
  assert.doesNotMatch(held, /of which|of them names|stopped by a limit|nobody has confirmed|no longer match|left out/);
});

test('the Quality tab counts the words of each state and how they were counted', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  f.save(f.result());
  const [panel] = views(f.load());
  const cells = [...panel.matchAll(/<tr><td>([^<]+)<\/td><td>([^<]+)<\/td><td>([^<]+)<\/td><\/tr>/g)].map((m) => m.slice(1));
  assert.deepEqual(cells.slice(0, 5), [
    ['Parses', '729 (of which 31 only after a spelling fix)', '7 (of which 2 only after a spelling fix)'],
    ['Needs a stem', '90', '1'],
    ['Grammar gap', '11', '1'],
    ['Set aside', '56', '4'],
    ['Not judged yet', '170', '1'],
  ]);
  assert.match(panel, /Judgements: 12 by an agent, 3 by a named person\./);
  assert.match(panel, /A word not judged yet counts as a failure/);
  assert.match(panel, /A spelling fix is/);
  assert.match(panel, /5 listed stems were already in the grammar and not counted/);
  assert.match(panel, /2 listed stems left out: the class is not in this grammar/);
  assert.match(panel, /4 different words \(61 running\) in the first figure, 6 different words \(71 running\) in the second/);
  assert.match(panel, /3 confirmed fixes no longer match anything/);
  assert.match(panel, /2 grammar gaps no longer match a failing word/);
  assert.match(panel, /Also set aside by rule: 17 numerals or symbols/);
  assert.match(panel, /2 different words \(9 running\) stopped by a limit, counted as not judged/);
  assert.match(panel, /Measured 2000-01-02 on grammar version [0-9a-f]{12} \(a digest of its project files\) with PanGloss 1\.2\.3\./);
});

test('the page says who judged and what a second judge checked, from the data', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  const result = f.result();
  const check = { by: 'agent', sample: 160, agreed: 142, blind: false, corrected: 25,
    listsRead: ['added stems', 'set-aside words', 'grammar gaps'] };
  const show = (judges, crossCheck) => {
    f.addHeldOut({ crossCheck });
    f.save({ ...f.result(), heldOut: [{ ...result.heldOut[0], judges }] });
    return views(f.load())[0];
  };
  const agent = { agent: 4, person: 0 };
  let panel = show(agent, check);
  assert.match(panel, /<strong>Judged by an AI agent, not by a person\. A second agent checked a sample\.<\/strong>/);
  assert.match(panel, /A second agent, who saw the first one’s answers, checked a sample of 160 words and agreed on 142\. It also read through the lists of added stems, set-aside words and grammar gaps\. 25 words were then corrected\. Words that parse were not checked\./);
  panel = show(agent, { ...check, agreed: 160, corrected: 0, listsRead: ['added stems', 'set-aside words'] });
  assert.match(panel, /agreed on all 160\. It also read through the lists of added stems and set-aside words\. Words that parse/);
  panel = show(agent, undefined);
  assert.match(panel, /<strong>Judged by an AI agent, not by a person\.<\/strong>/);
  assert.doesNotMatch(panel, /second agent|sample/);
  assert.match(show({ agent: 0, person: 2 }, undefined), /Judged by a named person\./);
  assert.match(show({ agent: 0, person: 0 }, undefined), /Nothing in this set has been judged yet\./);
});

test('each text of a set is listed with its author, link and own licence, folded', (t) => {
  const f = fixture(t);
  const text = (n, author, licence) => ({
    title: `Article ${n}`, author, publisher: 'The Paper', url: `https://example.org/${n}`,
    licence, licenceUrl: `https://example.org/licence/${licence.replaceAll(' ', '-')}`,
  });
  f.addHeldOut({
    attribution: 'Prose extracted from the articles.',
    texts: [text(1, 'Ada', 'CC BY-SA 4.0'), text(2, 'The Paper', 'Public domain')],
  });
  f.save(f.result());
  const [panel, card] = views(f.load());
  assert.match(panel, /<details><summary>2 articles: title, author and licence<\/summary><p>Text h\. Prose extracted/);
  assert.equal(panel.match(/<li>/g).length, 2);
  assert.match(panel, /Article 1<\/a>\. Ada, The Paper\. <a [^>]*licence\/CC-BY-SA-4\.0[^>]*>CC BY-SA 4\.0<\/a>/);
  assert.match(panel, /Article 2<\/a>\. The Paper\. <a [^>]*>Public domain<\/a>/);
  assert.equal(panel.match(/Prose extracted/g).length, 1);
  assert.doesNotMatch(card, /<li>|Article 1|Prose extracted/);
});

test('a held-out set states its real relation to the grammar', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  f.save(f.result());
  const [panel] = views(f.load([{ url: 'https://example.org/h/', use: 'consulted' }]));
  assert.match(panel.slice(panel.indexOf('quality-heldout')), /Relation to the grammar: consulted while building the grammar\./);
});

test('a held-out set that could not be measured says why and costs no other figure', (t) => {
  const f = fixture(t);
  f.save(f.result());
  const plain = views(f.load());
  f.addHeldOut();
  f.save({ ...f.result(), heldOut: [{ id: 'h', notMeasured: 'PanGloss cannot use 2 added stems (invalidShape 2)' }] });
  const [panel, card] = views(f.load());
  for (const html of [panel, card]) {
    const held = html.slice(html.indexOf('quality-heldout'));
    assert.match(held, /Not measured for this build: PanGloss cannot use 2 added stems \(invalidShape 2\)\./);
    assert.doesNotMatch(held.split('Coverage, not accuracy. The grade')[0], /<strong>\d/);
  }
  assert.ok(panel.includes(plain[0].split('class="quality-figure"')[1].split('</div></div>')[0]));
  assert.match(card, /New Testament: <strong>90\.0%<\/strong>/);
});

test('a held-out set changes no other figure, and without one nothing is said of it', (t) => {
  const f = fixture(t);
  f.save(f.result());
  const plain = views(f.load());
  for (const html of plain) assert.doesNotMatch(html, /held-out set|added stems|quality-heldout/i);
  f.addHeldOut();
  f.save(f.result());
  const [panel, card] = views(f.load());
  const figures = (html) => html.split('<div class="quality-figure">').slice(1, 3).map((x) => x.split('</div></div>')[0]);
  assert.deepEqual(figures(panel), figures(plain[0]));
  assert.ok(card.startsWith(plain[1].replace(/<\/div>$/, '')));
  assert.doesNotMatch(panel, /<td><a [^>]*>Text h/);
});

test('a set without figures of its own reads being measured and costs no other figure', (t) => {
  const f = fixture(t);
  f.addHeldOut();
  const { heldOut, ...rest } = f.result();
  for (const held of [undefined, [{ ...heldOut[0], states: null }], []]) {
    f.save({ ...rest, ...(held ? { heldOut: held } : {}) });
    const [panel, card] = views(f.load());
    for (const html of [panel, card]) {
      const part = html.slice(html.indexOf('quality-heldout'));
      assert.match(part, /These figures are being measured\./);
      assert.doesNotMatch(part.split('Coverage, not accuracy. The grade')[0], /<strong>\d/);
    }
    assert.match(card, /New Testament: <strong>90\.0%<\/strong>/);
  }
});

test('the Pages workflow measures every published grammar', () => {
  const workflow = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8');
  const listed = workflow.match(/lang: \[(.*)\]/)[1].split(',').map((s) => s.trim());
  const grammarsDir = path.join(REPO_ROOT, 'grammars');
  const grammars = fs
    .readdirSync(grammarsDir)
    .filter((n) => !n.startsWith('_'))
    .filter((n) => {
      const sp = path.join(grammarsDir, n, 'SOURCES.yaml');
      return !fs.existsSync(sp) || yaml.load(fs.readFileSync(sp, 'utf8'))?.published !== false;
    });
  assert.deepEqual(listed.sort(), grammars.sort());
});

test('a failed measurement warns and never blocks the deploy', () => {
  const { jobs } = yaml.load(fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8'));
  assert.equal(jobs.quality['continue-on-error'], true);
  assert.equal(jobs.quality.strategy['fail-fast'], false);
  assert.equal(jobs.build.needs, 'quality');
  assert.equal(jobs.build.if, '${{ !cancelled() }}');
  assert.equal(
    jobs.deploy.if,
    "${{ !cancelled() && needs.build.result == 'success' && (needs.walkthroughs.result == 'success' || (inputs.publish_without_walkthroughs == true && needs.walkthroughs.result == 'skipped')) }}",
  );
  const download = jobs.build.steps.find((s) => s.uses?.startsWith('actions/download-artifact'));
  assert.equal(download['continue-on-error'], true);
  const warning = jobs.quality.steps.find((s) => s.run?.includes('::warning'));
  assert.equal(warning.if, 'failure() || cancelled()');
});

test('the held-out job checks the binary and keeps only decided results', () => {
  const { jobs } = yaml.load(fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8'));
  const steps = jobs.quality.steps;
  const script = steps.find((s) => s.name === 'Measure').run;
  const check = script.indexOf('echo "${PANGLOSS_CLI_SHA256}  .bin/pangloss" | sha256sum --check --strict -');
  assert.ok(check >= 0 && check < script.indexOf('chmod +x'));
  const restore = steps.find((s) => s.uses?.startsWith('actions/cache/restore'));
  assert.match(restore.with.key, /steps\.key\.outputs\.key.*env\.PANGLOSS_CLI_SHA256/);
  assert.match(steps.find((s) => s.id === 'keep').run, /quality\.py cacheable/);
  assert.match(steps.find((s) => s.uses?.startsWith('actions/cache/save')).if, /steps\.keep\.outcome == 'success'/);
  assert.ok(!steps.some((s) => /^actions\/cache@/.test(s.uses || '')));
});

test('publishing without the walkthroughs is off unless a person asks for it', () => {
  const read = (name) => yaml.load(fs.readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8'));
  const { inputs } = read('pages.yml').on.workflow_dispatch;
  assert.equal(inputs.publish_without_walkthroughs.default, false);
  assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/held-out.yml'), 'utf8'), /publish_without_walkthroughs/);
});

test('invented figures are measured by nobody and published by nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invented-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const langs = inventQuality(dir, { version: 'v1.2.3' });
  assert.ok(langs.length);
  assert.ok(!langs.includes('ceb'), 'must not invent quality for unpublished grammar ceb');
  const publishedWithCorpora = ['isl', 'swh', 'tam', 'tur'];
  assert.equal(publishedWithCorpora.filter((l) => !langs.includes(l)).length, 1, 'one published grammar should stay unmeasured');
  for (const lang of langs) {
    const load = (invented) =>
      loadQuality({ root: REPO_ROOT, grammarsDir: path.join(REPO_ROOT, 'grammars'), lang, sources: {}, version: 'v1.2.3', resultsDir: dir, invented });
    const walked = load(true);
    assert.ok(walked.data, `${lang}: ${walked.reason}`);
    assert.match(renderQualityPanel(walked), /quality-main/);
    assert.ok(walked.heldOut.every((set) => set.result), `${lang}: a held-out set has no invented figures`);
    const published = load(false);
    assert.equal(published.data, null);
    assert.ok(published.heldOut.every((set) => !set.result));
  }
  assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8'), /invented/);
});
