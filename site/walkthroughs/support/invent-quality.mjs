// Quality results that nobody measured, for pull requests only: a pull request has no measured
// results, and without them the measured Quality panel and home card would first be seen by the
// build that publishes. They are marked `invented`, and the site build leaves such a file alone
// unless it is given --invented-quality, which the publishing workflow never does.
//   PANGLOSS_VERSION=v1.2.3 node walkthroughs/support/invent-quality.mjs DIR
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { inputsOf, loadCorpora } from '../../lib/quality.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// Long figures, so that they take the room the longest real ones would.
const share = (covered, total) => ({ covered, total });
const row = (covered) => ({
  types: share(covered * 1000 + 321, 1234567),
  tokens: share(covered * 10000 + 4321, 12345678),
  capped: 12,
  timedOut: 3,
  skipped: 1,
});
const counts = { types: 1234, tokens: 56789 };

const heldRow = (id) => ({
  id,
  before: { ...row(701), fixed: counts, unread: counts },
  after: { ...row(902), fixed: counts, unread: counts },
  states: Object.fromEntries(['parses', 'needsStem', 'grammarGap', 'setAside', 'notJudged'].map((state) => [state, counts])),
  limited: counts,
  judges: { agent: 1500, person: 20 },
  stemsAdded: 1200,
  namesAdded: 340,
  alreadyInGrammar: 5,
  droppedStems: 2,
  staleFixes: 1,
  staleGaps: 1,
  numerals: 40,
});

function isPublished(root, lang) {
  const sp = path.join(root, 'grammars', lang, 'SOURCES.yaml');
  if (!fs.existsSync(sp)) return true;
  const sources = yaml.load(fs.readFileSync(sp, 'utf8'));
  return sources?.published !== false && sources?.outgoing_licence !== 'unknown';
}

/**
 * Write invented results into `dir` for every published grammar with word lists but the first,
 * which is left unmeasured so that a page saying so is walked too. Returns the grammars written.
 */
export function inventQuality(dir, { version, root = ROOT }) {
  const corpora = loadCorpora(root);
  const [, ...langs] = [...new Set(corpora.map((c) => c.lang))].filter((l) => isPublished(root, l)).sort();
  fs.mkdirSync(dir, { recursive: true });
  for (const lang of langs) {
    const mine = corpora.filter((c) => c.lang === lang);
    const listed = mine.filter((c) => c.group !== 'heldout');
    const held = mine.filter((c) => c.group === 'heldout');
    const head = { schema: 1, invented: true, language: lang, inputs: inputsOf(root, lang, version), date: '2000-01-01' };
    const main = {
      ...head,
      sources: listed.map((c, i) => ({ id: c.id, ...row(610 + i) })),
      groups: Object.fromEntries([...new Set(listed.map((c) => c.group))].map((group, i) => [group, row(820 + i)])),
      nonWords: { accepted: 7, total: 1000 },
    };
    fs.writeFileSync(path.join(dir, `quality-${lang}.json`), JSON.stringify(main));
    if (held.length) {
      fs.writeFileSync(path.join(dir, `quality-heldout-${lang}.json`), JSON.stringify({ ...head, heldOut: held.map((c) => heldRow(c.id)) }));
    }
  }
  return langs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir] = process.argv.slice(2);
  const version = (process.env.PANGLOSS_VERSION || '').trim();
  if (!dir || !version) throw new Error('usage: PANGLOSS_VERSION=... node invent-quality.mjs DIR');
  console.log(`invented quality results for ${inventQuality(path.resolve(dir), { version }).join(', ')} in ${dir}`);
}
