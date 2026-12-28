import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderReadmePanel } from '../lib/readme.mjs';

const GRAMMARS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../grammars');
const text = (html) =>
  html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('every README line of words reaches the tab, without comments or raw HTML', () => {
  for (const code of fs.readdirSync(GRAMMARS)) {
    const file = path.join(GRAMMARS, code, 'README.md');
    if (!fs.existsSync(file)) continue;
    const readme = fs.readFileSync(file, 'utf8');
    const shown = text(renderReadmePanel({ code, readme, guideReadme: '' }));
    assert.doesNotMatch(shown, /Generated from|<!--/);
    // Table cells hold the notices and the untraced-entry counts.
    for (const line of readme.split('\n').filter((l) => l.startsWith('|') && !/^\|[\s|:-]+$/.test(l))) {
      for (const cell of line.split(' | ')) {
        const plain = cell.replace(/^\|\s*|\s*\|$/g, '').replace(/\[([\s\S]*?)\]\([^\s]*\)/g, '$1').replace(/[`*]/g, '');
        assert.ok(shown.includes(plain), `${code}: ${plain.slice(0, 80)}`);
      }
    }
  }
});

test('every README notice paragraph, heading and list item reaches the tab', () => {
  const words = (s) => s.replace(/\s+/g, ' ').trim();
  for (const code of fs.readdirSync(GRAMMARS)) {
    const file = path.join(GRAMMARS, code, 'README.md');
    if (!fs.existsSync(file)) continue;
    const readme = fs.readFileSync(file, 'utf8');
    const shown = words(text(renderReadmePanel({ code, readme, guideReadme: '' })));
    const blocks = readme
      .replace(/<!--[\s\S]*?-->/g, '')
      .split(/\n\s*\n|\n(?=[-*#] )/)
      .map((b) => b.trim())
      .filter((b) => b && !b.startsWith('|'));
    assert.ok(blocks.some((b) => !b.startsWith('#')), `${code}: no paragraphs found`);
    for (const block of blocks) {
      const plain = words(
        block.replace(/^(?:#+|[-*])\s+/, '').replace(/\[([\s\S]*?)\]\([^\s]*\)/g, '$1').replace(/[`*]/g, ''),
      );
      assert.ok(shown.includes(plain), `${code}: ${plain.slice(0, 80)}`);
    }
  }
});

test('README links are resolved and the licence link stays on the site', () => {
  const html = renderReadmePanel({ code: 'x', readme: '# T\n\n[l](LICENSE) [s](SOURCES.yaml) <b>raw</b>', guideReadme: '' });
  assert.match(html, /<h2>T<\/h2>/);
  assert.match(html, /href="LICENSE\.txt"/);
  assert.match(html, /blob\/main\/grammars\/x\/SOURCES\.yaml"/);
  assert.doesNotMatch(html, /<b>/);
});
