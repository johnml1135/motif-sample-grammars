// Measured quality per grammar: reads the JSON written by tools/quality.py and renders it.
// A result is shown only when it was made from exactly the inputs of this build.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { esc, extLink } from './html.mjs';

// Which share the letter is given for: 'types' (distinct words) or 'tokens' (running words).
export const GRADE_BASIS = 'tokens';
// A held-out set's running words lead and are graded; its different words are shown beside them.
export const HELD_OUT_LEAD = 'tokens';

const GRADES = [[99, 'A'], [95, 'B'], [90, 'C'], [80, 'D']];
const BASIS_LABEL = { types: 'distinct words', tokens: 'running words' };
const GRADE_BASIS_SENTENCE = {
  types: 'The grade is based on distinct words: each different word counts once.',
  tokens: 'The grade is based on every word in the text (running words), so a frequent word counts each time.',
};
// A held-out set is measured apart: with the grammar as it is, then with its added stems.
const HELD_OUT = 'heldout';
const isHeldOut = (c) => c.group === HELD_OUT;
const GROUP_LABEL = { nt: 'New Testament', other: 'Other text' };
const RELATION_LABEL = {
  built: 'built from this text',
  'built-revision': 'built from an earlier version of this text',
  consulted: 'consulted while building the grammar',
  independent: 'not used to build the grammar',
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

function readCorporaFile(root) {
  const file = path.join(root, 'quality', 'corpora.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

export const loadCorpora = (root) => readCorporaFile(root).corpora || [];

// Known limits of one language's figures, kept in quality/corpora.json so they are easy to remove.
const loadNotes = (root, lang) => readCorporaFile(root).notes?.[lang] || [];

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
  const shaOrDash = (...parts) => {
    const file = path.join(root, 'quality', ...parts);
    return fs.existsSync(file) ? fileSha256(file) : '-';
  };
  const ordered = loadCorpora(root)
    .filter((c) => c.lang === lang)
    .sort(byId);
  // The files tools/heldout.py reads for a held-out set.
  const heldOutFiles = (id) => [`${id}.roots.json`, `${id}.judged.json`];
  const lists = ordered.map((c) => `${c.id}\t${c.group}\t${shaOrDash('wordlists', `${c.id}.tsv.gz`)}\n`).join('');
  const added = ordered
    .filter(isHeldOut)
    .map((c) => `${[c.id, ...heldOutFiles(c.id).map((n) => shaOrDash('added-stems', n))].join('\t')}\n`)
    .join('');
  return {
    grammarSha256: sha256(grammar),
    pangloss: version.replace(/^v/, ''),
    wordlistsSha256: sha256(lists),
    addedStemsSha256: sha256(added),
    scriptSha256: sha256(['quality.py', 'heldout.py', 'wordstates.py'].map((n) => fileSha256(path.join(root, 'tools', n))).join('')),
  };
}

const isCount = (n) => Number.isInteger(n) && n >= 0;
const isShare = (s) => isCount(s?.covered) && isCount(s?.total) && s.total > 0 && s.covered <= s.total;
const isRow = (row) =>
  isShare(row?.types) && isShare(row?.tokens) && ['capped', 'timedOut', 'skipped'].every((k) => isCount(row[k]));

const isPass = (row) =>
  isRow(row) && [row.fixed?.types, row.fixed?.tokens, row.unread?.types, row.unread?.tokens].every(isCount);
const STATES = [
  ['parses', 'Parses'],
  ['needsStem', 'Needs a stem'],
  ['grammarGap', 'Grammar gap'],
  ['setAside', 'Set aside'],
  ['notJudged', 'Not judged yet'],
];
const isHeldRow = (row) =>
  typeof row?.notMeasured === 'string' ||
  (isPass(row?.before) &&
    isPass(row?.after) &&
    STATES.every(([state]) => isCount(row.states?.[state]?.types) && isCount(row.states[state].tokens)) &&
    isCount(row.limited?.types) &&
    isCount(row.limited.tokens) &&
    [
      row.judges?.agent,
      row.judges?.person,
      row.stemsAdded,
      row.alreadyInGrammar,
      row.droppedStems,
      row.staleFixes,
      row.staleGaps,
      row.numerals,
    ].every(isCount));

// The held-out sets' figures come from their own workflow; without a current, complete file each set
// reads as being measured and nothing else changes.
export function readHeld(file, lang, expected, held) {
  if (!fs.existsSync(file)) return [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const current =
    data?.schema === 1 &&
    data.language === lang &&
    Object.keys(expected).every((k) => data.inputs?.[k] === expected[k]) &&
    typeof data.date === 'string' &&
    Array.isArray(data.heldOut);
  if (!current) return [];
  return held.map((c) => {
    const row = data.heldOut.find((r) => r?.id === c.id);
    return row && isHeldRow(row) ? { ...row, date: data.date } : null;
  });
}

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
  const listed = corpora.filter((c) => !isHeldOut(c));
  const groups = [...new Set(listed.map((c) => c.group))];
  const complete =
    Array.isArray(data.sources) &&
    ids(data.sources) === ids(listed) &&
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
  // A text is held out where it is registered (group `heldout`), and CI refuses one SOURCES.yaml lists.
  if (!entries.length) return isHeldOut(corpus) ? 'independent' : 'unknown';
  return 'consulted';
}

const isBuilt = (relation) => relation === 'built' || relation === 'built-revision';

// Everything a page needs for one grammar; `data` is null when there is no current result.
export function loadQuality({ root, grammarsDir, lang, sources, version, resultsDir }) {
  const corpora = loadCorpora(root).filter((c) => c.lang === lang);
  if (!corpora.length || !version) return { data: null, reason: 'no word lists or no PanGloss version', rows: [], notes: [] };
  const file = path.join(resultsDir, `quality-${lang}.json`);
  const expected = inputsOf(root, lang, version, grammarsDir);
  const { data = null, reason } = readResult(file, lang, expected, corpora);
  const all = loadCorpora(root);
  const withResult = (c, results) => ({
    ...c,
    relation: relationOf(c, sources, all),
    result: results?.find((s) => s.id === c.id) || null,
  });
  const rows = corpora.filter((c) => !isHeldOut(c)).map((c) => withResult(c, data?.sources));
  const sets = corpora.filter(isHeldOut);
  const measured = readHeld(path.join(resultsDir, `quality-heldout-${lang}.json`), lang, expected, sets);
  const heldOut = sets.map((c) => withResult(c, measured.filter(Boolean)));
  const language = sources?.language?.name || lang;
  return { data, reason, rows, heldOut, language, notes: loadNotes(root, lang) };
}

// Which text stands how to the grammar, naming each source when they differ.
function relationNote(rows, labels) {
  const relations = [...new Set(rows.map((r) => r.relation))];
  if (relations.length === 1) return labels[relations[0]];
  return rows.map((r) => `${r.short || r.title}: ${labels[r.relation]}`).join('; ');
}

const SHORT_LABEL = { consulted: 'consulted', unknown: 'relation unknown' };

function groupSummary(quality, group) {
  const rows = quality.rows.filter((r) => r.group === group);
  const built = rows.some((r) => isBuilt(r.relation));
  const note = built ? 'includes text the grammar was built from' : relationNote(rows, RELATION_LABEL);
  const shortNote = built ? 'built from this text' : relationNote(rows, SHORT_LABEL);
  // Translations of one text add their running words together, so a passage counts once for each.
  const pooled = group === 'nt' && rows.length > 1 ? rows.length : 0;
  return { rows, built, note, shortNote, pooled, result: quality.data.groups[group] };
}

const share = (result, basis) => percent(result[basis].covered, result[basis].total);
const otherBasis = GRADE_BASIS === 'types' ? 'tokens' : 'types';

function gradeMark(result, built, note, basis = GRADE_BASIS) {
  if (built) return `<span class="quality-built">${esc(note)}</span>`;
  const letter = grade(result[basis].covered, result[basis].total);
  return `<span class="grade grade-${letter.toLowerCase()}">${letter}</span>`;
}

const PAIR_LABEL = 'Parses / parses with added stems';
const HELD_OUT_BASIS = { types: 'different words', tokens: 'running words' };
const heldOutSecond = HELD_OUT_LEAD === 'types' ? 'tokens' : 'types';
const PARSE_ONLY = 'These figures show only that a word parses, not that the reading is right.';
const FIX_EXPLANATION =
  'A spelling fix is one change of capital letters or look-alike letters that makes a word parse, or one change of ' +
  'accents that a judge has confirmed; a word with more than one change to choose from does not count.';
const STATE_EXPLANATION =
  'Each different word of the set is in one state. A word needs a stem when it parses only with the added stems. ' +
  'A grammar gap is a word judged to fail because of the grammar’s rules. A word not judged yet counts as a failure. ' +
  'Words set aside are not valid words and are in neither figure.';
const pairExplanation = (stems) =>
  `The first figure is the grammar as it is. The second also loads ${counted(stems, 'added stem', 'added stems')}, ` +
  `chosen after seeing this set’s unparsed words, so it estimates what the rules could reach with a fuller ` +
  `dictionary. ${PARSE_ONLY}`;

// Whole numbers, rounded down like the other shares.
const whole = ({ covered, total }) => `${Math.floor((covered * 100) / total)}%`;
const pair = ({ before, after }, basis) => `${whole(before[basis])} / ${whole(after[basis])}`;
const number = (n) => n.toLocaleString('en');
const counted = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
// The words a figure is of, and how many of the parsed ones needed a spelling fix.
const under = ({ before, after }, basis) =>
  `of ${number(before[basis].total)} ${HELD_OUT_BASIS[basis]}; the parsed ones include ` +
  `${number(before.fixed[basis])} / ${number(after.fixed[basis])} parsed only after a spelling fix`;
const unreadNote = ({ before, after }) =>
  `${number(before.unread.types)} / ${number(after.unread.types)} different words ` +
  `(${number(before.unread.tokens)} / ${number(after.unread.tokens)} running) have an accent fix nobody has ` +
  'confirmed, and count as not parsed.';

// Who judged the set, from the judgements' `judgedBy` and the set's `crossCheckedBy`; both are
// "agent" or a person's name.
function judgedSentence({ agent, person }, checker) {
  if (!agent && !person) return 'Nothing in this set has been judged yet.';
  const who = [...(agent ? ['an AI agent'] : []), ...(person ? ['a named person'] : [])].join(' and ');
  const second = checker && (checker !== 'agent' ? 'a named person' : person ? 'an AI agent' : 'a second one');
  const noPerson = !person && (!checker || checker === 'agent');
  return `Judged by ${who}${second ? ` and cross-checked by ${second}` : ''}${noPerson ? ', not by a person' : ''}.`;
}

const judgesCount = ({ agent, person }) =>
  agent && person
    ? `Judgements: ${number(agent)} by an agent, ${number(person)} by a named person.`
    : `Judgements: ${number(agent + person)}.`;

// The articles of a set, one line each with its own licence; folded when there are several.
function textList({ texts }) {
  const lines = texts
    .map((t) => {
      // An author named after the publisher ("Wikipedia contributors") says both.
      const who = t.author.startsWith(t.publisher) ? t.author : `${t.author}, ${t.publisher}`;
      const stop = /[.?!]$/.test(t.title) ? '' : '.';
      return `<li>${extLink(t.url, t.title)}${stop} ${esc(who)}. ${extLink(t.licenceUrl, t.licence)}.</li>`;
    })
    .join('');
  const list = `<ul class="quality-texts">${lines}</ul>`;
  if (texts.length <= 3) return list;
  return `<details><summary>${number(texts.length)} articles: title, author and licence</summary>${list}</details>`;
}

const stateTable = ({ states, before }) =>
  `<table><thead><tr><th>State of a word</th><th>${HELD_OUT_BASIS[HELD_OUT_LEAD]}</th>` +
  `<th>${HELD_OUT_BASIS[heldOutSecond]}</th></tr></thead><tbody>` +
  STATES.map(([state, label]) => {
    const fixed = (basis) => (state === 'parses' && before.fixed[basis] ? ` (of which ${number(before.fixed[basis])} after a spelling fix)` : '');
    const value = (basis) => `${number(states[state][basis])}${fixed(basis)}`;
    return `<tr><td>${label}</td><td>${value(HELD_OUT_LEAD)}</td><td>${value(heldOutSecond)}</td></tr>`;
  }).join('') +
  '</tbody></table>';

function heldOutParts(set, language, data) {
  const { result } = set;
  const credit = set.texts
    ? `${esc(`${set.title}. ${set.attribution}`)}${textList(set)}`
    : `${extLink(set.licenceUrl, set.title)}, ${esc(`${set.attribution} ${set.licence}.`)}`;
  const relation = esc(`Relation to the grammar: ${RELATION_LABEL[set.relation]}.`);
  if (!result) return { reason: 'These figures are being measured. A later build of the site shows them.', credit, relation };
  if (result.notMeasured) return { reason: esc(`${NOT_MEASURED}: ${result.notMeasured}.`), credit, relation };
  const { stemsAdded, alreadyInGrammar, droppedStems, staleFixes, staleGaps, numerals, judges, limited } = result;
  const measuredOn =
    `Measured on the published ${language} grammar, version ${data.inputs.grammarSha256.slice(0, 12)} ` +
    `(a digest of its project files), with PanGloss ${data.inputs.pangloss}.`;
  const judged = judgedSentence(judges, set.crossCheckedBy);
  const facts = [
    `Measured ${result.date}.`,
    `${counted(stemsAdded, 'added stem', 'added stems')}.`,
    ...(alreadyInGrammar
      ? [`${counted(alreadyInGrammar, 'listed stem was', 'listed stems were')} already in the grammar and not counted.`]
      : []),
    ...(droppedStems
      ? [`${counted(droppedStems, 'listed stem', 'listed stems')} left out: the class is not in this grammar.`]
      : []),
    judgesCount(judges),
    ...(limited.types
      ? [
          `${counted(limited.types, 'different word', 'different words')} (${number(limited.tokens)} running) stopped ` +
            'by a limit, counted as not judged.',
        ]
      : []),
    unreadNote(result),
    ...(staleFixes
      ? [`${counted(staleFixes, 'confirmed fix no longer matches', 'confirmed fixes no longer match')} anything.`]
      : []),
    ...(staleGaps
      ? [`${counted(staleGaps, 'grammar gap no longer matches', 'grammar gaps no longer match')} a failing word.`]
      : []),
    ...(numerals
      ? [`Also set aside by rule: ${counted(numerals, 'numeral or symbol', 'numerals or symbols')}.`]
      : []),
  ];
  return {
    measuredOn: esc(measuredOn),
    judged: esc(judged),
    mark: gradeMark(result.before, isBuilt(set.relation), RELATION_LABEL[set.relation], HELD_OUT_LEAD),
    explanation: esc(pairExplanation(stemsAdded)),
    gradeNote: 'The grade is for the first figure, spelling fixes included.',
    details: esc(`${FIX_EXPLANATION} ${STATE_EXPLANATION}`),
    facts: esc(facts.join(' ')),
    credit,
    relation,
  };
}

const heldOutCard = (quality) =>
  quality.heldOut
    .map((set) => {
      const p = heldOutParts(set, quality.language, quality.data);
      const figure = p.reason
        ? `${PAIR_LABEL}: ${p.reason}`
        : `${PAIR_LABEL}: <strong>${pair(set.result, HELD_OUT_LEAD)}</strong> ${under(set.result, HELD_OUT_LEAD)} ` +
          `${p.mark}<div>${pair(set.result, heldOutSecond)} ${under(set.result, heldOutSecond)}</div>`;
      const detail = p.reason
        ? [p.relation]
        : [p.explanation, p.gradeNote, p.relation, p.judged];
      detail.push(
        set.texts ? 'The Quality tab shows the words by state and each text with its author and licence.' : p.credit,
      );
      return `<div class="quality-heldout">Held-out set (${esc(set.domain)}). ${figure}<div class="muted">${detail.join(' ')}</div></div>`;
    })
    .join('');

const heldOutPanel = (quality) =>
  quality.heldOut
    .map((set) => {
      const p = heldOutParts(set, quality.language, quality.data);
      const body = p.reason
        ? `<p>${p.reason}</p>`
        : `<div class="quality-main"><strong>${pair(set.result, HELD_OUT_LEAD)}</strong> ${p.mark}</div>` +
          `<div>${under(set.result, HELD_OUT_LEAD)}</div>` +
          `<div>${pair(set.result, heldOutSecond)} ${under(set.result, heldOutSecond)}</div>` +
          `<p><strong>${p.judged}</strong> ${p.measuredOn}</p>` +
          `<p>${p.explanation} ${p.gradeNote}</p>${stateTable(set.result)}<p>${p.details}</p>` +
          `<div class="muted">${p.facts}</div>`;
      return (
        `<div class="quality-figure quality-heldout"><h3>Held-out set: ${esc(set.domain)}</h3>` +
        `<div>${PAIR_LABEL}</div>${body}<div class="muted">${p.relation} ${p.credit}</div></div>`
      );
    })
    .join('');

const groupsOf = (quality) => Object.keys(GROUP_LABEL).filter((g) => quality.rows.some((r) => r.group === g));

export function renderQualityCard(quality, href) {
  const body = quality.data
    ? groupsOf(quality)
        .map((group) => {
          const s = groupSummary(quality, group);
          const detail = [
            `${share(s.result, otherBasis)} of ${BASIS_LABEL[otherBasis]}`,
            ...(s.built ? [] : [s.shortNote]),
            ...(s.pooled ? [`${s.pooled} translations pooled`] : []),
          ].join('; ');
          return (
            `<div>${GROUP_LABEL[group]}: <strong>${share(s.result, GRADE_BASIS)}</strong> of ${BASIS_LABEL[GRADE_BASIS]} ` +
            `${gradeMark(s.result, s.built, s.shortNote)} <span class="muted">(${esc(detail)})</span></div>`
          );
        })
        .join('') +
      `<div class="muted">Coverage, not accuracy. ${GRADE_BASIS_SENTENCE[GRADE_BASIS]} ` +
      `Non-words accepted: ${percent(quality.data.nonWords.accepted, quality.data.nonWords.total)} ` +
      `(an upper limit on wrong acceptances).</div>` +
      heldOutCard(quality)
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
        `<div>${share(s.result, otherBasis)} of ${s.result[otherBasis].total.toLocaleString('en')} ${BASIS_LABEL[otherBasis]}</div>` +
        (s.built ? '' : `<div class="muted">${esc(s.note)}</div>`) +
        (s.pooled
          ? `<div class="muted">The running words pool ${s.pooled} translations of the New Testament, so each passage counts ${s.pooled} times.</div>`
          : '') +
        `</div>`
      );
    })
    .join('');
  const tables = groupsOf(quality)
    .map((group) => {
      const body = groupSummary(quality, group)
        .rows.map((r) => {
          const cell = (label, html) => `<td data-label="${label}">${html}</td>`;
          return (
            `<tr><td>${extLink(r.licenceUrl, r.title)}<div class="muted">${esc(r.attribution)} ${esc(r.licence)}.</div></td>` +
            cell('Relation to the grammar', esc(RELATION_LABEL[r.relation])) +
            cell('Running words covered', share(r.result, 'tokens')) +
            cell('Distinct words covered', share(r.result, 'types')) +
            cell('Grade', isBuilt(r.relation) ? 'none' : gradeMark(r.result, false)) +
            `</tr>`
          );
        })
        .join('');
      return (
        `<h3>${GROUP_LABEL[group]}: sources</h3><div class="data-table-wrap"><table class="data-table quality-table">` +
        `<thead><tr><th>Text</th><th>Relation to the grammar</th><th>Running words covered</th><th>Distinct words covered</th><th>Grade</th></tr></thead>` +
        `<tbody>${body}</tbody></table></div>`
      );
    })
    .join('');
  const notes = quality.notes
    .map((n) => `<p class="notice">${esc(n.text)} ${n.url ? extLink(n.url, n.link || n.url) : ''}</p>`)
    .join('');
  return (
    `<div class="panel"><h2 style="margin-top:0">Quality</h2>` +
    `<p>A word is covered when the grammar gives it at least one analysis. The analysis may still be wrong: this is coverage, not accuracy. Guessed roots do not count.</p>` +
    `<p><strong>${GRADE_BASIS_SENTENCE[GRADE_BASIS]}</strong></p>` +
    notes +
    `<div class="quality-figures">${headlines}${heldOutPanel(quality)}</div>` +
    `<p><strong>Non-words accepted: ${percent(data.nonWords.accepted, data.nonWords.total)}</strong> ` +
    `(${data.nonWords.accepted.toLocaleString('en')} of ${data.nonWords.total.toLocaleString('en')}). ` +
    `These strings are made by changing real words: one letter is deleted, added, replaced or swapped with its neighbour. ` +
    `Some are therefore real words, or well-formed words that nobody has checked, above all where a language builds many words from affixes. ` +
    `Read the figure as an upper limit on wrong acceptances, not as an error rate.</p>` +
    tables +
    // A table of spelling-correction results goes here.
    `<p class="muted">Grades: A 99% or more, B 95%, C 90%, D 80%, below that Unusable. Text the grammar was built from gets no grade.</p>` +
    `<p class="muted">A word is not covered if its search stopped at a limit or timed out, or if the grammar’s letters cannot spell it. ` +
    `Capital letters are treated as on this site: the word as written, then in lower case. ` +
    `Measured ${esc(data.date)} with PanGloss ${esc(data.inputs.pangloss)}; grammar <code>${esc(data.inputs.grammarSha256.slice(0, 12))}</code>, ` +
    `word lists <code>${esc(data.inputs.wordlistsSha256.slice(0, 12))}</code>. ` +
    `Word lists and method: ${extLink('https://github.com/johnml1135/pangloss-public-grammars/tree/main/quality', 'quality folder')}.</p></div>`
  );
}
