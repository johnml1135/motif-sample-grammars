import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHome } from '../lib/home.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = fs.readFileSync(path.join(SITE, 'content/home.md'), 'utf8');
const CARDS = '<article class="grammar-card"><h3>Card</h3></article>';
const render = (grammarCount) => renderHome(SOURCE, { grammarCount, cardsHtml: CARDS });
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

test('the home page has a title and description, one h1, and a labelled section per heading', () => {
  const { head, main } = render(3);
  assert.match(head, /<title>[^<]+<\/title>/);
  assert.match(head, /<meta name="description" content="[^"]{50,}">/);
  assert.equal(main.match(/<h1>/g).length, 1);
  const sections = [...main.matchAll(/<section id="([^"]+)"[^>]*aria-labelledby="([^"]+)">\s*<h2 id="([^"]+)"/g)];
  assert.equal(sections.length, main.match(/<h2/g).length);
  assert.ok(sections.every(([, id, label, headingId]) => id && label === headingId));
  assert.equal(new Set(sections.map((s) => s[1])).size, sections.length);
  assert.match(main, /<th scope="col">/);
  assert.match(main, /<th scope="row">/);
});

test('the grammar count comes from the build and the cards sit in the section the top link jumps to', () => {
  const { main } = render(7);
  assert.match(main, />7 grammars, /);
  assert.match(render(1).main, />1 grammar, /);
  assert.doesNotMatch(main, /\{\{|\}\}/);
  const jump = main.indexOf('href="#grammars"');
  assert.ok(jump > 0 && jump < main.indexOf('<h2'), 'the jump link comes before the first section');
  assert.match(main.slice(main.indexOf('<section id="grammars"')).split('</section>')[0], /class="grammar-grid">\s*<article/);
});

test('links are anchors on the page, pages of this site, mail, or external links that open safely', () => {
  const { main } = render(2);
  for (const href of hrefs(main)) {
    if (href.startsWith('#')) assert.ok(main.includes(`id="${href.slice(1)}"`), href);
    else if (!/^(https:|mailto:)/.test(href)) {
      const dir = href.split('#')[0];
      assert.ok(dir === 'pangloss/' || fs.existsSync(path.join(SITE, '..', 'grammars', dir, 'project')), href);
    }
  }
  for (const [tag] of main.matchAll(/<a [^>]*href="https:[^>]*>/g)) assert.match(tag, /rel="noopener noreferrer"/);
});
