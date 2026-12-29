// What the walkthroughs expect, read from the built site itself: grammars change weekly, so no
// word, gloss or count is written into a walkthrough.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sizeToConfirm } from '../../assets/pack-size.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const SITE_DIR = path.resolve(process.env.SITE_TEST_DIR || path.join(REPO_ROOT, '_site'));

if (!fs.existsSync(path.join(SITE_DIR, 'index.html'))) {
  throw new Error(`No built site at ${SITE_DIR}. Build it first, or set SITE_TEST_DIR (see walkthroughs/README.md).`);
}

export const readText = (relative) => fs.readFileSync(path.join(SITE_DIR, relative), 'utf8');
export const exists = (relative) => fs.existsSync(path.join(SITE_DIR, relative));
/** Whether the grammar's Guide and Issues mark words of the language that open a card. */
export const hasWords = (code) => exists(`${code}/data/words.json`);

/** The tabs a grammar's page was built with. */
export const tabIds = (code) => [...new Set([...readText(`${code}/index.html`).matchAll(/class="tab-btn[^"]*"[^>]*data-tab="([^"]+)"/g)].map((m) => m[1]))];

export const data = (code, name) => JSON.parse(readText(`${code}/data/${name}.json`));

export const GRAMMARS = fs
  .readdirSync(SITE_DIR)
  .filter((code) => exists(`${code}/data/meta.json`))
  .sort()
  .map((code) => data(code, 'meta'));

export const LIVE = GRAMMARS.filter((g) => g.hasPack && g.hasWasm);
if (!LIVE.length) throw new Error(`${SITE_DIR} was built without packs or WASM, so there is nothing to walk through.`);

/** Grammars whose parser loads by itself, and those whose page asks first. */
export const SMALL = LIVE.filter((g) => !sizeToConfirm(g.packBytes));
export const LARGE = LIVE.filter((g) => sizeToConfirm(g.packBytes));
export const smallest = () => [...SMALL].sort((a, b) => a.packBytes - b.packBytes)[0];

export const lexiconRows = (code) => new Map(data(code, 'lexicon').rows.map((r) => [r[0].toLowerCase(), r]));

const letters = (word) => [...new Intl.Segmenter().segment(word)].map((s) => s.segment);
export const exampleWords = (grammar) => grammar.examples.map((e) => e.word);

/** A string in the grammar's own letters that no grammar should read as a word. */
export const nonsense = (grammar) => letters(exampleWords(grammar)[0])[0].repeat(9);

/** Likely misspellings of the grammar's own examples: one letter left out, or two changed round. */
export function typos(grammar) {
  const made = [];
  for (const word of exampleWords(grammar)) {
    const g = letters(word);
    if (g.length < 5) continue;
    const mid = Math.floor(g.length / 2);
    made.push([...g.slice(0, mid), ...g.slice(mid + 1)].join(''));
    made.push([...g.slice(0, mid - 1), g[mid], g[mid - 1], ...g.slice(mid + 1)].join(''));
  }
  const real = new Set(exampleWords(grammar));
  return [...new Set(made)].filter((w) => !real.has(w)).slice(0, 8);
}

/** Whether a section of the grammar's Guide links to another of its sections. */
export const hasSectionLinks = (code) => {
  const html = fs.readFileSync(path.join(SITE_DIR, code, 'index.html'), 'utf8');
  const records = new Set([...html.matchAll(/<article\b[^>]*\sdata-record="([^"]+)"[^>]*\sclass="guide-section/g)].map((m) => m[1]));
  return [...html.matchAll(/<a\b[^>]*\sdata-guid="([^"]+)"/g)].some((m) => records.has(m[1].toLowerCase()));
};
