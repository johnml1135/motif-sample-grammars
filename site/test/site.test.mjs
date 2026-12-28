import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeGuid,
  splitFwmdRecords,
  extractRecordFields,
  parseAndRenderGuide,
  postProcessRecordHtml,
} from '../lib/fwmd-guide.mjs';
import { extractFwdata } from '../lib/fwdata-extract.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

test('normalizeGuid handles UUID and base64url 16-byte GUIDs', () => {
  assert.equal(
    normalizeGuid('01A2A544-DF57-6032-0045-0706E8237471'),
    '01a2a544-df57-6032-0045-0706e8237471',
  );
  assert.equal(
    normalizeGuid('AaKlRN9XYDIARQcG6CN0cQ'),
    '01a2a544-df57-6032-0045-0706e8237471',
  );
  assert.equal(
    normalizeGuid('AaKi-7pG3DngSj8q14nd_A'),
    '01a2a2fb-ba46-dc39-e04a-3f2ad789ddfc',
  );
  assert.equal(normalizeGuid(''), '');
});

test('splitFwmdRecords splits multi-record guides and ignores thematic breaks', () => {
  const sample = `---
fwmd: 1
record: "/lists/GDR/GDR-1"
guid: 01a2a544-df57-6032-0045-0706e8237471
parent: ""
position: 1
---

::: {field=title}
Chapter One
:::

::: {field=discussion}
Intro paragraph.

---

After thematic break.
:::

---
fwmd: 1
record: "/lists/GDR/GDR-2"
guid: 01a29c20-975a-1d6e-0e79-839a075e07ed
parent: "AaKlRN9XYDIARQcG6CN0cQ"
position: 2
---

::: {field=title}
Section 1.1
:::

::: {field=discussion}
See [rule](/objects/180e17ee-646f-8e15-a3fd-ab42234c384e){.nostyle url="silfw://localhost/link"} and note.
:::
`;
  const recs = splitFwmdRecords(sample);
  assert.equal(recs.length, 2);
  const f0 = extractRecordFields(recs[0].body);
  assert.equal(f0.title, 'Chapter One');
  assert.match(f0.discussion, /After thematic break/);

  const parsed = parseAndRenderGuide(sample, { vernacular: 'ceb', analysis: 'en' });
  assert.equal(parsed.tree.length, 1);
  assert.equal(parsed.tree[0].children.length, 1);
  assert.equal(parsed.tree[0].children[0].shortId, 'GDR-2');
  assert.deepEqual(parsed.referencedGuids, ['180e17ee-646f-8e15-a3fd-ab42234c384e']);

  const childHtml = parsed.records[1].discussionHtml;
  assert.match(childHtml, /class="[^"]*\bfw-obj-link\b[^"]*"/);
  assert.match(childHtml, /data-guid="180e17ee-646f-8e15-a3fd-ab42234c384e"/);
  assert.doesNotMatch(childHtml, /silfw:\/\//);
  assert.doesNotMatch(childHtml, /\burl=/);
});

test('motif-query fences render styled block and unsafe attributes are stripped', () => {
  const sample = `---
fwmd: 1
record: "/lists/GDR/GDR-1"
guid: 11111111-1111-1111-1111-111111111111
parent: ""
position: 1
---

::: {field=title}
Queries
:::

::: {field=discussion}
\`\`\`motif-query
find rules where disabled = false
\`\`\`

[bad](javascript:alert(1)) [styled](https://example.com){style="color:red" onclick="alert(1)"}
:::
`;
  const parsed = parseAndRenderGuide(sample);
  const html = parsed.records[0].discussionHtml;
  assert.match(html, /class="motif-query"/);
  assert.match(html, /Motif query/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /on\w+=/i);
  assert.doesNotMatch(html, /data-on\w+=/i);
  assert.doesNotMatch(html, /style=/i);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('postProcessRecordHtml namespaces footnote IDs per record', () => {
  const refs = new Set();
  const h1 = postProcessRecordHtml('<a href="#fn1" id="fnref1">1</a><li id="fn1"><a href="#fnref1">back</a></li>', 'aaaa1111', refs);
  const h2 = postProcessRecordHtml('<a href="#fn1" id="fnref1">1</a><li id="fn1"><a href="#fnref1">back</a></li>', 'bbbb2222', refs);
  assert.match(h1, /id="fn-aaaa1111-1"/);
  assert.match(h1, /href="#fn-aaaa1111-1"/);
  assert.match(h2, /id="fn-bbbb2222-1"/);
  assert.notEqual(h1, h2);
});

test('extractFwdata extracts tur grammar accurately and resolves Guide links', async () => {
  const fwdata = path.join(REPO_ROOT, 'grammars/tur/project/tur.fwdata');
  const guidePath = path.join(REPO_ROOT, 'grammars/tur/guide/guide-tur.fwmd');
  assert.ok(fs.existsSync(fwdata), 'tur.fwdata missing');

  const { loadGuideFile } = await import('../lib/fwmd-guide.mjs');
  const guide = loadGuideFile(guidePath, { vernacular: 'tr', analysis: 'en' });
  const data = await extractFwdata(fwdata, { referencedGuids: guide.referencedGuids });

  // Compare with the file itself: a grammar release may add or merge entries, rules and templates.
  const raw = fs.readFileSync(fwdata, 'utf8');
  const inFile = (classes) => (raw.match(new RegExp(`<rt [^>]*class="(?:${classes})"`, 'g')) || []).length;
  assert.ok(data.summary.entries > 0, 'no entries extracted');
  assert.equal(data.summary.entries, inFile('LexEntry'));
  assert.equal(data.summary.templates, inFile('MoInflAffixTemplate'));
  assert.deepEqual(data.lexicon.cols, ['g', 'f', 'gl', 'p', 't']);
  assert.equal(data.lexicon.rows.length, data.summary.entries);

  // Phonological rules get their cards from the PanGloss snapshot (test/phonology.test.mjs), not from here.
  const fromSnapshot = new Set(
    [...raw.matchAll(/<rt class="(?:PhRegularRule|PhMetathesisRule)" guid="([^"]+)"/g)].map((m) => m[1].toLowerCase()),
  );
  const wanted = guide.referencedGuids.filter((g) => !fromSnapshot.has(g));
  assert.ok(wanted.length < guide.referencedGuids.length, 'the Turkish Guide links to phonological rules');
  const resolved = wanted.filter((g) => Boolean(data.objects[g])).length;
  assert.ok(resolved / wanted.length >= 0.95, `expected >=95% Guide link resolution, got ${resolved}/${wanted.length}`);
});

test('built _site (when present) has relative paths, no .fwdata, and no local home paths', () => {
  const siteDir = process.env.SITE_TEST_DIR || path.join(REPO_ROOT, '_site');
  if (!fs.existsSync(siteDir)) return;

  assert.ok(fs.existsSync(path.join(siteDir, '.nojekyll')));
  assert.ok(fs.existsSync(path.join(siteDir, 'index.html')));
  assert.ok(fs.existsSync(path.join(siteDir, 'pangloss', 'index.html')));

  const walk = (dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walk(full));
      else out.push(full);
    }
    return out;
  };
  const files = walk(siteDir);
  assert.equal(files.filter((f) => f.endsWith('.fwdata')).length, 0, 'must never ship .fwdata');

  for (const f of files) {
    if (!/\.(html|json|js|css)$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /\/home\/johnm/i, `local home path leaked into ${path.relative(siteDir, f)}`);
  }

  for (const lang of ['ceb', 'isl', 'swh', 'tam', 'tur']) {
    if (!fs.existsSync(path.join(REPO_ROOT, 'grammars', lang, 'project'))) continue;
    assert.ok(fs.existsSync(path.join(siteDir, lang, 'index.html')), `${lang}/index.html missing`);
    assert.ok(fs.existsSync(path.join(siteDir, lang, 'LICENSE.txt')), `${lang}/LICENSE.txt missing`);
    for (const jf of ['meta.json', 'objects.json', 'rules.json', 'lexicon.json', 'morph-index.json']) {
      const p = path.join(siteDir, lang, 'data', jf);
      assert.ok(fs.existsSync(p), `${lang}/data/${jf} missing`);
      JSON.parse(fs.readFileSync(p, 'utf8'));
    }
    const html = fs.readFileSync(path.join(siteDir, lang, 'index.html'), 'utf8');
    assert.match(html, /href="\.\.\/assets\/style\.css"/);
    assert.match(html, /src="\.\.\/assets\/app\.js"/);
    assert.match(html, /data-tab="scratchpad"/);
    assert.match(html, /data-tab="phonology"/);
    const objects = JSON.parse(fs.readFileSync(path.join(siteDir, lang, 'data', 'objects.json'), 'utf8'));
    for (const card of Object.values(objects)) {
      if (card.anchor) assert.ok(html.includes(` id="${card.anchor}"`), `${lang} has no target for #${card.anchor}`);
    }
    assert.match(html, /data-sp-mode="spell"/);
    assert.match(html, /data-sp-mode="interlinear"/);
    assert.match(html, /data-il-display="glosses"/);
    assert.match(html, /data-il-display="morphemes"/);
    assert.match(html, /data-il-display="both"/);
    assert.match(html, /id="sp-textarea"/);
    assert.match(html, /not proof of a misspelling/);
    assert.match(html, /href="\.\.\/pangloss\/"/);
    const meta = JSON.parse(fs.readFileSync(path.join(siteDir, lang, 'data', 'meta.json'), 'utf8'));
    assert.ok(Array.isArray(meta.sentences) && meta.sentences.length >= 2, `${lang} missing sample sentences`);
  }
});

test('built home page (when present): every relative link resolves and each grammar has a card', () => {
  const siteDir = process.env.SITE_TEST_DIR || path.join(REPO_ROOT, '_site');
  if (!fs.existsSync(siteDir)) return;

  const html = fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8');
  for (const [, href] of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    const [file, hash] = href.split('#');
    if (!file && hash) assert.ok(html.includes(`id="${hash}"`), href);
    const target = path.join(siteDir, file, file === '' || file.endsWith('/') ? 'index.html' : '');
    assert.ok(fs.existsSync(target), `${href} does not resolve`);
  }
  const built = fs.readdirSync(siteDir).filter((d) => fs.existsSync(path.join(siteDir, d, 'data', 'meta.json')));
  assert.equal(html.match(/<article class="grammar-card">/g).length, built.length);
});
