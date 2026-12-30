import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  createFwmdRenderer,
  normalizeGuid,
  splitFwmdRecords,
  extractRecordFields,
  parseAndRenderGuide,
  postProcessRecordHtml, screenReaderLanguages,
} from '../lib/fwmd-guide.mjs';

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

test('parseAndRenderGuide scopes footnote, heading, and gloss IDs per record via idPrefix', () => {
  const sample = `---
fwmd: 1
record: "/lists/GDR/GDR-1"
guid: aaaa1111-1111-1111-1111-111111111111
parent: ""
position: 1
---

::: {field=title}
One
:::

::: {field=discussion}
## Intro {#intro}

See [Intro](#intro), example [ex](#ex-one), and note.[^a]

\`\`\`gloss {#ex-one}
\\tx salamat
\\ge thanks
\`\`\`

[^a]: First note.
:::

---
fwmd: 1
record: "/lists/GDR/GDR-2"
guid: bbbb2222-2222-2222-2222-222222222222
parent: ""
position: 2
---

::: {field=title}
Two
:::

::: {field=discussion}
## Intro {#intro}

See [Intro](#intro), example [ex](#ex-one), and note.[^a]

\`\`\`gloss {#ex-one}
\\tx maayo
\\ge good
\`\`\`

[^a]: Second note.
:::
`;
  const parsed = parseAndRenderGuide(sample, { vernacular: 'ceb', analysis: 'en' });
  const h1 = parsed.records[0].discussionHtml;
  const h2 = parsed.records[1].discussionHtml;
  assert.match(h1, /id="aaaa1111-intro"/);
  assert.match(h1, /href="#aaaa1111-intro"/);
  assert.match(h1, /id="aaaa1111-ex-one"/);
  assert.match(h1, /href="#aaaa1111-ex-one"/);
  assert.match(h1, /id="aaaa1111-fn1"/);
  assert.match(h1, /href="#aaaa1111-fn1"/);
  assert.match(h1, /id="aaaa1111-fnref1"/);
  assert.match(h1, /id="aaaa1111-footnotes"/);
  assert.match(h2, /id="bbbb2222-intro"/);
  assert.match(h2, /id="bbbb2222-ex-one"/);
  assert.match(h2, /id="bbbb2222-fn1"/);
  assert.match(h2, /id="bbbb2222-footnotes"/);
});

test('parseAndRenderGuide canonicalizes BCP-47 case and preserves hostWs without leaking front matter', () => {
  const md = createFwmdRenderer({
    canonicalizeLang: true,
    hostWs: { 'zh-hans-cn': { font: 'Host Font', direction: 'ltr' } },
  });
  const env = {};
  const withFm = md.render('---\nfwmd: 1\nvernacular: zh-hans-cn\nwriting-systems:\n  zh-hans-cn:\n    font: Doc Font\n---\n\n[字]{.v}', env);
  assert.match(withFm, /lang="zh-Hans-CN"/);
  assert.match(withFm, /font-family: 'Doc Font'/);
  const withoutFm = md.render('[字]{lang=zh-hans-cn}', env);
  assert.match(withoutFm, /lang="zh-Hans-CN"/);
  assert.match(withoutFm, /font-family: 'Host Font'/);

  const sample = `---
fwmd: 1
record: "/lists/GDR/GDR-1"
guid: cccc3333-3333-3333-3333-333333333333
parent: ""
position: 1
---

::: {field=title}
Tag case
:::

::: {field=discussion}
[hi](https://example.com){lang=en-us} [字]{.v}
:::
`;
  const parsed = parseAndRenderGuide(sample, { vernacular: 'zh-hans-cn', analysis: 'en' });
  const html = parsed.records[0].discussionHtml;
  assert.match(html, /lang="en-US"/);
  assert.match(html, /lang="zh-Hans-CN"/);
  assert.match(html, /dir="ltr"/);
});

test('a Guide link to a file the site does not publish keeps its words and loses the link', () => {
  const html = postProcessRecordHtml(
    '<a href="eval/notes.tsv">decisions</a> <a href="../x.json">controls</a> <a href="https://example.com/a">out</a> <a href="#sec-1">here</a>',
  );
  assert.match(html, /^decisions controls <a href="https:\/\/example\.com\/a"[^>]*>out<\/a> <a href="#sec-1">here<\/a>$/);
});

test('a Guide link with no words goes, and its space stays', () => {
  const html = postProcessRecordHtml('a<a href="#sec-1"> </a><a href="https://example.com/a"></a>b');
  assert.equal(html, 'a b');
});

test('lang attributes get the canonical language code, and data-lang keeps the grammar’s', () => {
  const marked = (code) => screenReaderLanguages(`<main data-lang="${code}"><span class="v" lang="${code}">x</span>`);
  const wanted = { tam: 'ta', swh: 'sw', isl: 'is', tur: 'tr', ceb: 'ceb', fra: 'fr', hin: 'hi', sme: 'se', 'qaa-x-kal': 'qaa-x-kal', pt_BR: 'pt_BR' };
  for (const [code, canonical] of Object.entries(wanted)) {
    assert.equal(marked(code), `<main data-lang="${code}"><span class="v" lang="${canonical}">x</span>`, code);
  }
});

// Skipped until PanGloss#1877 lands (ADR 0009): 2-node parent cycle handling belongs in PanGloss.
test.skip('parseAndRenderGuide keeps records involved in a parent cycle', () => {
  const sample = `---
fwmd: 1
record: "/lists/GDR/GDR-1"
guid: 11111111-1111-1111-1111-111111111111
parent: 22222222-2222-2222-2222-222222222222
position: 1
---

::: {field=title}
Alpha
:::

---
fwmd: 1
record: "/lists/GDR/GDR-2"
guid: 22222222-2222-2222-2222-222222222222
parent: 11111111-1111-1111-1111-111111111111
position: 2
---

::: {field=title}
Beta
:::
`;
  const parsed = parseAndRenderGuide(sample);
  assert.equal(parsed.records.length, 2, '2-node parent cycle must not drop sections');
  assert.deepEqual(
    parsed.records.map((r) => r.shortId).sort(),
    ['GDR-1', 'GDR-2'],
  );
});

test('postProcessRecordHtml blocks unsafe href schemes and attribute forms', () => {
  const vectors = [
    '<a href="JaVaScRiPt:alert(1)">a</a>',
    '<a href="&#106;avascript:alert(1)">b</a>',
    '<a href="data:text/html,<script>alert(1)</script>">c</a>',
    '<a href="vbscript:msgbox(1)">d</a>',
    '<a href="//evil.example/path">e</a>',
    "<a href='javascript:alert(1)'>f</a>",
    '<a href=javascript:alert(1)>g</a>',
    '<a href="https://example.com/ok">ok</a>',
  ];
  for (const input of vectors) {
    const out = postProcessRecordHtml(input);
    if (input.includes('example.com/ok')) {
      assert.match(out, /href="https:\/\/example\.com\/ok"/);
    } else {
      assert.doesNotMatch(out, /\bhref=/i, `expected unsafe href stripped for ${input}; got ${out}`);
    }
  }
});

test('build fails loudly when a grammar has no LICENSE file', () => {
  const siteDir = path.join(REPO_ROOT, 'site');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-nolicense-'));
  const grammars = path.join(tmp, 'grammars');
  const out = path.join(tmp, 'out');
  try {
    fs.cpSync(path.join(siteDir, 'test/fixtures/issues-grammar'), grammars, { recursive: true });
    fs.rmSync(path.join(grammars, 'zzz', 'LICENSE'));
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            path.join(siteDir, 'build.mjs'),
            '--out', out,
            '--grammars', grammars,
            '--packs', path.join(tmp, 'none'),
            '--wasm', path.join(tmp, 'none'),
            '--snapshots', path.join(siteDir, 'test/fixtures/issues-snapshots'),
          ],
          { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' },
        ),
      (err) => err.status !== 0 && /Missing LICENSE file for grammar "zzz"/.test(String(err.stderr)),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const SITE_DIR = process.env.SITE_TEST_DIR || path.join(REPO_ROOT, '_site');
const NOT_BUILT = 'NOT CHECKED: no built site. These checks of the real grammars run in pages.yml, after the build.';

/** False, with the test marked skipped, when there is no site to check and none was promised. */
function builtSite(t) {
  if (fs.existsSync(SITE_DIR)) return true;
  assert.ok(!process.env.SITE_TEST_DIR, `SITE_TEST_DIR is set but ${SITE_DIR} does not exist`);
  t.skip(NOT_BUILT);
  return false;
}

test('built _site (when present) has relative paths, no .fwdata, and no local home paths', (t) => {
  if (!builtSite(t)) return;
  const siteDir = SITE_DIR;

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
    assert.doesNotMatch(
      text,
      /\/Users\/|\/home\/[^/\s"'<>]+\/|[A-Za-z]:\\\\Users\\\\|C:\\Users\\|silfw:\/\/|MotifIssueData|GITHUB_TOKEN/i,
      `local path or secret marker leaked into ${path.relative(siteDir, f)}`,
    );
  }

  assert.equal(fs.existsSync(path.join(siteDir, 'ceb')), false, 'unpublished grammar ceb must not be built');
  assert.equal(fs.existsSync(path.join(siteDir, 'packs', 'ceb.pgpack')), false, 'unpublished grammar ceb pack must not be shipped');
  assert.equal(fs.existsSync(path.join(siteDir, 'packs', 'ceb.cost-table.json')), false, 'unpublished grammar ceb cost table must not be shipped');
  assert.equal(fs.existsSync(path.join(siteDir, 'quality', 'ceb.json')), false, 'unpublished grammar ceb quality must not be shipped');

  for (const lang of ['isl', 'swh', 'tam', 'tur']) {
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
    const lexicon = JSON.parse(fs.readFileSync(path.join(siteDir, lang, 'data', 'lexicon.json'), 'utf8'));
    const rules = JSON.parse(fs.readFileSync(path.join(siteDir, lang, 'data', 'rules.json'), 'utf8'));
    const records = new Set([...html.matchAll(/\bdata-record="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
    const lexIds = new Set(lexicon.rows.map((r) => r[0].toLowerCase()));
    const resolvesObj = (guid) => {
      const id = guid.toLowerCase();
      return Boolean(objects[id]) || lexIds.has(id) || records.has(id);
    };
    for (const card of Object.values(objects)) {
      if (card.anchor) assert.ok(html.includes(` id="${card.anchor}"`), `${lang} has no target for #${card.anchor}`);
      for (const [, links] of card.links || []) {
        for (const [, guid] of links || []) {
          if (guid) assert.ok(resolvesObj(guid), `${lang}: object ${card.guid} links to missing ${guid}`);
        }
      }
    }
    for (const [, guid] of html.matchAll(/href="#obj-([0-9a-f-]+)"/gi)) {
      assert.ok(resolvesObj(guid), `${lang}: HTML #obj-${guid} does not resolve`);
    }
    for (const t of rules.templates || []) {
      if (t.guid) assert.ok(resolvesObj(t.guid), `${lang}: template ${t.guid} does not resolve`);
      for (const s of [...(t.prefixSlots || []), ...(t.suffixSlots || [])]) {
        if (s.guid) assert.ok(resolvesObj(s.guid), `${lang}: slot ${s.guid} does not resolve`);
      }
    }
    for (const ic of rules.inflClasses || []) {
      if (ic.guid) assert.ok(resolvesObj(ic.guid), `${lang}: inflClass ${ic.guid} does not resolve`);
    }
    for (const ah of rules.adHocRules || []) {
      if (ah.guid) assert.ok(resolvesObj(ah.guid), `${lang}: adHocRule ${ah.guid} does not resolve`);
    }
    for (const c of rules.compounds || []) {
      if (c.guid) assert.ok(resolvesObj(c.guid), `${lang}: compound ${c.guid} does not resolve`);
    }
    for (const sn of rules.stemNames || []) {
      if (sn.guid) assert.ok(resolvesObj(sn.guid), `${lang}: stemName ${sn.guid} does not resolve`);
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
    const { resolvedLinks, totalLinks } = meta.guideStats;
    assert.equal(resolvedLinks, totalLinks, `${lang}: only ${resolvedLinks}/${totalLinks} Guide links resolve`);
  }
});

test('built home page (when present): every relative link resolves and each grammar has a card', (t) => {
  if (!builtSite(t)) return;
  const siteDir = SITE_DIR;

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

// A renamed snapshot field would leave a view empty without failing the build.
test('built grammars (when present) have something in every view', (t) => {
  if (!builtSite(t)) return;
  const grammars = path.join(REPO_ROOT, 'grammars');
  const isPublished = (l) => {
    const sp = path.join(grammars, l, 'SOURCES.yaml');
    if (!fs.existsSync(sp)) return true;
    const sources = yaml.load(fs.readFileSync(sp, 'utf8'));
    return sources?.published !== false && sources?.outgoing_licence !== 'unknown';
  };
  const langs = fs
    .readdirSync(grammars)
    .filter((l) => !fs.existsSync(path.join(grammars, l, '.example')) && fs.existsSync(path.join(grammars, l, 'project')) && isPublished(l));
  const built = langs.filter((l) => fs.existsSync(path.join(SITE_DIR, l, 'data', 'meta.json')));
  if (process.env.SITE_TEST_DIR) assert.deepEqual(built, langs, 'every grammar is built');
  const read = (lang, file) => JSON.parse(fs.readFileSync(path.join(SITE_DIR, lang, 'data', `${file}.json`), 'utf8'));

  const totals = {};
  for (const lang of built) {
    const { summary } = read(lang, 'meta');
    for (const key of ['entries', 'affixes', 'partsOfSpeech']) assert.ok(summary[key] > 0, `${lang}: no ${key}`);
    const { rows } = read(lang, 'lexicon');
    assert.equal(rows.length, summary.entries);
    // Columns: guid, form, gloss, part of speech, morph type.
    for (const column of [1, 2, 3]) {
      assert.ok(rows.filter((r) => r[column] && !r[column].startsWith('(')).length > rows.length / 2, `${lang}: lexicon column ${column} is mostly empty`);
    }
    const rules = read(lang, 'rules');
    for (const [key, list] of Object.entries(rules)) totals[key] = (totals[key] || 0) + list.length;
    totals.templateSlots = (totals.templateSlots || 0) + rules.templates.flatMap((x) => [...x.prefixSlots, ...x.suffixSlots]).length;
    totals.stemNameRegions = (totals.stemNameRegions || 0) + rules.stemNames.flatMap((x) => x.regions).length;
  }
  // No one grammar need have each of these, but together the published grammars do.
  if (built.length === langs.length) {
    for (const [key, count] of Object.entries(totals)) assert.ok(count > 0, `no grammar has any ${key}`);
  }
});

test('the built site serves the editor itself, with its licences', (t) => {
  if (!builtSite(t)) return;
  const asset = (name) => path.join(SITE_DIR, 'assets', name);
  for (const name of ['editor.js', 'scratch-text.js']) assert.ok(fs.existsSync(asset(name)), name);
  assert.equal(fs.existsSync(asset('editor.css')), false, 'no editor.css');
  const licences = fs.readFileSync(asset('editor.LICENSE.txt'), 'utf8');
  for (const name of ['@codemirror/state', '@codemirror/view', '@codemirror/commands']) assert.ok(licences.includes(name), name);
});

test('build skips grammars with published: false including their packs and home card', () => {
  const siteDir = path.join(REPO_ROOT, 'site');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-unpublished-'));
  const grammars = path.join(tmp, 'grammars');
  const packs = path.join(tmp, 'packs');
  const out = path.join(tmp, 'out');
  try {
    fs.cpSync(path.join(siteDir, 'test/fixtures/issues-grammar'), grammars, { recursive: true });
    fs.cpSync(path.join(grammars, 'zzz'), path.join(grammars, 'hid'), { recursive: true });
    const hidSourcesPath = path.join(grammars, 'hid', 'SOURCES.yaml');
    const hidSources = yaml.load(fs.readFileSync(hidSourcesPath, 'utf8'));
    hidSources.language = { code: 'hid', name: 'HiddenLang' };
    hidSources.published = false;
    hidSources.outgoing_licence = 'unknown';
    fs.writeFileSync(hidSourcesPath, yaml.dump(hidSources), 'utf8');
    fs.writeFileSync(path.join(grammars, 'hid', 'LICENSE'), 'Licence status: unknown.\n', 'utf8');

    const snapshots = path.join(tmp, 'snapshots');
    fs.mkdirSync(snapshots, { recursive: true });
    fs.copyFileSync(path.join(siteDir, 'test/fixtures/issues-snapshots/zzz.json'), path.join(snapshots, 'zzz.json'));
    fs.copyFileSync(path.join(siteDir, 'test/fixtures/issues-snapshots/zzz.json'), path.join(snapshots, 'hid.json'));

    fs.mkdirSync(packs, { recursive: true });
    fs.writeFileSync(path.join(packs, 'zzz.pgpack'), 'z');
    fs.writeFileSync(path.join(packs, 'hid.pgpack'), 'h');
    fs.writeFileSync(path.join(packs, 'hid.cost-table.json'), '{}');

    execFileSync(
      process.execPath,
      [
        path.join(siteDir, 'build.mjs'),
        '--out', out,
        '--grammars', grammars,
        '--packs', packs,
        '--wasm', path.join(tmp, 'none'),
        '--snapshots', snapshots,
      ],
      { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' },
    );

    assert.ok(fs.existsSync(path.join(out, 'zzz', 'index.html')));
    assert.ok(fs.existsSync(path.join(out, 'packs', 'zzz.pgpack')));
    assert.equal(fs.existsSync(path.join(out, 'hid')), false);
    assert.equal(fs.existsSync(path.join(out, 'packs', 'hid.pgpack')), false);
    assert.equal(fs.existsSync(path.join(out, 'packs', 'hid.cost-table.json')), false);
    assert.equal(fs.existsSync(path.join(out, 'quality', 'hid.json')), false);
    const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.match(home, /href="zzz\/"/);
    assert.doesNotMatch(home, /HiddenLang|href="hid\/"/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('rule cards wrap and shrink long unbroken titles and notation', () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, 'site/assets/style.css'), 'utf8');
  const block = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`^${escaped}\\s*\\{([^}]*)\\}`, 'm'));
    assert.ok(match, `missing CSS rule for ${selector}`);
    return match[1];
  };
  assert.match(block('.rule-card'), /min-width:\s*0/);
  assert.match(block('.rule-card'), /overflow-wrap:\s*anywhere/);
  assert.match(block('.rule-card-head > *'), /min-width:\s*0/);
  assert.match(block('.rule-card-head > *'), /max-width:\s*100%/);
  assert.match(block('.rule-card-head .fw-obj-link'), /overflow-wrap:\s*anywhere/);
  assert.match(block('.rule-notation'), /max-width:\s*100%/);
  assert.match(block('.rule-notation'), /overflow-wrap:\s*anywhere/);
  assert.match(block('.slot-box'), /max-width:\s*100%/);
  assert.match(block('.slot-box'), /overflow-wrap:\s*anywhere/);
});
