import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  SPELLER_SCHEMA,
  SPELLER_SCHEMA_V1,
  readContextualBench,
  readSpellerBench,
  renderSpellerPanel,
  renderSpellerScoreboard,
} from '../lib/speller-bench.mjs';
import { renderQualityPanel } from '../lib/quality.mjs';
import { renderHome } from '../lib/home.mjs';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SITE_DIR, '..');

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  return file;
}

function makeTempDir(t, prefix = 'speller-bench-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sampleBench(overrides = {}) {
  return {
    schema: SPELLER_SCHEMA,
    lang: 'swh',
    grammar_sha256: 'a'.repeat(64),
    pangloss_version: 'v0.58.0',
    incumbent: {
      kind: 'hunspell',
      name: 'LibreOffice Hunspell sw_TZ',
      version: '2025.01',
      licence: 'LGPL-3.0',
      sourceUrl: 'https://example.org/sw_tz',
      sourceSha256: 'b'.repeat(64),
    },
    corpus: {
      id: 'swh-news',
      name: 'Swahili Held-Out News',
      licence: 'CC-BY-SA-4.0',
      url: 'https://example.org/swh-news',
      relation: 'independent',
    },
    suggest_budget_ms: 250,
    max_candidates: 200,
    max_edits: 2,
    top_k: 5,
    coverage: {
      pangloss: { type_pct: 84.2, token_pct: 93.7, false_accept_pct: 2.4 },
      incumbent: { type_pct: 71.5, token_pct: 82.1, false_accept_pct: 3.1 },
    },
    suggest: {
      tier0: {
        pangloss: { top1_pct: 92.0, top5_pct: 97.5, p50_ms: 3.2, p95_ms: 11.4, complete_pct: 100.0 },
        incumbent: { top1_pct: 80.0, top5_pct: 89.0, p50_ms: 4.1, p95_ms: 15.0, complete_pct: 100.0 },
      },
      d1_kbd: {
        pangloss: { top1_pct: 78.4, top5_pct: 91.2, p50_ms: 18.0, p95_ms: 64.5, complete_pct: 99.2 },
        incumbent: { top1_pct: 66.1, top5_pct: 81.3, p50_ms: 12.0, p95_ms: 42.0, complete_pct: 100.0 },
      },
      d1_rand: {
        pangloss: { top1_pct: 70.0, top5_pct: 86.0, p50_ms: 21.0, p95_ms: 78.0, complete_pct: 98.5 },
        incumbent: { top1_pct: 59.5, top5_pct: 76.0, p50_ms: 13.0, p95_ms: 45.0, complete_pct: 100.0 },
      },
      d2: {
        pangloss: { top1_pct: 48.0, top5_pct: 68.5, p50_ms: 62.0, p95_ms: 190.0, complete_pct: 84.0 },
        incumbent: { top1_pct: 31.0, top5_pct: 49.0, p50_ms: 48.0, p95_ms: 140.0, complete_pct: 96.0 },
      },
      rare_inflected_d1: {
        pangloss: { top1_pct: 61.0, top5_pct: 79.0, p50_ms: 24.0, p95_ms: 88.0, complete_pct: 97.0 },
        incumbent: { top1_pct: 0.0, top5_pct: 0.0, p50_ms: 9.0, p95_ms: 21.0, complete_pct: 100.0 },
      },
    },
    fuzz: { n: 10000, crashes: 0, timeouts: 0, max_ms: 42.5 },
    ...overrides,
  };
}

test('readSpellerBench accepts valid Hunspell and incumbent:null fixtures', (t) => {
  const dir = makeTempDir(t);
  const swhFile = writeJson(path.join(dir, 'swh.json'), sampleBench());
  const swh = readSpellerBench(swhFile, 'swh', {
    expectedGrammarSha: 'a'.repeat(64),
    expectedPanglossVersion: 'pangloss/0.58.0',
  });
  assert.ok(swh.data, swh.reason);
  assert.equal(swh.data.incumbent.name, 'LibreOffice Hunspell sw_TZ');

  const cebFile = writeJson(
    path.join(dir, 'ceb.json'),
    sampleBench({
      lang: 'ceb',
      incumbent: null,
      coverage: { pangloss: { type_pct: 90.0, token_pct: 96.9 } },
      suggest: {
        d1_kbd: {
          pangloss: { top1_pct: 72.0, top5_pct: 88.0, p50_ms: 25.0, p95_ms: 90.0, complete_pct: 95.0 },
        },
      },
    }),
  );
  const ceb = readSpellerBench(cebFile, 'ceb');
  assert.ok(ceb.data, ceb.reason);
  assert.equal(ceb.data.incumbent, null);

  const cebHtml = renderSpellerPanel(ceb.data, 'Cebuano');
  assert.match(cebHtml, /No maintained Hunspell dictionary/);
});

test('readSpellerBench validates schema, lang, required fields, and optional blocks', (t) => {
  const dir = makeTempDir(t);
  assert.match(readSpellerBench(path.join(dir, 'missing.json'), 'swh').reason, /no speller/);

  const badJson = path.join(dir, 'bad.json');
  fs.writeFileSync(badJson, '{not json');
  assert.match(readSpellerBench(badJson, 'swh').reason, /not JSON/);

  const cases = [
    ['wrong schema', sampleBench({ schema: 'other/1' }), /schema/],
    ['wrong lang', sampleBench({ lang: 'tur' }), /tur/],
    ['missing coverage', sampleBench({ coverage: {} }), /coverage/],
    ['out-of-range pct', sampleBench({ coverage: { pangloss: { type_pct: 101, token_pct: 90 } } }), /coverage/],
    ['bad incumbent', sampleBench({ incumbent: { name: 'Incomplete' } }), /incumbent/],
    ['missing corpus', sampleBench({ corpus: null }), /corpus/],
    ['bad budget', sampleBench({ suggest_budget_ms: 0 }), /suggest_budget_ms/],
    ['bad max_candidates', sampleBench({ max_candidates: -1 }), /max_candidates/],
    ['bad max_edits', sampleBench({ max_edits: 1.5 }), /max_edits/],
    ['bad top_k', sampleBench({ top_k: 0 }), /top_k/],
    ['bad suggest tier', sampleBench({ suggest: { tier0: { pangloss: { top1_pct: 120 } } } }), /suggest tier tier0/],
    ['bad fuzz', sampleBench({ fuzz: { n: 10, crashes: -1, timeouts: 0, max_ms: 5 } }), /fuzz/],
  ];
  for (const [label, payload, re] of cases) {
    const f = writeJson(path.join(dir, `${label.replace(/\W+/g, '-')}.json`), payload);
    const res = readSpellerBench(f, 'swh');
    assert.equal(res.data, undefined, `${label} should fail`);
    assert.match(res.reason, re, `${label}: unexpected reason "${res.reason}"`);
  }
});

test('readSpellerBench recursively rejects local filesystem paths', (t) => {
  const dir = makeTempDir(t);
  const paths = [
    '/tmp/secret.txt',
    '/home/alice/project',
    '/Users/bob/dict.dic',
    '/users/bob/dict.dic',
    '/var/log/bench.log',
    '/etc/passwd',
    '/mnt/c/Users/alice/work',
    '~/work/grammar',
    'C:\\Users\\alice\\grammar',
    'C:\\\\Users\\\\alice\\\\grammar',
    'C:/Users/alice/grammar',
    'Built from /home/alice/tur.fwdata',
    'file:///home/alice/dict.dic',
    'FILE:///C:/Users/alice/dict.dic',
    'silfw://localhost/proj',
    'SILFW://localhost/proj',
    'path=/var/log/bench.log',
    'dir=~/work/grammar',
    '(/tmp/secret.txt)',
    '[/etc/passwd]',
  ];
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const data = sampleBench({
      notes: { nested: [1, { path: p }] },
    });
    const f = writeJson(path.join(dir, `path-${i}.json`), data);
    const res = readSpellerBench(f, 'swh');
    assert.equal(res.data, undefined, `should reject ${p}`);
    assert.match(res.reason, /local filesystem path/i);
  }

  // Keys containing local paths must also be rejected.
  const keyPayloads = [
    { '/home/alice/secret': 'ok' },
    { 'file:///tmp/x': 1 },
    { 'C:/Users/alice': true },
    { 'silfw://localhost/proj': true },
  ];
  for (let i = 0; i < keyPayloads.length; i++) {
    const f = writeJson(path.join(dir, `path-key-${i}.json`), sampleBench({ notes: keyPayloads[i] }));
    const res = readSpellerBench(f, 'swh');
    assert.equal(res.data, undefined, `should reject key in ${JSON.stringify(keyPayloads[i])}`);
    assert.match(res.reason, /local filesystem path/i);
  }

  // Valid https:// URLs containing path-like segments and SPDX IDs must be allowed.
  const allowed = sampleBench({
    incumbent: {
      kind: 'hunspell',
      name: 'Example Dict',
      version: '1.0',
      licence: 'LGPL-3.0-or-later',
      sourceUrl: 'https://example.org/home/alice/users/bob/tmp/var/etc/mnt/dict',
    },
    corpus: {
      id: 'ok',
      name: 'Ok Corpus',
      licence: 'CC-BY-SA-4.0',
      url: 'https://example.org/users/corp',
      relation: 'independent',
    },
    notes: {
      see: 'https://example.org/home/info',
      other: 'http://example.org/var/data',
    },
  });
  const okFile = writeJson(path.join(dir, 'allowed-urls.json'), allowed);
  const okRes = readSpellerBench(okFile, 'swh');
  assert.ok(okRes.data, `valid URLs should pass: ${okRes.reason}`);
});

test('readSpellerBench allows explicit null suggest tiers and validates false_accept bounds', (t) => {
  const dir = makeTempDir(t);
  const nullTierFile = writeJson(
    path.join(dir, 'tam-null-tier.json'),
    sampleBench({
      lang: 'tam',
      suggest: {
        tier0: null,
        d1_kbd: {
          pangloss: { top1_pct: 75.0, top5_pct: 89.0, p50_ms: 19.0, p95_ms: 70.0, complete_pct: 99.0 },
        },
        rare_inflected_d1: null,
      },
    }),
  );
  const nullTierRes = readSpellerBench(nullTierFile, 'tam');
  assert.ok(nullTierRes.data, nullTierRes.reason);
  const tamHtml = renderSpellerPanel(nullTierRes.data, 'Tamil');
  assert.doesNotMatch(tamHtml, /Diacritic \/ case/);
  assert.match(tamHtml, /1-edit keyboard typo/);
  assert.doesNotMatch(tamHtml, /Out-of-dictionary inflected forms/);

  const nullKbdScoreboard = renderSpellerScoreboard([
    {
      code: 'tam',
      name: 'Tamil',
      bench: sampleBench({ lang: 'tam', suggest: { d1_kbd: null } }),
    },
  ]);
  assert.match(nullKbdScoreboard, /<td>—<\/td>/);

  // Out-of-bounds neg_far_pct and false_accept must be rejected.
  const badCoverage = [
    { type_pct: 80, token_pct: 90, neg_far_pct: -0.1 },
    { type_pct: 80, token_pct: 90, neg_far_pct: 100.1 },
    { type_pct: 80, token_pct: 90, false_accept: -0.1 },
    { type_pct: 80, token_pct: 90, false_accept: 100.1 },
    { type_pct: 80, token_pct: 90, false_accept: 250 },
  ];
  for (let i = 0; i < badCoverage.length; i++) {
    const f = writeJson(
      path.join(dir, `bad-far-${i}.json`),
      sampleBench({ coverage: { pangloss: badCoverage[i] } }),
    );
    const res = readSpellerBench(f, 'swh');
    assert.equal(res.data, undefined, `should reject ${JSON.stringify(badCoverage[i])}`);
    assert.match(res.reason, /coverage/);
  }

  // Valid numeric false_accept keeps percentage semantics without flipping at 1.
  for (const [val, expected] of [
    [0, '0.0%'],
    [0.9, '0.9%'],
    [1.0, '1.0%'],
    [1.1, '1.1%'],
    [100, '100.0%'],
  ]) {
    const f = writeJson(
      path.join(dir, `far-${val}.json`),
      sampleBench({ coverage: { pangloss: { type_pct: 80, token_pct: 90, false_accept: val } } }),
    );
    const res = readSpellerBench(f, 'swh');
    assert.ok(res.data, `false_accept=${val} should be valid: ${res.reason}`);
    const html = renderSpellerPanel(res.data, 'Swahili');
    assert.match(html, new RegExp(`<th scope="row">False-accept rate</th><td>${expected.replace('.', '\\.')}</td>`));
  }

  const negFarFile = writeJson(
    path.join(dir, 'neg-far.json'),
    sampleBench({ coverage: { pangloss: { type_pct: 80, token_pct: 90, neg_far_pct: 3.4 } } }),
  );
  const negFarRes = readSpellerBench(negFarFile, 'swh');
  assert.ok(negFarRes.data, negFarRes.reason);
  assert.match(renderSpellerPanel(negFarRes.data, 'Swahili'), /<td>3\.4%<\/td>/);
});

test('renderSpellerPanel and scoreboard render non-http URLs as plain escaped text', () => {
  for (const badUrl of ['javascript:alert(1)', 'ftp://example.org/dict', 'data:text/html,x', '', '   ']) {
    const bench = sampleBench({
      incumbent: {
        kind: 'hunspell',
        name: 'Dict <A&B>',
        version: '1.0',
        licence: 'MIT',
        sourceUrl: badUrl,
      },
      corpus: {
        id: 'c',
        name: 'Corpus <C&D>',
        licence: 'CC-BY-4.0',
        url: badUrl,
        relation: 'independent',
      },
    });
    const panel = renderSpellerPanel(bench, 'Swahili');
    assert.doesNotMatch(panel, /href="#"/, `panel must not emit dead # link for "${badUrl}"`);
    assert.doesNotMatch(panel, /<a\b/, `panel must not emit link for "${badUrl}"`);
    assert.match(panel, /Dict &lt;A&amp;B&gt;/);
    assert.match(panel, /Corpus &lt;C&amp;D&gt;/);

    const board = renderSpellerScoreboard([{ code: 'swh', name: 'Swahili', bench }]);
    assert.doesNotMatch(board, /href="#"/, `scoreboard must not emit dead # link for "${badUrl}"`);
    assert.match(board, /Dict &lt;A&amp;B&gt;/);
  }

  const httpBench = sampleBench({
    incumbent: {
      kind: 'hunspell',
      name: 'HTTP Dict',
      version: '1.0',
      licence: 'MIT',
      sourceUrl: 'http://example.org/dict',
    },
    corpus: {
      id: 'c',
      name: 'HTTPS Corpus',
      licence: 'CC-BY-4.0',
      url: 'https://example.org/corpus',
      relation: 'independent',
    },
  });
  const html = renderSpellerPanel(httpBench, 'Swahili');
  assert.match(html, /<a href="http:\/\/example\.org\/dict" target="_blank" rel="noopener noreferrer">HTTP Dict<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.org\/corpus" target="_blank" rel="noopener noreferrer">HTTPS Corpus<\/a>/);
});

test('readSpellerBench freshness checks normalize version prefixes and honor allowUnmatched', (t) => {
  const dir = makeTempDir(t);
  const f = writeJson(path.join(dir, 'swh.json'), sampleBench({ pangloss_version: 'pangloss/v0.58.0' }));

  for (const v of ['0.58.0', 'v0.58.0', 'pangloss/0.58.0', 'pangloss/v0.58.0']) {
    const ok = readSpellerBench(f, 'swh', {
      expectedGrammarSha: 'a'.repeat(64),
      expectedPanglossVersion: v,
    });
    assert.ok(ok.data, `version ${v} should match`);
  }

  assert.match(
    readSpellerBench(f, 'swh', { expectedGrammarSha: 'c'.repeat(64) }).reason,
    /grammar SHA mismatch/,
  );
  assert.match(
    readSpellerBench(f, 'swh', { expectedPanglossVersion: 'v0.59.0' }).reason,
    /version mismatch/,
  );
  assert.ok(
    readSpellerBench(f, 'swh', {
      expectedGrammarSha: 'c'.repeat(64),
      expectedPanglossVersion: 'v0.59.0',
      allowUnmatched: true,
    }).data,
  );
});

test('renderSpellerPanel enforces honesty rules and provenance display', () => {
  const indepHtml = renderSpellerPanel(sampleBench(), 'Swahili');
  assert.match(indepHtml, /LibreOffice Hunspell sw_TZ/);
  assert.match(indepHtml, /LGPL-3\.0/);
  assert.match(indepHtml, /84\.2%/);
  assert.match(indepHtml, /93\.7%/);
  assert.match(indepHtml, /False-accept rate/);
  assert.match(indepHtml, /Diacritic \/ case/);
  assert.match(indepHtml, /1-edit keyboard typo/);
  assert.match(indepHtml, /1-edit random typo/);
  assert.match(indepHtml, /2-edit typo/);
  assert.match(indepHtml, /Fuzzing safety/);
  assert.match(indepHtml, /10,000 inputs/);
  assert.match(indepHtml, /0 crashes/);
  assert.match(indepHtml, /0 timeouts/);
  assert.match(indepHtml, /42\.5 ms/);
  assert.match(indepHtml, /Swahili Held-Out News/);
  assert.match(indepHtml, /CC-BY-SA-4\.0/);
  assert.match(indepHtml, /relation: independent/);
  assert.match(indepHtml, /suggest_budget_ms=250/);

  // rare_inflected_d1 must be outside the headline suggest table.
  const headlineEnd = indepHtml.indexOf('</table></div>', indepHtml.indexOf('Suggestion recall'));
  const rareIdx = indepHtml.indexOf('Out-of-dictionary inflected forms (absent from incumbent dictionary)');
  assert.ok(headlineEnd > 0 && rareIdx > headlineEnd, 'rare_inflected_d1 must stay separate from headline table');

  // relation: built must withhold head-to-head false-accept rate.
  const builtHtml = renderSpellerPanel(
    sampleBench({
      corpus: { id: 'nt', name: 'Built NT', licence: 'CC-BY-4.0', relation: 'built' },
    }),
    'Swahili',
  );
  assert.doesNotMatch(builtHtml, /<th scope="row">False-accept rate<\/th>/);
  assert.match(builtHtml, /relation: built/);

  // Omitted tier (e.g. tam without tier0) is cleanly skipped.
  const tamBench = sampleBench({
    lang: 'tam',
    suggest: {
      d1_kbd: {
        pangloss: { top1_pct: 75.0, top5_pct: 89.0, p50_ms: 19.0, p95_ms: 70.0, complete_pct: 99.0 },
      },
    },
  });
  const tamHtml = renderSpellerPanel(tamBench, 'Tamil');
  assert.doesNotMatch(tamHtml, /Diacritic \/ case/);
  assert.match(tamHtml, /1-edit keyboard typo/);
});

test('renderSpellerScoreboard returns empty when absent and renders valid home section when present', () => {
  assert.equal(renderSpellerScoreboard([]), '');
  assert.equal(renderSpellerScoreboard([{ code: 'swh', name: 'Swahili', bench: null }]), '');

  const homeSrc = fs.readFileSync(path.join(SITE_DIR, 'content/home.md'), 'utf8');
  const emptyHome = renderHome(homeSrc, { grammarCount: 1, cardsHtml: '<article class="grammar-card"></article>', spellerEntries: [] });
  assert.doesNotMatch(emptyHome.main, /speller-benchmarks/);

  const populatedHome = renderHome(homeSrc, {
    grammarCount: 2,
    cardsHtml: '<article class="grammar-card"></article>',
    spellerEntries: [
      { code: 'swh', name: 'Swahili', bench: sampleBench() },
      { code: 'ceb', name: 'Cebuano', bench: sampleBench({ lang: 'ceb', incumbent: null }) },
    ],
  });
  assert.match(populatedHome.main, /id="speller-benchmarks"/);
  assert.match(populatedHome.main, /aria-labelledby="speller-benchmarks-heading"/);
  assert.match(populatedHome.main, /<h2 id="speller-benchmarks-heading">/);
  assert.match(populatedHome.main, /LibreOffice Hunspell sw_TZ/);
  assert.match(populatedHome.main, /No maintained Hunspell dictionary/);
  const scoreboardSection = populatedHome.main.slice(populatedHome.main.indexOf('id="speller-benchmarks"'));
  const scoreboardTbody = scoreboardSection.slice(scoreboardSection.indexOf('<tbody>'), scoreboardSection.indexOf('</tbody>'));
  assert.doesNotMatch(scoreboardTbody, /Out-of-dictionary inflected forms|61\.0%|79\.0%/);
  assert.doesNotMatch(scoreboardTbody, /False-accept rate|2\.4%|3\.1%/);

  // Quality panel integration with and without spellerBench.
  const withoutBench = renderQualityPanel({ data: null, rows: [], heldOut: [], notes: [] });
  assert.doesNotMatch(withoutBench, /speller-panel/);
  const withBench = renderQualityPanel({ data: null, rows: [], heldOut: [], notes: [] }, { spellerBench: sampleBench(), langName: 'Swahili' });
  assert.match(withBench, /speller-panel/);
});

test('build.mjs copies cost-table.json, sets data-has-cost-table, and renders speller benchmark', (t) => {
  const tmp = makeTempDir(t, 'site-speller-build-');
  const grammars = path.join(tmp, 'grammars');
  const packs = path.join(tmp, 'packs');
  const speller = path.join(tmp, 'speller');
  const out = path.join(tmp, 'out');
  fs.cpSync(path.join(SITE_DIR, 'test/fixtures/issues-grammar'), grammars, { recursive: true });
  writeJson(path.join(packs, 'zzz.cost-table.json'), {
    schema: 'pangloss.costTable/1',
    source: 'cldr:tr-t-k0-windows',
    defaultCosts: { sub: 1, ins: 1, del: 1, trans: 0.8 },
  });
  writeJson(path.join(speller, 'zzz.json'), sampleBench({ lang: 'zzz' }));

  execFileSync(
    process.execPath,
    [
      path.join(SITE_DIR, 'build.mjs'),
      '--out', out,
      '--grammars', grammars,
      '--packs', packs,
      '--wasm', path.join(tmp, 'no-wasm'),
      '--speller', speller,
      '--snapshots', path.join(SITE_DIR, 'test/fixtures/issues-snapshots'),
    ],
    { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' },
  );

  assert.ok(fs.existsSync(path.join(out, 'packs', 'zzz.cost-table.json')));
  const langHtml = fs.readFileSync(path.join(out, 'zzz', 'index.html'), 'utf8');
  assert.match(langHtml, /data-has-cost-table="true"/);
  assert.match(langHtml, /speller-panel/);
  assert.match(langHtml, /LibreOffice Hunspell sw_TZ/);

  const homeHtml = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(homeHtml, /id="speller-benchmarks"/);
  assert.match(homeHtml, /href="zzz\/#quality"/);
});

async function createWorkerHarness({ fetchImpl, onCall }) {
  const workerSrc = fs.readFileSync(path.join(SITE_DIR, 'assets/pangloss-worker.js'), 'utf8');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-worker-test-'));
  // Copy sibling imports referenced by pangloss-worker.js so dynamic import resolves cleanly.
  for (const name of ['card-core.js', 'spell-check.js', 'pangloss-worker.js']) {
    fs.copyFileSync(path.join(SITE_DIR, 'assets', name), path.join(tmpDir, name));
  }
  const fakeWasmUrl = path.join(tmpDir, 'fake-wasm.mjs');
  fs.writeFileSync(
    fakeWasmUrl,
    `export default async function init() {}
     export class PanGlossSessionBuilder {
       addPack() { return this; }
       build() {
         return {
           ready: () => JSON.stringify({ engine: { version: '0.58.0' } }),
           call: (raw) => JSON.stringify(globalThis.__testOnCall(JSON.parse(raw))),
           free: () => {},
         };
       }
     }`,
    'utf8',
  );
  // Ensure workerSrc exists in tmpDir and load it with a fresh query string to avoid ESM cache reuse.
  assert.ok(workerSrc.includes('fetchCostTable'));
  const listeners = [];
  const posted = [];
  const prevSelf = globalThis.self;
  const prevFetch = globalThis.fetch;
  const prevOnCall = globalThis.__testOnCall;
  globalThis.self = {
    addEventListener(type, fn) {
      if (type === 'message') listeners.push(fn);
    },
    postMessage(msg) {
      posted.push(msg);
    },
  };
  globalThis.fetch = fetchImpl;
  globalThis.__testOnCall = onCall;

  const workerUrl = `file://${path.join(tmpDir, 'pangloss-worker.js')}?t=${Date.now()}-${Math.random()}`;
  await import(workerUrl);

  const send = (data) => Promise.all(listeners.map((fn) => fn({ data })));
  const cleanup = () => {
    globalThis.self = prevSelf;
    globalThis.fetch = prevFetch;
    globalThis.__testOnCall = prevOnCall;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { send, posted, wasmUrl: `file://${fakeWasmUrl}`, cleanup };
}

test('pangloss-worker.js loads costTable non-fatally and passes it to op:suggest', async () => {
  const ct = { schema: 'pangloss.costTable/1', source: 'cldr:tr-t-k0-windows' };
  const calls = [];
  const h = await createWorkerHarness({
    fetchImpl: async (url) => {
      if (String(url).endsWith('.cost-table.json')) {
        return { ok: true, json: async () => ct };
      }
      return {
        ok: true,
        headers: { get: () => '4' },
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      };
    },
    onCall: (req) => {
      calls.push(req);
      return { type: 'ok', suggestions: [] };
    },
  });
  try {
    await h.send({
      type: 'init',
      wasmUrl: h.wasmUrl,
      packUrl: 'https://example.invalid/tur.pgpack',
      costTableUrl: 'https://example.invalid/tur.cost-table.json',
      lang: 'tur',
    });
    assert.ok(h.posted.some((m) => m.type === 'ready'));
    await new Promise((r) => setImmediate(r));
    await h.send({ type: 'suggest', reqId: 1, word: 'evler', maxSuggestions: 5, maxEdits: 2 });
    const suggestCall = calls.find((c) => c.op === 'suggest');
    assert.deepEqual(suggestCall.costTable, ct);
  } finally {
    h.cleanup();
  }
});

test('pangloss-worker.js does not block init on missing or stalled costTableUrl', async () => {
  for (const mode of ['404', 'stalled']) {
    const calls = [];
    const h = await createWorkerHarness({
      fetchImpl: async (url) => {
        if (String(url).endsWith('.cost-table.json')) {
          if (mode === '404') return { ok: false, status: 404 };
          return new Promise(() => {}); // intentionally never resolves
        }
        return {
          ok: true,
          headers: { get: () => '4' },
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        };
      },
      onCall: (req) => {
        calls.push(req);
        return { type: 'ok', suggestions: [] };
      },
    });
    try {
      await h.send({
        type: 'init',
        wasmUrl: h.wasmUrl,
        packUrl: 'https://example.invalid/swh.pgpack',
        costTableUrl: 'https://example.invalid/swh.cost-table.json',
        lang: 'swh',
      });
      assert.ok(h.posted.some((m) => m.type === 'ready'), `${mode}: ready must still fire`);
      await h.send({ type: 'suggest', reqId: 2, word: 'nyumba', maxSuggestions: 5, maxEdits: 2 });
      const suggestCall = calls.find((c) => c.op === 'suggest');
      assert.equal('costTable' in suggestCall, false, `${mode}: suggest must omit costTable when unavailable`);
    } finally {
      h.cleanup();
    }
  }
});

test('pangloss-worker.js rejects costTable schema mismatch and clears on suggest error', async () => {
  // Mismatched or invalid JSON payloads must never be attached to op:suggest.
  for (const bad of [
    { schema: 'pangloss.costTable', schemaVersion: 1, source: 'cldr:tr-t-k0-windows' },
    { schema: 'other/1' },
    { error: 'not found' },
    [],
    null,
  ]) {
    const calls = [];
    const h = await createWorkerHarness({
      fetchImpl: async (url) => {
        if (String(url).endsWith('.cost-table.json')) {
          return { ok: true, json: async () => bad };
        }
        return {
          ok: true,
          headers: { get: () => '4' },
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        };
      },
      onCall: (req) => {
        calls.push(req);
        return { type: 'ok', suggestions: [] };
      },
    });
    try {
      await h.send({
        type: 'init',
        wasmUrl: h.wasmUrl,
        packUrl: 'https://example.invalid/tur.pgpack',
        costTableUrl: 'https://example.invalid/tur.cost-table.json',
        lang: 'tur',
      });
      await new Promise((r) => setImmediate(r));
      await h.send({ type: 'suggest', reqId: 1, word: 'evler', maxSuggestions: 5, maxEdits: 2 });
      const suggestCall = calls.find((c) => c.op === 'suggest');
      assert.equal('costTable' in suggestCall, false, `must reject costTable payload ${JSON.stringify(bad)}`);
    } finally {
      h.cleanup();
    }
  }

  // If op:suggest returns type:'error' when costTable is attached, clear and retry once without it.
  const ct = { schema: 'pangloss.costTable/1', source: 'cldr:tr-t-k0-windows' };
  const calls = [];
  const h = await createWorkerHarness({
    fetchImpl: async (url) => {
      if (String(url).endsWith('.cost-table.json')) {
        return { ok: true, json: async () => ct };
      }
      return {
        ok: true,
        headers: { get: () => '4' },
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      };
    },
    onCall: (req) => {
      calls.push(req);
      if (req.costTable) return { type: 'error', message: 'costTable schema mismatch' };
      return { type: 'ok', suggestions: [{ word: 'evler' }] };
    },
  });
  try {
    await h.send({
      type: 'init',
      wasmUrl: h.wasmUrl,
      packUrl: 'https://example.invalid/tur.pgpack',
      costTableUrl: 'https://example.invalid/tur.cost-table.json',
      lang: 'tur',
    });
    await new Promise((r) => setImmediate(r));
    await h.send({ type: 'suggest', reqId: 1, word: 'evlre', maxSuggestions: 5, maxEdits: 2 });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].costTable, ct);
    assert.equal('costTable' in calls[1], false);
    const res1 = h.posted.find((m) => m.type === 'suggest-result' && m.reqId === 1);
    assert.equal(res1.response.type, 'ok');
    assert.deepEqual(res1.response.suggestions, [{ word: 'evler' }]);

    // Subsequent suggest calls omit the cleared costTable.
    await h.send({ type: 'suggest', reqId: 2, word: 'evlre', maxSuggestions: 5, maxEdits: 2 });
    assert.equal(calls.length, 3);
    assert.equal('costTable' in calls[2], false);
  } finally {
    h.cleanup();
  }

  // If retry without costTable also returns type:'error', do not retry more than once.
  const errCalls = [];
  const h2 = await createWorkerHarness({
    fetchImpl: async (url) => {
      if (String(url).endsWith('.cost-table.json')) {
        return { ok: true, json: async () => ct };
      }
      return {
        ok: true,
        headers: { get: () => '4' },
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      };
    },
    onCall: (req) => {
      errCalls.push(req);
      return { type: 'error', message: 'still failing' };
    },
  });
  try {
    await h2.send({
      type: 'init',
      wasmUrl: h2.wasmUrl,
      packUrl: 'https://example.invalid/tur.pgpack',
      costTableUrl: 'https://example.invalid/tur.cost-table.json',
      lang: 'tur',
    });
    await new Promise((r) => setImmediate(r));
    await h2.send({ type: 'suggest', reqId: 9, word: 'evlre', maxSuggestions: 5, maxEdits: 2 });
    assert.equal(errCalls.length, 2);
    const res9 = h2.posted.find((m) => m.type === 'suggest-result' && m.reqId === 9);
    assert.equal(res9.response.type, 'error');
  } finally {
    h2.cleanup();
  }
});

test('build-site action builds keyboard cost tables and filters English fallback', () => {
  const actionPath = path.join(REPO_ROOT, '.github/actions/build-site/action.yml');
  const raw = fs.readFileSync(actionPath, 'utf8');
  const action = yaml.load(raw);
  const step = action.runs.steps.find((s) => /keyboard-cost-table/.test(s.run || ''));
  assert.ok(step, 'build-site action should run keyboard-cost-table');
  for (const mapping of ['tur) bcp47="tr"', 'tam) bcp47="ta"', 'sme) bcp47="se"', 'swh) bcp47="sw"', 'ceb) bcp47="ceb"', 'isl) bcp47="is"']) {
    assert.ok(step.run.includes(mapping), `missing mapping: ${mapping}`);
  }
  assert.match(step.run, /cldr:en-windows/);
  assert.match(step.run, /cldr:en-t-k0-windows/);
});

function sampleBenchV1(overrides = {}) {
  return {
    schema: SPELLER_SCHEMA_V1,
    schemaVersion: 1,
    lang: 'tr',
    seed: 42,
    maxCandidates: 20000,
    maxEdits: 2,
    topK: 5,
    suggestBudgetMs: 2000,
    sampleSize: 200,
    panglossVersion: '0.67.0',
    grammarSha: 'd'.repeat(64),
    incumbent: {
      kind: 'hunspell',
      name: 'tr_TR',
      version: 'unknown',
      licence: 'unknown',
      sourceUrl: null,
      sourceSha256: 'e'.repeat(64),
    },
    corpus: {
      id: 'tur',
      name: 'tur.tsv',
      licence: 'unknown',
      url: null,
      relation: 'consulted',
    },
    grammar: {
      coverage: { typePct: 99.9, tokenPct: 99.98 },
      far: null,
      suggest: {
        tier0_diacritic: { count: 100, top1Pct: 82.0, top5Pct: 94.0, completePct: 99.0, latencyP50Ms: 1.5, latencyP95Ms: 8.2 },
        tier0_case: { count: 100, top1Pct: 0.0, top5Pct: 0.0, completePct: 100.0, latencyP50Ms: 0.2, latencyP95Ms: 1.0 },
        d1_kbd_alpha: { count: 200, top1Pct: 76.0, top5Pct: 88.5, completePct: 60.0, latencyP50Ms: 3.1, latencyP95Ms: 22.0 },
        d1_rand: { count: 200, top1Pct: 26.5, top5Pct: 54.0, completePct: 52.0, latencyP50Ms: 3.9, latencyP95Ms: 34.9 },
        d2: { count: 200, top1Pct: 10.5, top5Pct: 22.5, completePct: 36.5, latencyP50Ms: 10.7, latencyP95Ms: 1159.6 },
        rare_inflected_d1: { count: 200, top1Pct: 90.0, top5Pct: 93.0, completePct: 84.5, latencyP50Ms: 6.9, latencyP95Ms: 70.5 },
      },
      fuzz: { cases: 16, crashes: 0, timeouts: 0, unexpectedAccepts: 0, maxMs: 6.7 },
    },
    incumbentResults: {
      coverage: { typePct: 93.78, tokenPct: 93.46 },
      far: null,
      suggest: {
        tier0_diacritic: { count: 100, top1Pct: 35.0, top5Pct: 50.0, completePct: 100.0, latencyP50Ms: 39.0, latencyP95Ms: 48.0 },
        d1_kbd_alpha: { count: 200, top1Pct: 24.5, top5Pct: 57.0, completePct: 100.0, latencyP50Ms: 38.0, latencyP95Ms: 44.1 },
      },
      fuzz: { cases: 16, crashes: 0, timeouts: 0, unexpectedAccepts: 1, maxMs: 0.01 },
    },
    ...overrides,
  };
}

test('readSpellerBench ingests PanGloss 0.67.0 camelCase schema, BCP-47 aliases, and rejects invalid v1 payloads', (t) => {
  const dir = makeTempDir(t);
  const f = writeJson(path.join(dir, 'tur.json'), sampleBenchV1());
  const ok = readSpellerBench(f, 'tur', {
    expectedGrammarSha: 'd'.repeat(64),
    expectedPanglossVersion: '0.67.0',
  });
  assert.ok(ok.data, ok.reason);
  assert.equal(ok.data.coverage.pangloss.type_pct, 99.9);
  assert.equal(ok.data.coverage.incumbent.token_pct, 93.46);
  assert.equal(ok.data.fuzz.n, 16);
  assert.equal(ok.data.fuzz.unexpected_accepts, 0);
  assert.equal(ok.data.suggest.d1_kbd_alpha.pangloss.top5_pct, 88.5);
  assert.equal(ok.data.suggest.d1_kbd_alpha.incumbent.top5_pct, 57.0);

  // Freshness mismatch marks mismatchKind: 'freshness' and still parses with allowUnmatched.
  const stale = readSpellerBench(f, 'tur', {
    expectedGrammarSha: 'f'.repeat(64),
    expectedPanglossVersion: '0.59.0',
  });
  assert.equal(stale.data, undefined);
  assert.equal(stale.mismatchKind, 'freshness');
  assert.equal(stale.mismatch.grammar, true);
  assert.equal(stale.mismatch.version, true);

  const allowed = readSpellerBench(f, 'tur', {
    expectedGrammarSha: 'f'.repeat(64),
    expectedPanglossVersion: '0.59.0',
    allowUnmatched: true,
  });
  assert.ok(allowed.data, allowed.reason);
  assert.equal(allowed.mismatch.grammar, true);
  assert.equal(allowed.mismatch.version, true);

  const html = renderSpellerPanel(allowed.data, 'Turkish', { snapshotMismatch: allowed.mismatch });
  assert.match(html, /Measured on a separate snapshot/);
  assert.match(html, /PanGloss 0\.67\.0/);
  assert.match(html, /PanGloss 0\.59\.0/);
  assert.match(html, /0 unexpected accepts/);
  assert.match(html, /unknown licence/);
  assert.doesNotMatch(html, /tr_TR unknown/);

  // Invalid schemaVersion and bad v1 fields fail cleanly.
  const badCases = [
    ['bad schemaVersion', sampleBenchV1({ schemaVersion: 2 }), /schemaVersion/],
    ['bad coverage', sampleBenchV1({ grammar: { coverage: { typePct: 120 } } }), /grammar\.coverage/],
    ['bad fuzz', sampleBenchV1({ grammar: { coverage: { typePct: 90 }, fuzz: { cases: -1, crashes: 0, timeouts: 0, maxMs: 1 } } }), /grammar\.fuzz/],
    ['wrong lang', sampleBenchV1({ lang: 'sw' }), /sw/],
  ];
  for (const [label, payload, re] of badCases) {
    const bf = writeJson(path.join(dir, `${label.replace(/\W+/g, '-')}.json`), payload);
    const res = readSpellerBench(bf, 'tur');
    assert.equal(res.data, undefined, `${label} should fail`);
    assert.match(res.reason, re);
  }
});

test('renderSpellerPanel supports tier0_diacritic, tier0_case, d1_kbd_alpha, and legacy tier0 footnote', () => {
  const splitHtml = renderSpellerPanel(readSpellerBenchFromObj(sampleBenchV1()), 'Turkish');
  assert.match(splitHtml, /Diacritic only/);
  assert.match(splitHtml, /Case only/);
  assert.match(splitHtml, /1-edit keyboard \(alpha\)/);
  assert.doesNotMatch(splitHtml, /accepts case-only variants as valid/);

  // Home scoreboard falls back to d1_kbd_alpha when d1_kbd is absent.
  const board = renderSpellerScoreboard([{ code: 'tur', name: 'Turkish', bench: readSpellerBenchFromObj(sampleBenchV1()) }]);
  assert.match(board, /88\.5% \(vs 57\.0%\)/);
  assert.match(board, /Measured on PanGloss 0\.67\.0\./);

  // Legacy combined tier0 shows plain-English footnote explaining case-only acceptance.
  const legacyHtml = renderSpellerPanel(sampleBench(), 'Swahili');
  assert.match(legacyHtml, /Diacritic \/ case/);
  assert.match(legacyHtml, /accepts case-only variants as valid with no suggestions needed/);

  // Empty tier0 (count: 0) omits both row and footnote.
  const emptyTier0 = sampleBenchV1({
    grammar: {
      coverage: { typePct: 75.3, tokenPct: 89.2 },
      far: null,
      suggest: {
        tier0: { count: 0, top1Pct: null, top5Pct: null, completePct: null, latencyP50Ms: 0, latencyP95Ms: 0 },
        d1_kbd: { count: 200, top1Pct: 81.5, top5Pct: 92.5, completePct: 76.0, latencyP50Ms: 134.1, latencyP95Ms: 1558.6 },
        rare_inflected_d1: { count: 0, top1Pct: null, top5Pct: null, completePct: null, latencyP50Ms: 0, latencyP95Ms: 0 },
      },
      fuzz: { cases: 16, crashes: 0, timeouts: 0, unexpectedAccepts: 0, maxMs: 0.7 },
    },
    incumbentResults: null,
  });
  const emptyTier0Html = renderSpellerPanel(readSpellerBenchFromObj(emptyTier0), 'Tamil');
  assert.doesNotMatch(emptyTier0Html, /Diacritic \/ case/);
  assert.doesNotMatch(emptyTier0Html, /accepts case-only variants as valid/);
  assert.doesNotMatch(emptyTier0Html, /Out-of-dictionary inflected forms/);
});

function readSpellerBenchFromObj(obj) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speller-obj-'));
  try {
    const file = path.join(dir, 'b.json');
    fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
    const lang = obj.corpus?.id || obj.lang;
    const res = readSpellerBench(file, lang, { allowUnmatched: true });
    assert.ok(res.data, res.reason);
    return res.data;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('readContextualBench and renderSpellerPanel render PGMLM1 reranking table', (t) => {
  const dir = makeTempDir(t);
  const mkCtx = (lmUnitsPerNat, top1Pct, top5Pct, p50, applied, grammarSha = 'a'.repeat(64)) =>
    sampleBenchV1({
      grammarSha,
      lmUnitsPerNat,
      contextual: {
        contextual: {
          count: 200,
          top1Pct,
          top5Pct,
          completePct: 70.0,
          latencyP50Ms: p50,
          latencyP95Ms: p50 * 4,
          ...(applied !== undefined ? { morphLmAppliedCount: applied } : {}),
        },
      },
    });
  writeJson(path.join(dir, 'ctx_tur_w0.json'), mkCtx(0, 53.0, 86.0, 7.261));
  writeJson(path.join(dir, 'ctx_tur_base.json'), mkCtx(30, 69.5, 92.0, 17.366, 200));
  writeJson(path.join(dir, 'ctx_tur_large.json'), mkCtx(30, 70.0, 92.0, 18.128, 200, 'c'.repeat(64)));

  const ctx = readContextualBench(dir, 'tur');
  assert.ok(ctx);
  assert.equal(ctx.count, 200);
  assert.equal(ctx.variants.w0.top1Pct, 53.0);
  assert.equal(ctx.variants.base.appliedCount, 200);
  assert.equal(ctx.variants.large.top1Pct, 70.0);

  const html = renderSpellerPanel(readSpellerBenchFromObj(sampleBenchV1()), 'Turkish', { contextual: ctx });
  assert.match(html, /Contextual reranking \(PGMLM1\)/);
  assert.match(html, /Baseline \(w=0\)/);
  assert.match(html, /\+16\.5 pp/);
  assert.match(html, /\+17\.0 pp/);
  assert.match(html, /\+6\.0 pp/);
  assert.match(html, /200 \/ 200/);
  assert.match(html, /17\.4 ms/);
  assert.match(html, /Large model measured on pack snapshot/);

  assert.equal(readContextualBench(dir, 'isl'), null);
});

test('ingested quality/speller JSONs parse cleanly with no local paths and render contextual tables', () => {
  const spellerDir = path.join(REPO_ROOT, 'quality', 'speller');
  assert.ok(fs.existsSync(spellerDir), 'quality/speller directory should exist');
  const stdFiles = fs.readdirSync(spellerDir).filter((f) => f.endsWith('.json') && !f.startsWith('ctx_')).sort();
  assert.ok(stdFiles.length > 0, 'expected ingested speller JSON files');
  for (const name of stdFiles) {
    const lang = name.slice(0, -'.json'.length);
    const res = readSpellerBench(path.join(spellerDir, name), lang, { allowUnmatched: true });
    assert.ok(res.data, `${name} failed validation: ${res.reason}`);
    const ctx = readContextualBench(spellerDir, lang);
    assert.ok(ctx, `expected contextual PGMLM1 files for ${lang}`);
    const html = renderSpellerPanel(res.data, lang, { contextual: ctx });
    assert.match(html, /Contextual reranking \(PGMLM1\)/);
  }
});

test('build.mjs renders camelCase 0.67.0 speller snapshot honestly when build version differs', (t) => {
  const tmp = makeTempDir(t, 'site-speller-v1-build-');
  const grammars = path.join(tmp, 'grammars');
  const speller = path.join(tmp, 'speller');
  const out = path.join(tmp, 'out');
  fs.cpSync(path.join(SITE_DIR, 'test/fixtures/issues-grammar'), grammars, { recursive: true });
  writeJson(path.join(speller, 'zzz.json'), sampleBenchV1({ lang: 'zzz', corpus: { id: 'zzz', name: 'zzz.tsv', licence: 'unknown', url: null, relation: 'consulted' } }));
  writeJson(
    path.join(speller, 'ctx_zzz_w0.json'),
    sampleBenchV1({
      lang: 'zzz',
      lmUnitsPerNat: 0,
      contextual: { contextual: { count: 10, top1Pct: 50.0, top5Pct: 80.0, latencyP50Ms: 5.0 } },
    }),
  );
  writeJson(
    path.join(speller, 'ctx_zzz_base.json'),
    sampleBenchV1({
      lang: 'zzz',
      lmUnitsPerNat: 30,
      contextual: { contextual: { count: 10, top1Pct: 70.0, top5Pct: 90.0, latencyP50Ms: 8.5, morphLmAppliedCount: 10 } },
    }),
  );

  execFileSync(
    process.execPath,
    [
      path.join(SITE_DIR, 'build.mjs'),
      '--out', out,
      '--grammars', grammars,
      '--packs', path.join(tmp, 'no-packs'),
      '--wasm', path.join(tmp, 'no-wasm'),
      '--speller', speller,
      '--snapshots', path.join(SITE_DIR, 'test/fixtures/issues-snapshots'),
    ],
    { env: { ...process.env, PANGLOSS_VERSION: 'v0.59.0' }, stdio: 'pipe' },
  );

  const langHtml = fs.readFileSync(path.join(out, 'zzz', 'index.html'), 'utf8');
  assert.match(langHtml, /Measured on a separate snapshot/);
  assert.match(langHtml, /PanGloss 0\.67\.0/);
  assert.match(langHtml, /PanGloss 0\.59\.0/);
  assert.match(langHtml, /Contextual reranking \(PGMLM1\)/);
  assert.match(langHtml, /\+20\.0 pp/);
  assert.match(langHtml, /10 \/ 10/);
});
