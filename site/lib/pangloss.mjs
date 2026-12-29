// The /pangloss/ page. Facts that change between releases (description, benchmark tables,
// download links) are read at build time from the PanGloss release named by PANGLOSS_VERSION.
import MarkdownIt from 'markdown-it';
import { esc, extLink } from './html.mjs';

const REPO = 'sillsdev/PanGloss';
const GITHUB = `https://github.com/${REPO}`;

const blobBase = (ref) => `${GITHUB}/blob/${ref}/`;
const rawBase = (ref) => `https://raw.githubusercontent.com/${REPO}/${ref}/`;

export function resolveRepoUrl(href, ref, { image = false } = {}) {
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (href.startsWith('#')) return `${blobBase(ref)}README.md${href}`;
  const relative = href.replace(/^\/+/, '');
  return new URL(relative, image ? rawBase(ref) : blobBase(ref)).href;
}

export function renderRepoMarkdown(source, ref) {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.core.ruler.push('repo_links', (state) => {
    for (const block of state.tokens) {
      for (const tok of block.children || []) {
        if (tok.type === 'link_open') {
          tok.attrSet('href', resolveRepoUrl(tok.attrGet('href'), ref));
          tok.attrSet('target', '_blank');
          tok.attrSet('rel', 'noopener noreferrer');
        } else if (tok.type === 'image') {
          tok.attrSet('src', resolveRepoUrl(tok.attrGet('src'), ref, { image: true }));
        }
      }
    }
  });
  md.renderer.rules.table_open = () =>
    '<div class="data-table-wrap" role="group" aria-label="Table" tabindex="0"><table class="data-table">\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  return md.render(source);
}

/** The body of a `## title` section, ignoring `##` lines inside code fences. */
export function readmeSection(readme, title) {
  const lines = readme.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inside = false;
  let fenced = false;
  for (const line of lines) {
    if (line.startsWith('```')) fenced = !fenced;
    if (!fenced && /^##? /.test(line)) {
      if (inside) break;
      inside = line.slice(line.indexOf(' ') + 1).trim() === title;
      continue;
    }
    if (inside) out.push(line);
  }
  return out.join('\n').trim();
}

/** The Performance text up to and including the generated block, verbatim; '' without markers. */
export function benchmarkMarkdown(readme) {
  const section = readmeSection(readme, 'Performance');
  const m = /^([\s\S]*?)<!--\s*bench:begin\s*-->([\s\S]*?)<!--\s*bench:end\s*-->/.exec(section);
  return m && m[2].includes('|') ? `${m[1].trim()}\n\n${m[2].trim()}` : '';
}

const firstParagraph = (markdown) => markdown.split(/\n\s*\n/)[0] || '';

const PLATFORMS = [
  [/linux-x64/, 'Linux, x86-64'],
  [/linux-arm64/, 'Linux, ARM64'],
  [/osx-arm64/, 'macOS, Apple silicon'],
  [/osx-x64/, 'macOS, Intel'],
  [/win-x64/, 'Windows, x86-64'],
  [/win-arm64/, 'Windows, ARM64'],
  [/wasm-web/, 'WebAssembly package for browsers'],
];

/** Read the release's README and asset list. Either may be null when the fetch fails. */
export async function loadPanGloss(remote, version) {
  if (!version) return { version: '', readme: null, assets: null };
  const tag = encodeURIComponent(version);
  const [readme, release] = await Promise.all([
    remote.text(`${rawBase(tag)}README.md`),
    remote.api(`repos/${REPO}/releases/tags/${tag}`),
  ]);
  return { version, readme, assets: Array.isArray(release?.assets) ? release.assets : null };
}

function renderDownloads(assets, releaseUrl) {
  if (!assets?.length) {
    return `<p>Download the binaries from ${extLink(releaseUrl, 'the release page on GitHub')}.</p>`;
  }
  const rows = assets
    .map((a) => {
      const platform = PLATFORMS.find(([re]) => re.test(a.name))?.[1] || 'Other file';
      const size = a.size ? `${(a.size / (1024 * 1024)).toFixed(1)} MB` : '';
      return `<tr><td>${esc(platform)}</td><td>${extLink(a.browser_download_url, a.name)}</td><td>${esc(size)}</td></tr>`;
    })
    .join('');
  return (
    `<div class="data-table-wrap" role="group" aria-label="Downloads" tabindex="0"><table class="data-table">` +
    `<thead><tr><th>Platform</th><th>File</th><th>Size</th></tr></thead><tbody>${rows}</tbody></table></div>` +
    `<p>All files and notes: ${extLink(releaseUrl, 'release page')}.</p>`
  );
}

const EMBED_EXAMPLE = `const mod = await import('./wasm/pg_wasm.js');
await mod.default();
const bytes = new Uint8Array(await (await fetch('./packs/tur.pgpack')).arrayBuffer());
const builder = new mod.PanGlossSessionBuilder();
const session = (builder.addPack(bytes, null) || builder).build();
const answer = JSON.parse(session.call(JSON.stringify(
  { id: '1', op: 'parse', word: 'evlerimizde', analyses: true })));
console.log(answer.analyses);
session.free();`;

/** Which PanGloss the published tables were timed with, and how that compares with this site's. */
function measuredNote(tables, version) {
  const measured = /PanGloss v(\d+\.\d+\.\d+)/.exec(tables)?.[1];
  if (!measured) return '';
  const differs =
    version && version.replace(/^v/, '') !== measured
      ? ` This differs from the version this site uses, ${esc(version)}, which these tables do not measure.`
      : '';
  return `<p><strong>These tables were measured with PanGloss v${measured}.</strong>${differs}</p>`;
}

export function renderPanGlossMain({ version, readme, assets }) {
  const ref = version ? encodeURIComponent(version) : 'main';
  const releaseUrl = version ? `${GITHUB}/releases/tag/${ref}` : `${GITHUB}/releases/latest`;
  const readmeUrl = `${blobBase(ref)}README.md`;
  const doc = (path, label) => extLink(`${blobBase(ref)}${path}`, label);
  const fromReadme = (markdown, anchor) =>
    markdown
      ? renderRepoMarkdown(markdown, ref)
      : `<p>${extLink(`${readmeUrl}#${anchor}`, 'Read this in the PanGloss README on GitHub')}.</p>`;
  const section = (title) => (readme ? readmeSection(readme, title) : '');
  const block = (id, heading, body) =>
    `<section class="panel prose" aria-labelledby="${id}"><h2 id="${id}">${esc(heading)}</h2>${body}</section>`;

  const lede = readme
    ? renderRepoMarkdown(firstParagraph(readmeSection(readme, 'PanGloss')), ref)
    : `<p>PanGloss parses words with a FieldWorks (FLEx) grammar. ${extLink(readmeUrl, 'Read about it on GitHub')}.</p>`;

  const blocks = [
    ['uses', 'What you can do with it', fromReadme(section('What you can do'), 'what-you-can-do')],
    ['inputs', 'Grammar inputs', fromReadme(section('Grammar inputs'), 'grammar-inputs')],
    ['runs', 'Where it runs', fromReadme(section('Where it runs'), 'where-it-runs')],
    [
      'embed',
      'Embed it in a web page',
      `<p>The <a href="../">grammar pages on this site</a> run PanGloss this way: a WebAssembly module and one <code>.pgpack</code> file per grammar, with no server-side parsing.</p>` +
        `<pre><code>${esc(EMBED_EXAMPLE)}</code></pre>` +
        `<p>Parsing blocks the calling thread, so run it in a Web Worker, as ${extLink('https://github.com/johnml1135/pangloss-public-grammars/blob/main/site/assets/pangloss-worker.js', "this site's worker")} does. A pack can be too large for the browser build to load. The ${doc('docs/integrator-guide.md', 'integrator guide')} covers WebAssembly, the C ABI and the resident subprocess.</p>`,
    ],
    [
      'downloads',
      'Downloads and quick start',
      renderDownloads(assets, releaseUrl) + (section('Quick start') ? renderRepoMarkdown(section('Quick start'), ref) : ''),
    ],
    [
      'performance',
      'Performance',
      measuredNote(readme ? benchmarkMarkdown(readme) : '', version) +
        fromReadme(readme ? benchmarkMarkdown(readme) : '', 'performance') +
        `<p>Source: ${extLink(`${readmeUrl}#performance`, 'PanGloss README, Performance')}.</p>`,
    ],
    [
      'differences',
      'Differences from HermitCrab',
      fromReadme(section('Correctness and parity'), 'correctness-and-parity') +
        `<p>${doc('docs/divergences/README.md', 'The full list of known differences')}.</p>`,
    ],
    [
      'docs',
      'Documentation',
      `<ul>` +
        `<li>${doc('docs/pitch/dist/PanGloss-in-Brief.pdf', 'PanGloss in Brief (PDF)')}</li>` +
        `<li>${doc('docs/README.md', 'All documentation by topic')}</li>` +
        `<li>${doc('docs/cli.md', 'Command line')}</li>` +
        `<li>${doc('docs/integrator-guide.md', 'Integrator guide')}</li>` +
        `<li>${doc('docs/deployment.md', 'Deployment')}</li>` +
        `<li>${extLink(GITHUB, 'Source code')}</li>` +
        `</ul>`,
    ],
  ];

  const missing = !readme
    ? `<p class="notice">Some text on this page could not be loaded from GitHub when the site was built. The links go to the originals.</p>`
    : '';

  return (
    `<section class="hero"><h1>PanGloss</h1>${lede}` +
    `<p>${version ? `This page describes release <strong>${extLink(releaseUrl, version)}</strong>, the release this site uses.` : ''} ` +
    `${doc('docs/pitch/dist/PanGloss-in-Brief.pdf', 'PanGloss in Brief (PDF)')}</p></section>` +
    missing +
    `<button type="button" class="surprise">Surprise</button>` +
    `<nav class="page-toc" aria-label="On this page"><ul>${blocks.map(([id, h]) => `<li><a href="#${id}">${esc(h)}</a></li>`).join('')}</ul></nav>` +
    blocks.map(([id, h, body]) => block(id, h, body)).join('\n')
  );
}
