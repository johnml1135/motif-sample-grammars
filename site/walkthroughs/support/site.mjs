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
/** The grammar that walkthroughs of one grammar use: the smallest pack among those with example words. */
export const smallest = () => [...SMALL].filter((g) => g.examples.length).sort((a, b) => a.packBytes - b.packBytes)[0];

// What a grammar has is read from its own data. A walkthrough of something it does not have says so
// (`notWalked`); something its data says it has, and the page does not show, is a failure.
export const hasGuide = (g) => g.guideStats.totalRecords > 0;
export const hasGuideLinks = (g) => g.guideStats.resolvedLinks > 0;
export const hasPhonemes = (g) => g.summary.phonemes > 0;
export const hasExamples = (g) => g.examples.length > 0;
/** Whether the grammar's folder holds a Guide, whatever the build made of it. */
export const hasGuideSource = (code) => fs.existsSync(path.join(REPO_ROOT, 'grammars', code, 'guide', `guide-${code}.fwmd`));

/** Put in the run's report, for the reporter to print: `what` was not walked, and why. */
export const notWalked = (test, what, why) => test.info().annotations.push({ type: 'not walked', description: `${what}: ${why}` });

export const lexiconRows = (code) => new Map(data(code, 'lexicon').rows.map((r) => [r[0].toLowerCase(), r]));

const letters = (word) => [...new Intl.Segmenter().segment(word)].map((s) => s.segment);
/** The grammar's example words; a single one stands twice, for the walkthroughs that need two. */
export const exampleWords = (grammar) => {
  const words = grammar.examples.map((e) => e.word);
  return words.length === 1 ? [words[0], words[0]] : words;
};

/** A string in the grammar's own letters that no grammar should read as a word. */
export const nonsense = (grammar) => letters(exampleWords(grammar)[0])[0].repeat(9);

/** Stems of five letters or more, taken from all through the lexicon. */
function longStems(code, count) {
  const forms = data(code, 'lexicon')
    .rows.map((r) => r[1])
    .filter((form) => /^[\p{L}\p{M}]+$/u.test(form) && letters(form).length >= 5);
  return Array.from({ length: Math.min(count, forms.length) }, (_, i) => forms[Math.floor((i * forms.length) / count)]);
}

/**
 * Likely misspellings: one letter left out, or two changed round, of the grammar's own examples, and
 * of lexicon stems where the examples are too short or too few.
 */
export function typos(grammar) {
  const made = [];
  for (const word of [...exampleWords(grammar), ...longStems(grammar.code, 4)]) {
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
  const records = new Set();
  for (const [tag] of html.matchAll(/<article\b[^>]*>/g)) {
    if (!/\bclass="[^"]*\bguide-section\b[^"]*"/.test(tag)) continue;
    const match = /\bdata-record="([^"]+)"/.exec(tag);
    if (match) records.add(match[1].toLowerCase());
  }
  return [...html.matchAll(/<a\b[^>]*\bdata-guid="([^"]+)"/g)].some((m) => records.has(m[1].toLowerCase()));
};
