// The "README & Licence" tab: a grammar's README as published, then its Guide export note.
import MarkdownIt from 'markdown-it';
import { SITE_REPO } from './html.mjs';

function render(source, baseUrl) {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.core.ruler.push('readme_links', (state) => {
    for (const block of state.tokens) {
      // The page already has its h1.
      if (block.type === 'heading_open' || block.type === 'heading_close') {
        block.tag = `h${Math.min(Number(block.tag.slice(1)) + 1, 6)}`;
      }
      for (const tok of block.children || []) {
        if (tok.type !== 'link_open') continue;
        const href = tok.attrGet('href');
        if (/^(\.\.?\/)*LICENSE$/.test(href)) {
          tok.attrSet('href', 'LICENSE.txt');
        } else if (!href.startsWith('#')) {
          tok.attrSet('href', new URL(href, baseUrl).href);
          tok.attrSet('target', '_blank');
          tok.attrSet('rel', 'noopener noreferrer');
        }
      }
    }
  });
  md.renderer.rules.table_open = () =>
    '<div class="data-table-wrap" role="region" aria-label="Table" tabindex="0"><table class="data-table">\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  return md.render(source.replace(/<!--[\s\S]*?-->/g, ''));
}

export function renderReadmePanel({ code, readme, guideReadme }) {
  const base = `https://github.com/${SITE_REPO}/blob/main/grammars/${encodeURIComponent(code)}/`;
  return (
    `<div class="panel prose">` +
    (readme ? render(readme, base) : `<p>This grammar has no README.</p>`) +
    `<p><a class="btn btn-sm" href="LICENSE.txt">View the full licence text</a></p>` +
    `</div>` +
    (guideReadme
      ? `<details class="panel prose"><summary>About the Grammar Guide export</summary>${render(guideReadme, `${base}guide/`)}</details>`
      : '')
  );
}
