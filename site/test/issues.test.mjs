import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readIssues, renderIssuesPanel } from '../lib/issues.mjs';

// The fixture is hand-made from Motif's schema and unfinished writer; no real issue records exist yet.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..');
const GRAMMARS = path.join(__dirname, 'fixtures/issues-grammar');
const FWDATA = path.join(GRAMMARS, 'zzz/project/zzz.fwdata');
const g = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('only numbered records listed in the Notebook are issues, ordered and nested by their fields', async () => {
  const { issues } = await readIssues(FWDATA);
  const by = new Map(issues.map((i) => [i.number, i]));
  assert.deepEqual([...by.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(by.get(1).children.map((c) => c.number), [2, 3, 7]);
  // The loop is cut at its lowest member; a missing parent goes to the top.
  assert.equal(by.get(4).parent, null);
  assert.equal(by.get(5).parent, by.get(4));
  assert.equal(by.get(6).parent, null);
  // A position that is not a number keeps the parent and sorts last among its children.
  assert.equal(by.get(7).parent, by.get(1));
});

test('the Issues tab shows rich text, object links, the roll-up and closed issues in a folded group', async () => {
  const read = await readIssues(FWDATA);
  const html = renderIssuesPanel(read);
  assert.deepEqual(read.referencedGuids, [g(3)]);
  assert.match(html, /1 of 3 done/);
  assert.match(html, /<h3>What is left<\/h3>/);
  assert.match(html, /<span lang="swh" dir="auto">ninasoma<\/span>/);
  assert.ok(html.includes(`class="fw-obj-link" data-guid="${g(3)}"`));
  assert.ok(html.includes(`<a href="#issue-${g(10)}">the epic</a>`));
  assert.match(html, /<ul><li>first item<\/li><li>second item<\/li><\/ul><ol><li>step one<\/li><\/ol>/);
  assert.match(html, /<table><tr><th>Word<\/th><th>Result<\/th><\/tr><tr><td><span lang="swh" dir="auto">soma<\/span><\/td><td>parses<\/td><\/tr><\/table>/);
  assert.match(html, /<strong>Bold point<\/strong>/);
  assert.match(html, /<code>CV-<\/code>/);
  assert.doesNotMatch(html, /<script>|href="javascript:|<clitics>/);
  const folded = html.slice(html.lastIndexOf('<details class="closed-issues">'));
  assert.match(folded, /Done, answered and dropped \(2\)/);
  assert.match(folded, /Closure \(dropped\): not needed\./);
  assert.match(folded, /Part of <a href="#issue-/);
  assert.doesNotMatch(folded, /Model reduplication/);
});

test('a built site has the Issues tab and never contains MotifIssueData, comments or change notes', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-issues-'));
  try {
    execFileSync(process.execPath, [
      path.join(SITE, 'build.mjs'), '--out', out, '--grammars', GRAMMARS,
      '--packs', path.join(out, 'none'), '--wasm', path.join(out, 'none'),
      '--snapshots', path.join(SITE, 'test/fixtures/issues-snapshots'),
    ], { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' });
    const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    assert.match(fs.readFileSync(path.join(out, 'zzz/index.html'), 'utf8'), /data-tab="issues"/);
    assert.match(fs.readFileSync(path.join(out, 'zzz/data/objects.json'), 'utf8'), /Fixture affix class/);
    for (const f of files) {
      const text = fs.readFileSync(path.join(f.parentPath, f.name), 'utf8');
      assert.doesNotMatch(text, /SENTINEL/, f.name);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
