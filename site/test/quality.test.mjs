import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

test('relation comes from the use SOURCES.yaml records', () => {
  const corpora = [
    { id: 'old', sourceMatch: ['example.org/old/'] },
    { id: 'new', sourceMatch: ['example.org/new/'], revisionOf: 'old' },
  ];
  const sources = (...list) => ({ sources: list });
  const copied = { url: 'https://example.org/old/x', use: 'copied' };
  const heldOut = { url: 'https://example.org/new/x', use: 'consulted', name: 'A text, held-out evaluation only' };
  assert.equal(relationOf(corpora[0], sources(copied), corpora), 'built');
  assert.equal(relationOf(corpora[1], sources(copied, heldOut), corpora), 'built-revision');
  assert.equal(relationOf(corpora[1], sources(heldOut), corpora), 'independent');
  assert.equal(relationOf(corpora[0], sources({ ...copied, use: 'consulted' }), corpora), 'consulted');
  assert.equal(relationOf(corpora[0], sources(), corpora), 'unknown');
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
    id, group, lang: 'xx', title: `Text ${id}`, attribution: 'Someone.', licence: 'CC-BY-SA-4.0',
    licenceUrl: 'https://example.org/l', sourceMatch: [`example.org/${id}/`],
  });
  write('quality/corpora.json', JSON.stringify({ corpora: [corpus('b', 'other'), corpus('a', 'nt')] }));
  write('quality/wordlists/a.tsv.gz', 'a');
  write('quality/wordlists/b.tsv.gz', 'b');
  write('grammars/xx/project/xx.fwdata', 'grammar');
  write('grammars/xx/project/Store/xx.ldml', 'ldml');
  fs.mkdirSync(path.join(root, 'tools'));
  fs.copyFileSync(path.join(REPO_ROOT, 'tools', 'quality.py'), path.join(root, 'tools', 'quality.py'));
  const result = () => ({
    schema: 1,
    language: 'xx',
    date: '2000-01-02',
    inputs: inputsOf(root, 'xx', 'v1.2.3'),
    sources: [{ id: 'a', group: 'nt', ...row(9) }, { id: 'b', group: 'other', ...row(9) }],
    groups: { nt: row(9), other: row(9) },
    nonWords: { accepted: 1, total: 8 },
  });
  const load = () =>
    loadQuality({
      root,
      grammarsDir: path.join(root, 'grammars'),
      lang: 'xx',
      sources: { sources: [{ url: 'https://example.org/a/', use: 'copied' }] },
      version: 'v1.2.3',
      resultsDir: path.join(root, 'results'),
    });
  const save = (data) => write('results/quality-xx.json', typeof data === 'string' ? data : JSON.stringify(data));
  return { root, write, result, load, save };
}

test('the site and the script hash the inputs alike', (t) => {
  const { root } = fixture(t);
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
]) {
  test(`a result made before the ${what} changed is not shown`, (t) => {
    const f = fixture(t);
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
});

test('the Pages workflow measures every grammar', () => {
  const workflow = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8');
  const listed = workflow.match(/lang: \[(.*)\]/)[1].split(',').map((s) => s.trim());
  const grammars = fs
    .readdirSync(path.join(REPO_ROOT, 'grammars'))
    .filter((n) => !n.startsWith('_'));
  assert.deepEqual(listed.sort(), grammars.sort());
});
