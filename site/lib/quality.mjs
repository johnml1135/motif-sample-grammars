// Measured quality per grammar: reads the JSON written by tools/quality.py and renders it.
// A result is shown only when it was made from exactly the inputs of this build.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { esc, extLink } from './html.mjs';

// Which share the letter is given for: 'types' (distinct words) or 'tokens' (running words).
export const GRADE_BASIS = 'types';

const GRADES = [[99, 'A'], [95, 'B'], [90, 'C'], [80, 'D']];
const BASIS_LABEL = { types: 'distinct words', tokens: 'running words' };
const GROUP_LABEL = { nt: 'New Testament', other: 'Other text' };
const RELATION_LABEL = {
  built: 'built from this text',
  'built-revision': 'built from an earlier version of this text',
  consulted: 'consulted while building the grammar',
  independent: 'held out: not used to build the grammar',
  unknown: 'unknown: not in the grammar’s source list',
};
export const NOT_MEASURED = 'Not measured for this build';

export function grade(covered, total) {
  const hit = GRADES.find(([min]) => covered * 100 >= min * total);
  return hit ? hit[1] : 'Unusable';
}

// Rounded down, so that a figure never reads as reaching a grade boundary it is below.
export function percent(covered, total) {
  return `${(Math.floor((covered * 1000) / total) / 10).toFixed(1)}%`;
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const fileSha256 = (file) => sha256(fs.readFileSync(file));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function loadCorpora(root) {
  const file = path.join(root, 'quality', 'corpora.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).corpora : [];
}

function filesUnder(dir, prefix = '') {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesUnder(dir, name) : [name];
  });
}

// The same hashes as inputs_of in tools/quality.py.
export function inputsOf(root, lang, version, grammarsDir = path.join(root, 'grammars')) {
  const project = path.join(grammarsDir, lang, 'project');
  const grammar = filesUnder(project)
    .sort()
    .map((name) => `${name}\t${fileSha256(path.join(project, name))}\n`)
    .join('');
  const lists = loadCorpora(root)
    .filter((c) => c.lang === lang)
    .sort(byId)
    .map((c) => `${c.id}\t${c.group}\t${fileSha256(path.join(root, 'quality', 'wordlists', `${c.id}.tsv.gz`))}\n`)
    .join('');
  return {
    grammarSha256: sha256(grammar),
    pangloss: version.replace(/^v/, ''),
    wordlistsSha256: sha256(lists),
    scriptSha256: fileSha256(path.join(root, 'tools', 'quality.py')),
  };
}

const isCount = (n) => Number.isInteger(n) && n >= 0;
const isShare = (s) => isCount(s?.covered) && isCount(s?.total) && s.total > 0 && s.covered <= s.total;
const isRow = (row) =>
  isShare(row?.types) && isShare(row?.tokens) && ['capped', 'timedOut', 'skipped'].every((k) => isCount(row[k]));

// Returns { data } when the file is a complete result for these inputs, else { reason }.
export function readResult(file, lang, expected, corpora) {
  if (!fs.existsSync(file)) return { reason: 'no result file' };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { reason: 'the result file is not JSON' };
  }
  if (data?.schema !== 1 || data.language !== lang) return { reason: 'the result file is for something else' };
  const stale = Object.keys(expected).filter((k) => data.inputs?.[k] !== expected[k]);
  if (stale.length) return { reason: `made from other inputs (${stale.join(', ')})` };
  const ids = (list) => list.map((c) => c.id).sort().join();
  const groups = [...new Set(corpora.map((c) => c.group))];
  const complete =
    Array.isArray(data.sources) &&
    ids(data.sources) === ids(corpora) &&
    data.sources.every(isRow) &&
    groups.every((g) => isRow(data.groups?.[g])) &&
    isCount(data.nonWords?.accepted) &&
    data.nonWords.total > 0 &&
    typeof data.date === 'string';
  return complete ? { data } : { reason: 'the result file is incomplete' };
}

// How the grammar stands to a text, from the `use` its SOURCES.yaml records.
export function relationOf(corpus, sources, corpora) {
  const entries = (sources?.sources || []).filter((s) => {
    const text = `${s.url || ''} ${s.name || ''}`.toLowerCase();
    return corpus.sourceMatch.some((m) => text.includes(m.toLowerCase()));
  });
  if (entries.some((s) => s.use === 'copied')) return 'built';
  const original = corpora.find((c) => c.id === corpus.revisionOf);
  if (original && relationOf(original, sources, corpora) === 'built') return 'built-revision';
  if (!entries.length) return 'unknown';
  return entries.some((s) => /held[- ]out/i.test(`${s.name || ''} ${s.copied || ''}`)) ? 'independent' : 'consulted';
}

const isBuilt = (relation) => relation === 'built' || relation === 'built-revision';

// Everything a page needs for one grammar; `data` is null when there is no current result.
export function loadQuality({ root, grammarsDir, lang, sources, version, resultsDir }) {
  const corpora = loadCorpora(root).filter((c) => c.lang === lang);
  if (!corpora.length || !version) return { data: null, reason: 'no word lists or no PanGloss version', rows: [] };
  const file = path.join(resultsDir, `quality-${lang}.json`);
  const { data = null, reason } = readResult(file, lang, inputsOf(root, lang, version, grammarsDir), corpora);
  const all = loadCorpora(root);
  const rows = corpora.map((c) => ({
    ...c,
    relation: relationOf(c, sources, all),
    result: data?.sources.find((s) => s.id === c.id) || null,
  }));
  return { data, reason, rows };
}

function groupSummary(quality, group) {
  const rows = quality.rows.filter((r) => r.group === group);
  const built = rows.some((r) => isBuilt(r.relation));
  const relations = [...new Set(rows.map((r) => r.relation))];
  const note = built
    ? 'includes text the grammar was built from'
    : relations.map((r) => RELATION_LABEL[r]).join('; ');
  return { rows, built, note, result: quality.data.groups[group] };
}

const share = (result, basis) => percent(result[basis].covered, result[basis].total);
const otherBasis = GRADE_BASIS === 'types' ? 'tokens' : 'types';

function gradeMark(result, built, note) {
  if (built) return `<span class="quality-built">${esc(note)}</span>`;
  const letter = grade(result[GRADE_BASIS].covered, result[GRADE_BASIS].total);
  return `<span class="grade grade-${letter.toLowerCase()}">${letter}</span>`;
}

const groupsOf = (quality) => Object.keys(GROUP_LABEL).filter((g) => quality.rows.some((r) => r.group === g));

export function renderQualityCard(quality, href) {
  const body = quality.data
    ? groupsOf(quality)
        .map((group) => {
          const s = groupSummary(quality, group);
          const mark = s.built
            ? gradeMark(s.result, true, 'built from this text')
            : gradeMark(s.result, false);
          return `<div>${GROUP_LABEL[group]}: <strong>${share(s.result, GRADE_BASIS)}</strong> ${mark}</div>`;
        })
        .join('') +
      `<div class="muted">Coverage, not accuracy (${BASIS_LABEL[GRADE_BASIS]}). ` +
      `Non-words accepted: ${percent(quality.data.nonWords.accepted, quality.data.nonWords.total)}.</div>`
    : `<div class="muted">${NOT_MEASURED}</div>`;
  return `<div class="card-quality"><a href="${esc(href)}">Quality</a>${body}</div>`;
}

export function renderQualityPanel(quality) {
  if (!quality.data) {
    return `<div class="panel"><h2 style="margin-top:0">Quality</h2><p>${NOT_MEASURED}.</p></div>`;
  }
  const { data } = quality;
  const headlines = groupsOf(quality)
    .map((group) => {
      const s = groupSummary(quality, group);
      return (
        `<div class="quality-figure"><h3>${GROUP_LABEL[group]}</h3>` +
        `<div class="quality-main"><strong>${share(s.result, GRADE_BASIS)}</strong> ${gradeMark(s.result, s.built, s.note)}</div>` +
        `<div>coverage, not accuracy, of ${s.result[GRADE_BASIS].total.toLocaleString('en')} ${BASIS_LABEL[GRADE_BASIS]}</div>` +
        `<div class="muted">${share(s.result, otherBasis)} of ${s.result[otherBasis].total.toLocaleString('en')} ${BASIS_LABEL[otherBasis]}` +
        `${s.built ? '' : ` · ${esc(s.note)}`}</div></div>`
      );
    })
    .join('');
  const tables = groupsOf(quality)
    .map((group) => {
      const body = groupSummary(quality, group)
        .rows.map((r) => {
          const built = isBuilt(r.relation);
          const [first, second] = [share(r.result, GRADE_BASIS), share(r.result, otherBasis)];
          const cells = GRADE_BASIS === 'types' ? [first, second] : [second, first];
          return (
            `<tr><td>${extLink(r.licenceUrl, r.title)}<div class="muted">${esc(r.attribution)} ${esc(r.licence)}.</div></td>` +
            `<td>${esc(RELATION_LABEL[r.relation])}</td>` +
            `<td>${cells[0]}</td><td>${cells[1]}</td>` +
            `<td>${built ? 'none' : gradeMark(r.result, false)}</td></tr>`
          );
        })
        .join('');
      return (
        `<h3>${GROUP_LABEL[group]}: sources</h3><div class="data-table-wrap"><table class="data-table">` +
        `<thead><tr><th>Text</th><th>Relation to the grammar</th><th>Distinct words covered</th><th>Running words covered</th><th>Grade</th></tr></thead>` +
        `<tbody>${body}</tbody></table></div>`
      );
    })
    .join('');
  const sum = (key) => Object.values(data.groups).reduce((a, g) => a + g[key], 0);
  return (
    `<div class="panel"><h2 style="margin-top:0">Quality</h2>` +
    `<p>A word is covered when the grammar gives it at least one analysis. The analysis may still be wrong: this is coverage, not accuracy. Guessed roots do not count.</p>` +
    `<div class="quality-figures">${headlines}</div>` +
    `<p><strong>Non-words accepted: ${percent(data.nonWords.accepted, data.nonWords.total)}</strong> ` +
    `(${data.nonWords.accepted.toLocaleString('en')} of ${data.nonWords.total.toLocaleString('en')}). ` +
    `Each is one random edit away from a word in the texts and occurs in none of them; some may still be real words. Lower is better.</p>` +
    tables +
    // A table of spelling-correction results goes here.
    `<p class="muted">Grades are for ${BASIS_LABEL[GRADE_BASIS]}: A 99% or more, B 95%, C 90%, D 80%, below that Unusable. ` +
    `Text the grammar was built from gets no grade.</p>` +
    `<p class="muted">Summed over the figures above, words not covered include ${sum('capped')} whose search stopped at a limit, ` +
    `${sum('timedOut')} that timed out and ${sum('skipped')} that the grammar’s letters cannot spell. ` +
    `Capital letters are treated as on this site: the word as written, then in lower case. ` +
    `Measured ${esc(data.date)} with PanGloss ${esc(data.inputs.pangloss)}; grammar <code>${esc(data.inputs.grammarSha256.slice(0, 12))}</code>, ` +
    `word lists <code>${esc(data.inputs.wordlistsSha256.slice(0, 12))}</code>. ` +
    `Word lists and method: ${extLink('https://github.com/johnml1135/pangloss-public-grammars/tree/main/quality', 'quality folder')}.</p></div>`
  );
}
