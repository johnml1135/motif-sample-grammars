import MarkdownIt from 'markdown-it';
import yaml from 'js-yaml';
import { esc } from './html.mjs';
import { renderSpellerScoreboard } from './speller-bench.mjs';

// The home page's words are in content/home.md. `{{grammars}}` becomes the number of grammars and
// a paragraph holding only `{{cards}}` becomes the grammar cards; that section gets id="grammars".
const CARDS = '<p>{{cards}}</p>';

const md = new MarkdownIt({ html: true });

md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  if (/^https?:/.test(tokens[i].attrGet('href'))) {
    tokens[i].attrSet('target', '_blank');
    tokens[i].attrSet('rel', 'noopener noreferrer');
  }
  return self.renderToken(tokens, i, options);
};
md.renderer.rules.blockquote_open = () => '<div class="notice">\n';
md.renderer.rules.blockquote_close = () => '</div>\n';

// Column and row headers, so a screen reader can name each table cell.
md.core.ruler.push('table_headers', (state) => {
  let header = null;
  state.tokens.forEach((token, i) => {
    if (token.type === 'th_open') token.attrSet('scope', 'col');
    if (token.type === 'td_open' && state.tokens[i - 1].type === 'tr_open') {
      header = token;
      token.type = 'th_open';
      token.tag = 'th';
      token.attrSet('scope', 'row');
    } else if (token.type === 'td_close' && header) {
      header = null;
      token.type = 'th_close';
      token.tag = 'th';
    }
  });
});

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function renderHome(source, { grammarCount, cardsHtml, spellerEntries = [] }) {
  const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, '\n'));
  const { title, description } = yaml.load(front);
  const count = `${grammarCount} ${grammarCount === 1 ? 'grammar' : 'grammars'}`;
  const [intro, ...sections] = body.replaceAll('{{grammars}}', count).split(/^(?=## )/m);
  const scoreboardHtml = renderSpellerScoreboard(spellerEntries);

  const sectionsHtml = [];
  for (const text of sections) {
    const [, heading, rest] = /^## (.+)\n([\s\S]*)$/.exec(text);
    const inner = md.render(rest);
    const hasCards = inner.includes(CARDS);
    const id = hasCards ? 'grammars' : slug(heading);
    sectionsHtml.push(
      `<section id="${id}" class="home-section${hasCards ? '' : ' panel home-text'}" aria-labelledby="${id}-heading">\n` +
      `<h2 id="${id}-heading">${md.renderInline(heading)}</h2>\n` +
      inner.replace(CARDS, () => `<div class="grammar-grid">\n${cardsHtml}\n</div>`) +
      `</section>`,
    );
    if (hasCards && scoreboardHtml) sectionsHtml.push(scoreboardHtml);
  }

  return {
    head: `<title>${esc(title)}</title>\n  <meta name="description" content="${esc(description)}">`,
    main: `<div class="hero home-text">\n${md.render(intro)}</div>\n${sectionsHtml.join('\n')}`,
  };
}
