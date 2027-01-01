import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { loadGuideFile, screenReaderLanguages } from './lib/fwmd-guide.mjs';
import { joinGuideSections, tocEntry } from './lib/decision-records.mjs';
import { buildGrammar } from './lib/grammar.mjs';
import { liveWords } from './lib/guide-words.mjs';
import { readEntries, readSnapshot } from './lib/snapshot.mjs';
import { readListRecords } from './lib/fwdata-guide-records.mjs';
import { esc } from './lib/html.mjs';
import { createRemote, warn } from './lib/remote.mjs';
import { renderReadmePanel } from './lib/readme.mjs';
import { readIssues } from './lib/issues.mjs';
import { renderIssuesSection } from './lib/issues-section.mjs';
import { makeProjectZip, readChanged, readReleases, renderDownloads, zipFooter } from './lib/download.mjs';
import { loadPanGloss, renderPanGlossMain } from './lib/pangloss.mjs';
import { loadQuality, inputsOf, renderQualityCard, renderQualityPanel } from './lib/quality.mjs';
import { readContextualBench, readSpellerBench } from './lib/speller-bench.mjs';
import { renderHome } from './lib/home.mjs';
import { renderBanner, statusBadge } from './lib/banner.mjs';
import { buildPhonology } from './lib/phonology.mjs';
import { phonologyCards, renderPhonologyPanel } from './lib/phonology-html.mjs';
import { bundleEditor } from './lib/editor-bundle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EXAMPLES_PATH = path.join(__dirname, 'examples.json');
const ASSETS_DIR = path.join(__dirname, 'assets');
const HOME_PATH = path.join(__dirname, 'content', 'home.md');

const LICENCE_DISPLAY = {
  'CC-BY-4.0': 'CC BY 4.0',
  'CC-BY-SA-4.0': 'CC BY-SA 4.0',
  'GPL-3.0-only': 'GPL-3.0',
};

function parseArgs(argv) {
  const args = {
    out: path.join(REPO_ROOT, '_site'),
    grammars: path.join(REPO_ROOT, 'grammars'),
    packs: path.join(__dirname, 'packs'),
    wasm: path.join(__dirname, 'wasm'),
    quality: path.join(__dirname, 'quality-results'),
    speller: path.join(REPO_ROOT, 'quality', 'speller'),
    snapshots: path.join(__dirname, 'snapshots'),
    langs: null,
    pangloss: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (a === '--grammars' && argv[i + 1]) args.grammars = path.resolve(argv[++i]);
    else if (a === '--packs' && argv[i + 1]) args.packs = path.resolve(argv[++i]);
    else if (a === '--wasm' && argv[i + 1]) args.wasm = path.resolve(argv[++i]);
    else if (a === '--quality' && argv[i + 1]) args.quality = path.resolve(argv[++i]);
    else if (a === '--speller' && argv[i + 1]) args.speller = path.resolve(argv[++i]);
    else if (a === '--invented-quality') args.inventedQuality = true;
    else if (a === '--snapshots' && argv[i + 1]) args.snapshots = path.resolve(argv[++i]);
    else if (a === '--pangloss' && argv[i + 1]) args.pangloss = path.resolve(argv[++i]);
    else if (a === '--langs' && argv[i + 1]) args.langs = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node build.mjs [--out DIR] [--grammars DIR] [--packs DIR] [--wasm DIR] [--quality DIR] [--speller DIR] [--invented-quality] [--snapshots DIR] [--pangloss FILE] [--langs a,b,...]');
      process.exit(0);
    }
  }
  return args;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyDirFiles(srcDir, destDir, filterFn = null) {
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) return [];
  ensureDir(destDir);
  const copied = [];
  for (const name of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, name);
    if (!fs.statSync(src).isFile()) continue;
    if (filterFn && !filterFn(name)) continue;
    fs.copyFileSync(src, path.join(destDir, name));
    copied.push(name);
  }
  return copied;
}

function findFirstMatching(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isFile() && predicate(name)) return full;
  }
  return null;
}

function renderTocHtml(nodes, top = true) {
  if (!nodes || !nodes.length) return '';
  return (
    `<ul class="toc-list">` +
    nodes
      .map(
        (n) =>
          `<li class="toc-item" data-target="sec-${esc(n.slug)}">` +
          tocEntry(
            n,
            top,
            `<a class="toc-link" href="#sec-${esc(n.slug)}"><span class="toc-id">${esc(n.shortId)}</span>${esc(n.title)}</a>`,
            n.children && n.children.length ? renderTocHtml(n.children, false) : '',
          ) +
          `</li>`,
      )
      .join('') +
    `</ul>`
  );
}

const DEMO_NOTE = 'This is a demo. Everything runs on your device, and nothing you type is uploaded or saved.';

const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

function renderGrammarPage({ code, name, sources, guide, extracted, examples, sentences, hasPack, hasWasm, hasCostTable, packBytes, readme, guideReadme, issues, quality, spellerBench, spellerContextual, spellerMismatch, phonology, downloads }) {
  const sum = extracted.summary;
  const outLic = sources.outgoing_licence;
  const licDisplay = LICENCE_DISPLAY[outLic] || outLic;

  const guideSectionsHtml = guide.records
    .map(
      (r) =>
        `<article id="sec-${esc(r.slug)}" data-record="${esc(r.guid)}" class="guide-section depth-${Math.min(r.depth, 2)}" data-search="${esc(`${r.shortId} ${r.title} ${r.plainText}`.normalize('NFC'))}">` +
        `<div class="guide-section-head">` +
        `<div class="guide-section-id">${esc(r.shortId)}</div>` +
        `<h2>${r.titleHtml}</h2>` +
        `</div>` +
        (r.descriptionHtml ? `<div class="guide-body">${r.descriptionHtml}</div>` : '') +
        (r.discussionHtml ? `<div class="guide-body">${r.discussionHtml}</div>` : '') +
        `</article>`,
    );

  const chipsHtml = examples
    .map(
      (ex) =>
        `<button type="button" class="chip example-chip" data-word="${esc(ex.word)}" title="${esc(ex.hint || ex.word)}">${esc(ex.word)}</button>`,
    )
    .join('');

  const sentenceChipsHtml = (sentences || [])
    .map(
      (s) =>
        `<button type="button" class="btn btn-sm sp-sample-btn" data-text="${esc(s.text)}">${esc(s.label)}</button>`,
    )
    .join('');
  const defaultSentence = sentences?.[1]?.text || sentences?.[0]?.text || examples.slice(0, 3).map((e) => e.word).join(' ');

  const missingLiveNotice = !hasPack || !hasWasm
    ? `<div class="notice"><strong>Static preview mode:</strong> Live WASM parsing activates once <code>packs/${esc(code)}.pgpack</code> and <code>wasm/pg_wasm.js</code> are present (built automatically in GitHub Pages CI). All other tabs work right now.</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(name)} (${esc(code)}) — PanGloss Public Grammars</title>
  <link rel="stylesheet" href="../assets/style.css">
  <link rel="stylesheet" href="../assets/layout.css">
</head>
<body>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="../">
        <span>PanGloss Public Grammars</span>
        <span class="brand-sub">/ ${esc(name)} (${esc(code)})</span>
      </a>
      <nav class="header-nav">
        <a href="../">All grammars</a>
        <a href="../pangloss/">About PanGloss</a>
        <a href="LICENSE.txt">Licence</a>
        <a href="https://github.com/johnml1135/pangloss-public-grammars" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  </header>

  <main class="container" id="explorer-root" data-lang="${esc(code)}" data-has-pack="${hasPack}" data-has-wasm="${hasWasm}" data-has-cost-table="${Boolean(hasCostTable)}" data-pack-bytes="${packBytes || 0}">
    ${renderBanner({
      code,
      name,
      licence: licDisplay,
      status: sources.status,
      owner: sources.owner,
      stats: [
        `${sum.entries.toLocaleString()} entries (${sum.affixes.toLocaleString()} affixes)`,
        `${sum.phonRules} phonological rules`,
        `${sum.templates} templates`,
        `${guide.stats.totalRecords} guide sections`,
      ],
      downloads,
    })}

    <div class="tabs" role="tablist" aria-label="Grammar explorer sections">
      <button type="button" class="tab-btn active" role="tab" aria-selected="true" data-tab="try">Try a Word</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="scratchpad">Scratchpad</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="quality">Quality</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="guide">Grammar Guide</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="rules">Rules &amp; Morphology</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="phonology">Phonology</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="lexicon">Lexicon</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="sources">README &amp; Licence</button>
      <button type="button" class="tab-btn" role="tab" aria-selected="false" data-tab="issues">Issues</button>
    </div>

    <section class="tab-panel active" data-tab-panel="try" role="tabpanel">
      <div class="panel">
        <h2 style="margin-top:0">Try a Word</h2>
        <p style="margin-top:0;color:var(--text-muted);font-size:0.92rem">Parse any ${esc(name)} word directly in your browser using the PanGloss WebAssembly morphological parser. Click any resulting morpheme to inspect its lexicon entry.</p>
        ${missingLiveNotice}
        <div class="engine-status" id="engine-status">
          <span class="status-dot"></span>
          <span>${hasPack && hasWasm ? 'Ready to initialize WASM parser…' : 'Static preview mode (WASM pack not bundled in this local build)'}</span>
        </div>
        <div class="try-controls">
          <input type="text" id="word-input" class="word-input" placeholder="Enter a ${esc(name)} word…" value="${esc(examples[0]?.word || '')}" autocomplete="off" spellcheck="false">
          <button type="button" id="parse-btn" class="btn btn-primary">Parse</button>
          <label class="toggle-label"><input type="checkbox" id="trace-toggle"> Rule trace</label>
        </div>
        ${chipsHtml ? `<div class="example-chips" aria-label="Example words">${chipsHtml}</div>` : ''}
        <div id="parse-output"></div>
      </div>
    </section>

    <section class="tab-panel" data-tab-panel="scratchpad" role="tabpanel">
      <div class="panel">
        <div class="sp-toolbar">
          <div class="sp-mode-group" role="group" aria-label="Scratchpad mode">
            <button type="button" class="sp-mode-btn active" data-sp-mode="spell" aria-pressed="true">Spell Check</button>
            <button type="button" class="sp-mode-btn" data-sp-mode="interlinear" aria-pressed="false">Interlinear</button>
          </div>
          <div class="sp-samples">
            <span style="font-size:0.82rem;color:var(--text-muted)">Samples:</span>
            ${sentenceChipsHtml}
            <button type="button" class="btn btn-sm" id="sp-clear-btn">Clear</button>
            <button type="button" class="btn btn-sm" id="sp-undo-btn" hidden>Undo replacement</button>
            <button type="button" class="btn btn-sm" id="sp-next-btn" title="Ctrl+. asks about the word at the cursor" hidden>Next unrecognised word</button>
          </div>
        </div>
        ${missingLiveNotice}
        <div class="engine-status" id="sp-engine-status">
          <span class="status-dot"></span>
          <span>${hasPack && hasWasm ? 'Ready to initialize WASM parser…' : 'Static preview mode (WASM pack not bundled in this local build)'}</span>
        </div>
        <label for="sp-textarea" class="sr-only">Scratchpad text</label>
        <textarea id="sp-textarea" class="sp-textarea" placeholder="Type or paste ${esc(name)} sentences…" spellcheck="false" autocomplete="off">${esc(defaultSentence)}</textarea>
        <div id="sp-editor" class="sp-editor" hidden></div>
        <div id="sp-card-host"></div>
        <p class="muted">A word this grammar cannot parse is not proof of a misspelling. The grammar or its lexicon may be incomplete.</p>
        <p class="muted">${DEMO_NOTE}</p>
        <div class="sp-statusbar" id="sp-statusbar">Type or pick a sample sentence above.</div>
        <p class="sr-only" id="sp-announce" role="status"></p>

        <div id="sp-spell-view">
          <div class="sp-preview" id="sp-preview"></div>
          <div class="sp-popover" id="sp-popover" style="display:none"></div>
        </div>

        <div id="sp-interlinear-view" style="display:none">
          <div class="il-toolbar">
            <div class="il-display-modes" role="group" aria-label="Interlinear display lines">
              <button type="button" class="il-display-btn" data-il-display="glosses" aria-pressed="false">Glosses</button>
              <button type="button" class="il-display-btn" data-il-display="morphemes" aria-pressed="false">Morphemes</button>
              <button type="button" class="il-display-btn" data-il-display="both" aria-pressed="true">Both</button>
            </div>
            <span style="font-size:0.8rem;color:var(--text-muted)">Click any word for FLEx-style analysis; click ▾ badge to cycle readings</span>
          </div>
          <div class="il-surface-area" id="sp-il-surface"></div>
          <div class="il-analysis-panel" id="sp-il-panel" style="display:none"></div>
        </div>
      </div>
    </section>

    <section class="tab-panel" data-tab-panel="quality" role="tabpanel">
      ${renderQualityPanel(quality, { spellerBench, spellerContextual, spellerMismatch, langName: name })}
    </section>

    <section class="tab-panel" data-tab-panel="guide" role="tabpanel">
      <div class="guide-layout">
        <aside class="guide-sidebar" aria-label="Grammar Guide contents">
          <input type="search" id="guide-search" class="guide-search" spellcheck="false" autocomplete="off" placeholder="Search guide sections…">
          ${renderTocHtml(guide.tree)}
        </aside>
        <div class="guide-content">
          ${joinGuideSections(guide.records, guideSectionsHtml) || '<div class="panel"><p>No Grammar Guide found for this language.</p></div>'}
        </div>
      </div>
    </section>

    <section class="tab-panel" data-tab-panel="rules" role="tabpanel">
      <div class="panel" id="rules-container">
        <p style="color:var(--text-muted)">Open this tab to load rules and morphology.</p>
      </div>
    </section>

    <section class="tab-panel" data-tab-panel="phonology" role="tabpanel">
      ${renderPhonologyPanel(phonology)}
    </section>

    <section class="tab-panel" data-tab-panel="lexicon" role="tabpanel">
      <div class="panel" id="lexicon-container">
        <p style="color:var(--text-muted)">Open this tab to load the searchable lexicon.</p>
      </div>
    </section>

    <section class="tab-panel" data-tab-panel="sources" role="tabpanel">
      ${renderReadmePanel({ code, readme, guideReadme })}
    </section>

    <section class="tab-panel" data-tab-panel="issues" role="tabpanel">
      ${renderIssuesSection(issues, guide)}
    </section>
  </main>

  <div class="drawer-backdrop" id="drawer-backdrop"></div>
  <aside class="drawer" id="obj-drawer" aria-hidden="true" aria-label="Object inspector">
    <div class="drawer-header">
      <div>
        <div class="drawer-kind" id="drawer-kind">Object</div>
        <h3 class="drawer-title" id="drawer-title"></h3>
        <div class="drawer-subtitle" id="drawer-subtitle"></div>
      </div>
      <button type="button" class="btn btn-sm" id="drawer-close" aria-label="Close inspector">Close</button>
    </div>
    <div class="drawer-body" id="drawer-body"></div>
  </aside>

  <footer class="site-footer">
    <span>Built from <strong>pangloss-public-grammars</strong> · Powered by PanGloss WASM &amp; FieldWorks Linguistic Markdown</span>
    <span><a href="../">All grammars</a> · <a href="LICENSE.txt">${esc(licDisplay)}</a></span>
  </footer>

  <script type="module" src="../assets/phonology.js"></script>
  <script type="module" src="../assets/app.js"></script>
  <script type="module" src="../assets/layout.js"></script>
</body>
</html>
`;
}

function renderIndexPage(grammars) {
  const cardsHtml = grammars
    .map((g) => {
      const licDisplay = LICENCE_DISPLAY[g.licence] || g.licence;
      return (
        `<article class="grammar-card">` +
        `<div class="grammar-card-head">` +
        `<h3><a href="${esc(g.code)}/">${esc(g.name)}</a><span class="lang-code">${esc(g.code)}</span></h3>` +
        `<div class="card-badges"><span class="badge badge-licence">${esc(licDisplay)}</span>${statusBadge(g.status)}</div>` +
        `</div>` +
        `<div class="stat-grid">` +
        `<div class="stat"><span class="stat-val">${g.summary.entries.toLocaleString()}</span><span class="stat-lbl">Entries</span></div>` +
        `<div class="stat"><span class="stat-val">${g.summary.affixes.toLocaleString()}</span><span class="stat-lbl">Affixes</span></div>` +
        `<div class="stat"><span class="stat-val">${g.summary.phonRules}</span><span class="stat-lbl">Phon. rules</span></div>` +
        `<div class="stat"><span class="stat-val">${g.summary.templates}</span><span class="stat-lbl">Templates</span></div>` +
        `<div class="stat"><span class="stat-val">${g.summary.inflClasses}</span><span class="stat-lbl">Infl. classes</span></div>` +
        `<div class="stat"><span class="stat-val">${g.guideStats.totalRecords}</span><span class="stat-lbl">Guide secs</span></div>` +
        `</div>` +
        renderQualityCard(g.quality, `${g.code}/#quality`) +
        `<div class="card-actions">` +
        `<a class="btn btn-primary btn-sm" href="${esc(g.code)}/#try">Try a word</a>` +
        `<a class="btn btn-sm" href="${esc(g.code)}/#guide">Explore grammar</a>` +
        `</div>` +
        `<div class="card-meta-links">` +
        `<a href="${esc(g.code)}/#scratchpad">Scratchpad</a>` +
        `<a href="${esc(g.code)}/#lexicon">Lexicon</a>` +
        `<a href="${esc(g.code)}/#sources">README &amp; Licence</a>` +
        `${g.hasPack ? `<a href="packs/${esc(g.code)}.pgpack" download>.pgpack</a>` : ''}` +
        `<a href="https://github.com/johnml1135/pangloss-public-grammars/tree/main/grammars/${esc(g.code)}" target="_blank" rel="noopener noreferrer">Source</a>` +
        `</div>` +
        `</article>`
      );
    })
    .join('\n');

  const spellerEntries = grammars
    .filter((g) => g.spellerBench)
    .map((g) => ({ code: g.code, name: g.name, bench: g.spellerBench }));
  const home = renderHome(fs.readFileSync(HOME_PATH, 'utf8'), { grammarCount: grammars.length, cardsHtml, spellerEntries });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${home.head}
  <link rel="stylesheet" href="assets/style.css">
  <link rel="stylesheet" href="assets/layout.css">
</head>
<body>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="./">
        <span>PanGloss Public Grammars</span>
        <span class="brand-sub">Open FieldWorks &amp; PanGloss Grammars</span>
      </a>
      <nav class="header-nav">
        <a href="pangloss/">About PanGloss</a>
        <a href="https://github.com/johnml1135/pangloss-public-grammars" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="https://github.com/sillsdev/PanGloss" target="_blank" rel="noopener noreferrer">PanGloss Engine</a>
      </nav>
    </div>
  </header>

  <main class="container">
    ${home.main}
    <p class="muted">${DEMO_NOTE}</p>
  </main>

  <footer class="site-footer">
    <span>Each grammar retains the licence stated in its <code>SOURCES.yaml</code> and <code>LICENSE</code> file.</span>
    ${zipFooter(grammars)}
  </footer>
</body>
</html>
`;
}

function renderPanGlossPage(main) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>About PanGloss — PanGloss Public Grammars</title>
  <link rel="stylesheet" href="../assets/style.css">
  <link rel="stylesheet" href="../assets/layout.css">
</head>
<body>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="../">
        <span>PanGloss Public Grammars</span>
        <span class="brand-sub">/ About PanGloss</span>
      </a>
      <nav class="header-nav">
        <a href="../">All grammars</a>
        <a href="./" aria-current="page">About PanGloss</a>
        <a href="https://github.com/sillsdev/PanGloss" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  </header>

  <main class="container">
    ${main}
  </main>

  <footer class="site-footer">
    <span>PanGloss is MIT licensed. Text taken from its README is shown as published there.</span>
    <span><a href="../">All grammars</a></span>
  </footer>
</body>
</html>
`;
}

function getDirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += getDirSizeBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

async function main() {
  const tStart = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const examplesAll = fs.existsSync(EXAMPLES_PATH)
    ? JSON.parse(fs.readFileSync(EXAMPLES_PATH, 'utf8'))
    : {};

  fs.rmSync(args.out, { recursive: true, force: true });
  ensureDir(args.out);
  fs.writeFileSync(path.join(args.out, '.nojekyll'), '', 'utf8');

  // Copy static browser assets
  copyDirFiles(ASSETS_DIR, path.join(args.out, 'assets'));
  await bundleEditor(path.join(args.out, 'assets'));

  const readSources = (code) => yaml.load(fs.readFileSync(path.join(args.grammars, code, 'SOURCES.yaml'), 'utf8'));

  // Discover non-.example grammar directories that are published
  let langDirs = fs
    .readdirSync(args.grammars, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => !fs.existsSync(path.join(args.grammars, name, '.example')))
    .filter((name) => {
      const sp = path.join(args.grammars, name, 'SOURCES.yaml');
      if (!fs.existsSync(sp)) return true;
      const sources = readSources(name);
      return sources?.published !== false && sources?.outgoing_licence !== 'unknown';
    })
    .sort();

  if (args.langs && args.langs.length) {
    const want = new Set(args.langs);
    langDirs = langDirs.filter((n) => want.has(n));
  }

  // Copy optional WASM bundle and .pgpack files (only for published grammars)
  const wasmFiles = copyDirFiles(args.wasm, path.join(args.out, 'wasm'));
  const hasWasm = wasmFiles.includes('pg_wasm.js') && wasmFiles.some((f) => f.endsWith('.wasm'));
  const allowedLangs = new Set(langDirs);
  const packFiles = copyDirFiles(
    args.packs,
    path.join(args.out, 'packs'),
    (f) => {
      if (f.endsWith('.pgpack')) return allowedLangs.has(f.slice(0, -'.pgpack'.length));
      if (f.endsWith('.cost-table.json')) return allowedLangs.has(f.slice(0, -'.cost-table.json'.length));
      return false;
    },
  );
  const packSet = new Set(packFiles);

  const remote = createRemote({ token: process.env.GITHUB_TOKEN || '' });
  const version = (process.env.PANGLOSS_VERSION || '').trim();
  if (!version) warn('PANGLOSS_VERSION is not set; the PanGloss page will link to GitHub only');
  const pangloss = await loadPanGloss(remote, version);
  ensureDir(path.join(args.out, 'pangloss'));
  fs.writeFileSync(
    path.join(args.out, 'pangloss', 'index.html'),
    renderPanGlossPage(renderPanGlossMain(pangloss)),
    'utf8',
  );

  const releases = await readReleases(remote);
  const builtGrammars = [];
  for (const code of langDirs) {
    const t0 = Date.now();
    const gDir = path.join(args.grammars, code);
    const sources = readSources(code);
    const name = sources.language?.name || code;

    const fwdataPath = findFirstMatching(path.join(gDir, 'project'), (f) => f.endsWith('.fwdata'));
    const guidePath = findFirstMatching(path.join(gDir, 'guide'), (f) => f.startsWith('guide-') && f.endsWith('.fwmd'));
    if (!fwdataPath) {
      console.warn(`SKIP ${code}: no .fwdata file in project/`);
      continue;
    }

    const guideRaw = guidePath
      ? loadGuideFile(guidePath, { vernacular: code, analysis: 'en' })
      : { records: [], tree: [], referencedGuids: [], stats: { totalRecords: 0, rootSections: 0, objectLinks: 0 } };

    const snapshotPath = path.join(args.snapshots, `${code}.json`);
    if (!fs.existsSync(snapshotPath)) {
      throw new Error(`${code}: no PanGloss snapshot. Run: pangloss import <project>.fwdata --out ${snapshotPath}`);
    }
    const named = (err) => {
      throw new Error(`${code}: ${err.message}`);
    };
    const snapshot = await readSnapshot(snapshotPath).catch(named);
    const phonology = buildPhonology(snapshot);

    const issues = await readIssues(fwdataPath);
    const referencedGuids = [...new Set([...guideRaw.referencedGuids, ...issues.referencedGuids])];
    const lexicon = {};
    const entries = readEntries(snapshotPath, { lexicon });
    const extracted = await buildGrammar(snapshot, entries, referencedGuids, lexicon).catch(named);
    Object.assign(extracted.objects, phonologyCards(phonology));
    // The Guide also links to its own list records, which are not part of the grammar.
    const unresolved = referencedGuids.filter((g) => !extracted.objects[g]);
    Object.assign(extracted.objects, await readListRecords(fwdataPath, unresolved, extracted.summary.analysisWs));

    Object.assign(extracted.summary, {
      phonRules: phonology.counts.rules,
      naturalClasses: phonology.counts.naturalClasses,
      phonemes: phonology.counts.phonemes,
    });

    // Compute exact Guide /objects/<guid> resolution rate
    const resolvedLinks = guideRaw.referencedGuids.filter((g) => Boolean(extracted.objects[g])).length;
    const totalLinks = guideRaw.referencedGuids.length;
    const rate = totalLinks > 0 ? ((resolvedLinks / totalLinks) * 100).toFixed(1) : '100.0';

    // Starter examples: curated if available, else sample headwords from lexicon
    let examples = Array.isArray(examplesAll[code]) && examplesAll[code].length
      ? examplesAll[code]
      : extracted.lexicon.rows
          .filter((r) => r[4] === 'stem' && r[1] && !/^[-(]/.test(r[1]) && r[1].length >= 3)
          .slice(0, 6)
          .map((r) => ({ word: r[1], hint: r[2] || r[3] }));

    const sentences = Array.isArray(examplesAll.sentences?.[code]) ? examplesAll.sentences[code] : [];

    const packName = `${code}.pgpack`;
    const hasPack = packSet.has(packName);
    const hasCostTable = packSet.has(`${code}.cost-table.json`);
    const packBytes = hasPack ? fs.statSync(path.join(args.packs, packName)).size : 0;

    // Write per-grammar output directory
    const langOut = path.join(args.out, code);
    const dataOut = path.join(langOut, 'data');
    ensureDir(dataOut);

    const licenseSrc = path.join(gDir, 'LICENSE');
    if (!fs.existsSync(licenseSrc)) {
      throw new Error(`Missing LICENSE file for grammar "${code}"`);
    }
    fs.copyFileSync(licenseSrc, path.join(langOut, 'LICENSE.txt'));

    const meta = {
      code,
      name,
      licence: sources.outgoing_licence,
      summary: extracted.summary,
      guideStats: { ...guideRaw.stats, resolvedLinks, totalLinks },
      examples,
      sentences,
      hasPack,
      hasWasm,
      packBytes,
    };

    fs.writeFileSync(path.join(dataOut, 'meta.json'), JSON.stringify(meta), 'utf8');
    fs.writeFileSync(path.join(dataOut, 'objects.json'), JSON.stringify(extracted.objects), 'utf8');
    fs.writeFileSync(path.join(dataOut, 'rules.json'), JSON.stringify(extracted.rules), 'utf8');
    fs.writeFileSync(path.join(dataOut, 'lexicon.json'), JSON.stringify(extracted.lexicon), 'utf8');
    fs.writeFileSync(path.join(dataOut, 'morph-index.json'), JSON.stringify(extracted.morphIndex), 'utf8');

    const quality = loadQuality({
      root: REPO_ROOT,
      grammarsDir: args.grammars,
      lang: code,
      sources,
      version,
      resultsDir: args.quality,
      invented: args.inventedQuality,
    });
    if (quality.data) {
      ensureDir(path.join(args.out, 'quality'));
      fs.writeFileSync(path.join(args.out, 'quality', `${code}.json`), JSON.stringify(quality.data), 'utf8');
    } else {
      warn(`${code}: quality not measured (${quality.reason})`);
    }

    const spellerFile = path.join(args.speller, `${code}.json`);
    let spellerBench = null;
    let spellerMismatch = null;
    let spellerContextual = null;
    if (fs.existsSync(spellerFile)) {
      const expectedGrammarSha =
        quality.data?.inputs?.grammarSha256 ||
        (version ? inputsOf(REPO_ROOT, code, version, args.grammars).grammarSha256 : undefined);
      let spellerRes = readSpellerBench(spellerFile, code, {
        expectedGrammarSha,
        expectedPanglossVersion: version || undefined,
      });
      if (!spellerRes.data && spellerRes.mismatchKind === 'freshness') {
        const mismatchReason = spellerRes.reason;
        spellerRes = readSpellerBench(spellerFile, code, {
          expectedGrammarSha,
          expectedPanglossVersion: version || undefined,
          allowUnmatched: true,
        });
        if (spellerRes.data) {
          spellerBench = spellerRes.data;
          spellerMismatch = spellerRes.mismatch;
          warn(`${code}: speller benchmark shown as separate snapshot (${mismatchReason})`);
        } else {
          warn(`${code}: speller benchmark ignored (${spellerRes.reason})`);
        }
      } else if (spellerRes.data) {
        spellerBench = spellerRes.data;
      } else {
        warn(`${code}: speller benchmark ignored (${spellerRes.reason})`);
      }
    }
    if (spellerBench) {
      spellerContextual = readContextualBench(args.speller, code);
    }

    const zip = makeProjectZip(gDir, langOut, code);
    const html = renderGrammarPage({
      code,
      name,
      sources,
      guide: guideRaw,
      extracted,
      examples,
      sentences,
      hasPack,
      hasWasm,
      hasCostTable,
      packBytes,
      readme: readText(path.join(gDir, 'README.md')),
      guideReadme: readText(path.join(gDir, 'guide', `README-guide-${code}.md`)),
      issues,
      quality,
      spellerBench,
      spellerContextual,
      spellerMismatch,
      phonology,
      downloads: renderDownloads({ code, zip, pack: hasPack ? { size: packBytes } : null, changed: await readChanged(remote, code), releases }),
    });
    const live = liveWords(html, { code, extracted, phonemes: snapshot.phonology.phonemes.flatMap((p) => (p.representations || []).map((r) => r.form)), pangloss: args.pangloss, pack: path.join(args.packs, packName), warn });
    fs.writeFileSync(path.join(langOut, 'index.html'), screenReaderLanguages(live.html), 'utf8');
    if (live.data) {
      const json = JSON.stringify(live.data);
      fs.writeFileSync(path.join(dataOut, 'words.json'), json, 'utf8');
      console.log(`WORDS ${code}: ${JSON.stringify(live.counts)}, ${live.unique} unique, words.json ${Buffer.byteLength(json)} bytes in ${live.ms}ms`);
    }

    const ms = Date.now() - t0;
    console.log(
      `BUILT ${code}: ${extracted.summary.entries} entries, ${extracted.summary.phonRules} phonRules, ` +
      `${phonology.counts.phonemes} phonemes, ${phonology.counts.naturalClasses} natural classes, ` +
      `${guideRaw.stats.totalRecords} guide secs, objLinks ${resolvedLinks}/${totalLinks} (${rate}%) in ${ms}ms`,
    );

    builtGrammars.push({
      code,
      name,
      licence: sources.outgoing_licence,
      status: sources.status,
      summary: extracted.summary,
      guideStats: guideRaw.stats,
      hasPack,
      hasZip: Boolean(zip),
      quality,
      spellerBench,
    });
  }

  fs.writeFileSync(path.join(args.out, 'index.html'), renderIndexPage(builtGrammars), 'utf8');

  const totalSizeMb = (getDirSizeBytes(args.out) / (1024 * 1024)).toFixed(2);
  console.log(
    `DONE: ${builtGrammars.length} grammar(s), total output ${totalSizeMb} MB in ${Date.now() - tStart}ms -> ${args.out}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
