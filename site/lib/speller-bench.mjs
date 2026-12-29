// Loader and renderer for pangloss.spellerBench/1 comparison benchmarks (#62).
import fs from 'node:fs';
import { esc, extLink, safeExternalUrl } from './html.mjs';

export const SPELLER_SCHEMA = 'pangloss.spellerBench/1';

const LOCAL_PATH_RE = /(?:file|silfw):\/\/|(?:^|[\s"'(=,:;[{])(?:(?:\/(?:tmp|home|users|var|etc|mnt)\/|~\/)|[a-z]:[\\/])/i;

export const STANDARD_TIERS = [
  ['tier0', 'Diacritic / case'],
  ['d1_kbd', '1-edit keyboard typo'],
  ['d1_rand', '1-edit random typo'],
  ['d2', '2-edit typo'],
];

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isPct = (v) => isFiniteNumber(v) && v >= 0 && v <= 100;
const isNonNegNumber = (v) => isFiniteNumber(v) && v >= 0;
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isPositiveNumber = (v) => isFiniteNumber(v) && v > 0;
const isPositiveInt = (v) => Number.isInteger(v) && v > 0;

function normalizeVersion(v) {
  return String(v ?? '').trim().replace(/^pangloss\//i, '').replace(/^v/i, '');
}

function findLocalPath(value, where = '$') {
  if (typeof value === 'string') {
    return LOCAL_PATH_RE.test(value) ? where : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findLocalPath(value[i], `${where}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (LOCAL_PATH_RE.test(k)) return `${where}.${k}`;
      const hit = findLocalPath(v, `${where}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}

function isValidCoverageSide(side) {
  if (!isPlainObject(side)) return false;
  if (side.type_pct !== undefined && !isPct(side.type_pct)) return false;
  if (side.token_pct !== undefined && !isPct(side.token_pct)) return false;
  if (side.type_pct === undefined && side.token_pct === undefined) return false;
  if (side.false_accept_pct !== undefined && !isPct(side.false_accept_pct)) return false;
  if (side.far_pct !== undefined && !isPct(side.far_pct)) return false;
  if (side.neg_far_pct !== undefined && !isPct(side.neg_far_pct)) return false;
  if (side.false_accept !== undefined) {
    if (isPlainObject(side.false_accept)) {
      if (!isNonNegInt(side.false_accept.accepted) || !isPositiveInt(side.false_accept.total)) return false;
      if (side.false_accept.accepted > side.false_accept.total) return false;
    } else if (!isPct(side.false_accept)) {
      return false;
    }
  }
  return true;
}

function isValidIncumbent(inc) {
  if (inc === null) return true;
  if (!isPlainObject(inc)) return false;
  if (!['kind', 'name', 'version', 'licence'].every((k) => isNonEmptyString(inc[k]))) return false;
  if (inc.sourceUrl !== undefined && inc.sourceUrl !== null && typeof inc.sourceUrl !== 'string') return false;
  if (inc.sourceSha256 !== undefined && inc.sourceSha256 !== null && typeof inc.sourceSha256 !== 'string') return false;
  return true;
}

function isValidCorpus(corpus) {
  if (!isPlainObject(corpus)) return false;
  if (!['id', 'name', 'licence', 'relation'].every((k) => isNonEmptyString(corpus[k]))) return false;
  if (corpus.url !== undefined && corpus.url !== null && typeof corpus.url !== 'string') return false;
  return true;
}

function isValidSuggestSide(side) {
  if (!isPlainObject(side)) return false;
  for (const k of ['top1_pct', 'top5_pct', 'complete_pct']) {
    if (side[k] !== undefined && !isPct(side[k])) return false;
  }
  for (const k of ['p50_ms', 'p95_ms']) {
    if (side[k] !== undefined && !isNonNegNumber(side[k])) return false;
  }
  if (side.n !== undefined && !isNonNegInt(side.n)) return false;
  return true;
}

function isValidSuggestTier(tier) {
  if (tier === null) return true;
  if (!isPlainObject(tier)) return false;
  if (tier.n !== undefined && !isNonNegInt(tier.n)) return false;
  if (tier.pangloss === undefined && tier.incumbent === undefined) return false;
  if (tier.pangloss !== undefined && !isValidSuggestSide(tier.pangloss)) return false;
  if (tier.incumbent !== undefined && tier.incumbent !== null && !isValidSuggestSide(tier.incumbent)) return false;
  return true;
}

function isValidFuzz(fuzz) {
  if (!isPlainObject(fuzz)) return false;
  return (
    isNonNegInt(fuzz.n) &&
    isNonNegInt(fuzz.crashes) &&
    isNonNegInt(fuzz.timeouts) &&
    isNonNegNumber(fuzz.max_ms)
  );
}

// Reads and validates a pangloss.spellerBench/1 JSON file.
// Returns { data } when valid (and fresh if expectations are provided), else { reason }.
export function readSpellerBench(file, lang, { expectedGrammarSha, expectedPanglossVersion, allowUnmatched = false } = {}) {
  if (!fs.existsSync(file)) return { reason: 'no speller benchmark file' };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { reason: 'the speller benchmark file is not JSON' };
  }
  if (!isPlainObject(data)) return { reason: 'the speller benchmark file must be a JSON object' };
  if (data.schema !== SPELLER_SCHEMA) return { reason: `unexpected schema (${String(data.schema)})` };
  if (data.lang !== lang) return { reason: `the speller benchmark file is for ${String(data.lang)}, not ${lang}` };

  const localPathAt = findLocalPath(data);
  if (localPathAt) return { reason: `local filesystem path rejected at ${localPathAt}` };

  if (!isPlainObject(data.coverage) || !isValidCoverageSide(data.coverage.pangloss)) {
    return { reason: 'invalid or missing coverage.pangloss' };
  }
  if (
    data.coverage.incumbent !== undefined &&
    data.coverage.incumbent !== null &&
    !isValidCoverageSide(data.coverage.incumbent)
  ) {
    return { reason: 'invalid coverage.incumbent' };
  }

  if (!isValidIncumbent(data.incumbent)) {
    return { reason: 'invalid or missing incumbent' };
  }
  if (!isValidCorpus(data.corpus)) {
    return { reason: 'invalid or missing corpus' };
  }

  const param = (k) => (data[k] !== undefined ? data[k] : isPlainObject(data.params) ? data.params[k] : undefined);
  if (!isPositiveNumber(param('suggest_budget_ms'))) return { reason: 'invalid or missing suggest_budget_ms' };
  if (!isPositiveInt(param('max_candidates'))) return { reason: 'invalid or missing max_candidates' };
  if (!isPositiveInt(param('max_edits'))) return { reason: 'invalid or missing max_edits' };
  if (!isPositiveInt(param('top_k'))) return { reason: 'invalid or missing top_k' };

  if (data.suggest !== undefined && data.suggest !== null) {
    if (!isPlainObject(data.suggest)) return { reason: 'invalid suggest object' };
    for (const [tierKey, tier] of Object.entries(data.suggest)) {
      if (!isValidSuggestTier(tier)) return { reason: `invalid suggest tier ${tierKey}` };
    }
  }

  if (data.fuzz !== undefined && data.fuzz !== null && !isValidFuzz(data.fuzz)) {
    return { reason: 'invalid fuzz summary' };
  }

  if (!allowUnmatched) {
    if (expectedGrammarSha) {
      const actualSha = data.grammar_sha256 ?? data.grammarSha256 ?? data.inputs?.grammarSha256;
      if (actualSha !== expectedGrammarSha) {
        return { reason: `grammar SHA mismatch (expected ${expectedGrammarSha}, got ${String(actualSha)})` };
      }
    }
    if (expectedPanglossVersion) {
      const actualVer = data.pangloss_version ?? data.panglossVersion ?? data.inputs?.pangloss;
      if (!actualVer || normalizeVersion(actualVer) !== normalizeVersion(expectedPanglossVersion)) {
        return {
          reason: `PanGloss version mismatch (expected ${normalizeVersion(expectedPanglossVersion)}, got ${String(actualVer)})`,
        };
      }
    }
  }

  return { data };
}

const fmtPct = (v) => (isFiniteNumber(v) ? `${v.toFixed(1)}%` : '—');
const fmtMs = (v) => (isFiniteNumber(v) ? `${Number.isInteger(v) ? v : v.toFixed(1)} ms` : '—');
const fmtInt = (v) => (Number.isInteger(v) ? v.toLocaleString('en') : '—');

function falseAcceptPct(cov) {
  if (!isPlainObject(cov)) return undefined;
  if (isPct(cov.false_accept_pct)) return cov.false_accept_pct;
  if (isPct(cov.far_pct)) return cov.far_pct;
  if (isPct(cov.neg_far_pct)) return cov.neg_far_pct;
  if (isPlainObject(cov.false_accept) && cov.false_accept.total > 0) {
    return (cov.false_accept.accepted * 100) / cov.false_accept.total;
  }
  if (isPct(cov.false_accept)) return cov.false_accept;
  return undefined;
}

function optionalExtLink(url, label) {
  return safeExternalUrl(url) !== '#' ? extLink(url, label) : esc(label);
}

function incumbentLabel(inc) {
  if (!inc) return '<em>No maintained Hunspell dictionary</em>';
  const name = optionalExtLink(inc.sourceUrl, inc.name);
  const ver = inc.version ? ` ${esc(inc.version)}` : '';
  return `${name}${ver} (${esc(inc.licence)})`;
}

function runParamOf(bench, key) {
  return bench[key] !== undefined ? bench[key] : bench.params?.[key];
}

function renderCoverageTable(bench) {
  const { coverage, incumbent, corpus } = bench;
  const hasInc = Boolean(incumbent && coverage.incumbent);
  const isIndependent = corpus.relation === 'independent';
  const pgFar = falseAcceptPct(coverage.pangloss);
  const incFar = hasInc ? falseAcceptPct(coverage.incumbent) : undefined;
  const showFar = isIndependent && (pgFar !== undefined || incFar !== undefined);
  const hasAnyFar = pgFar !== undefined || incFar !== undefined;

  const row = (label, pgVal, incVal) =>
    `<tr><th scope="row">${label}</th><td>${pgVal}</td>${hasInc ? `<td>${incVal}</td>` : ''}</tr>`;

  const farNote =
    !isIndependent && hasAnyFar
      ? `<p class="muted speller-note">False-accept rate is not shown head-to-head because this corpus has <code>relation: ${esc(corpus.relation)}</code>.</p>`
      : !isIndependent && corpus.relation === 'built'
        ? `<p class="muted speller-note">False-accept rate is withheld from head-to-head comparison because this corpus has <code>relation: built</code>.</p>`
        : '';

  return (
    `<div class="data-table-wrap"><table class="data-table speller-table">` +
    `<thead><tr><th scope="col">Metric</th><th scope="col">PanGloss</th>${hasInc ? `<th scope="col">${esc(incumbent.name)}</th>` : ''}</tr></thead>` +
    `<tbody>` +
    row('Type coverage', fmtPct(coverage.pangloss.type_pct), fmtPct(coverage.incumbent?.type_pct)) +
    row('Token coverage', fmtPct(coverage.pangloss.token_pct), fmtPct(coverage.incumbent?.token_pct)) +
    (showFar ? row('False-accept rate', fmtPct(pgFar), fmtPct(incFar)) : '') +
    `</tbody></table></div>` +
    farNote
  );
}

function renderSuggestSideRow(tierLabel, engineLabel, side, rowSpan = 0) {
  const tierCell = rowSpan > 0 ? `<th scope="row" rowspan="${rowSpan}">${esc(tierLabel)}</th>` : '';
  return (
    `<tr>${tierCell}<td>${esc(engineLabel)}</td>` +
    `<td>${fmtPct(side.top1_pct)}</td>` +
    `<td>${fmtPct(side.top5_pct)}</td>` +
    `<td>${fmtMs(side.p50_ms)}</td>` +
    `<td>${fmtMs(side.p95_ms)}</td>` +
    `<td>${fmtPct(side.complete_pct)}</td></tr>`
  );
}

function renderSuggestSection(bench) {
  if (!bench.suggest) return '';
  const present = STANDARD_TIERS.filter(([key]) => isPlainObject(bench.suggest[key]));
  const hasInc = Boolean(bench.incumbent);

  let html = '';
  if (present.length) {
    const rows = present
      .map(([key, label]) => {
        const tier = bench.suggest[key];
        const pg = tier.pangloss;
        const inc = hasInc ? tier.incumbent : null;
        const span = (pg ? 1 : 0) + (inc ? 1 : 0);
        if (!span) return '';
        let out = '';
        if (pg) out += renderSuggestSideRow(label, 'PanGloss', pg, span);
        if (inc) out += renderSuggestSideRow(label, bench.incumbent.name, inc, pg ? 0 : span);
        return out;
      })
      .join('');
    if (rows) {
      html +=
        `<h4>Suggestion recall &amp; latency</h4>` +
        `<div class="data-table-wrap"><table class="data-table speller-table">` +
        `<thead><tr><th scope="col">Tier</th><th scope="col">Engine</th><th scope="col">Top-1</th><th scope="col">Top-5</th><th scope="col">p50</th><th scope="col">p95</th><th scope="col">Complete</th></tr></thead>` +
        `<tbody>${rows}</tbody></table></div>`;
    }
  }

  const rare = bench.suggest.rare_inflected_d1;
  if (isPlainObject(rare)) {
    const parts = [];
    if (rare.pangloss) {
      const s = rare.pangloss;
      parts.push(
        `PanGloss: Top-1 ${fmtPct(s.top1_pct)}, Top-5 ${fmtPct(s.top5_pct)}, p50 ${fmtMs(s.p50_ms)}, p95 ${fmtMs(s.p95_ms)}, complete ${fmtPct(s.complete_pct)}`,
      );
    }
    if (hasInc && rare.incumbent) {
      const s = rare.incumbent;
      parts.push(
        `${bench.incumbent.name}: Top-1 ${fmtPct(s.top1_pct)}, Top-5 ${fmtPct(s.top5_pct)}, p50 ${fmtMs(s.p50_ms)}, p95 ${fmtMs(s.p95_ms)}, complete ${fmtPct(s.complete_pct)}`,
      );
    }
    if (parts.length) {
      html +=
        `<div class="speller-note speller-rare">` +
        `<strong>Out-of-dictionary inflected forms (absent from incumbent dictionary):</strong> ` +
        `${esc(parts.join(' · '))}` +
        `</div>`;
    }
  }

  return html;
}

function renderFuzzSummary(fuzz) {
  if (!fuzz) return '';
  return (
    `<div class="speller-fuzz">` +
    `<strong>Fuzzing safety:</strong> ` +
    `${fmtInt(fuzz.n)} inputs · ${fmtInt(fuzz.crashes)} crashes · ${fmtInt(fuzz.timeouts)} timeouts · max ${fmtMs(fuzz.max_ms)}` +
    `</div>`
  );
}

// Renders the per-grammar speller & fuzzing comparison section for the Quality tab.
export function renderSpellerPanel(bench, langName = '') {
  if (!bench) return '';
  const { incumbent, corpus, fuzz } = bench;
  const heading = langName ? `Spelling &amp; fuzzing benchmark (${esc(langName)})` : 'Spelling &amp; fuzzing benchmark';
  const corpusName = optionalExtLink(corpus.url, corpus.name);
  const sha = incumbent?.sourceSha256 ? ` · sha256 <code>${esc(incumbent.sourceSha256.slice(0, 12))}</code>` : '';
  const budget = runParamOf(bench, 'suggest_budget_ms');
  const maxCand = runParamOf(bench, 'max_candidates');
  const maxEdits = runParamOf(bench, 'max_edits');
  const topK = runParamOf(bench, 'top_k');

  return (
    `<section class="speller-panel" aria-label="Spelling and fuzzing benchmark">` +
    `<h3>${heading}</h3>` +
    `<p class="speller-vs">PanGloss vs ${incumbentLabel(incumbent)}</p>` +
    renderCoverageTable(bench) +
    renderSuggestSection(bench) +
    renderFuzzSummary(fuzz) +
    `<p class="muted speller-meta">` +
    `Corpus: ${corpusName} (${esc(corpus.licence)}, <code>relation: ${esc(corpus.relation)}</code>). ` +
    `Run parameters: <code>suggest_budget_ms=${esc(budget)}</code>, <code>max_candidates=${esc(maxCand)}</code>, ` +
    `<code>max_edits=${esc(maxEdits)}</code>, <code>top_k=${esc(topK)}</code>. ` +
    `Incumbent: ${incumbentLabel(incumbent)}${sha}.` +
    `</p>` +
    `</section>`
  );
}

// Renders the cross-grammar speller scoreboard on the home page.
// Returns '' when no valid benchmark entries exist.
export function renderSpellerScoreboard(entries = []) {
  const valid = (entries || []).filter((e) => e?.bench);
  if (!valid.length) return '';

  const rows = valid
    .map(({ code, name, bench }) => {
      const { incumbent, coverage, suggest, fuzz, corpus } = bench;
      const hasInc = Boolean(incumbent);
      const covPg = `${fmtPct(coverage.pangloss.type_pct)} / ${fmtPct(coverage.pangloss.token_pct)}`;
      const covInc =
        hasInc && coverage.incumbent
          ? ` (vs ${fmtPct(coverage.incumbent.type_pct)} / ${fmtPct(coverage.incumbent.token_pct)})`
          : '';
      const kbd = suggest?.d1_kbd;
      const kbdText = kbd?.pangloss
        ? `${fmtPct(kbd.pangloss.top5_pct)}${hasInc && kbd.incumbent ? ` (vs ${fmtPct(kbd.incumbent.top5_pct)})` : ''}`
        : '—';
      const fuzzText = fuzz
        ? `${fmtInt(fuzz.n)} inputs, ${fmtInt(fuzz.crashes)} crashes, ${fmtInt(fuzz.timeouts)} timeouts`
        : '—';
      return (
        `<tr>` +
        `<th scope="row"><a href="${esc(code)}/#quality">${esc(name || code)}</a> <span class="lang-code">${esc(code)}</span></th>` +
        `<td>${incumbentLabel(incumbent)}</td>` +
        `<td>${covPg}${covInc}</td>` +
        `<td>${kbdText}</td>` +
        `<td>${fuzzText}</td>` +
        `<td><code>${esc(corpus.relation)}</code></td>` +
        `</tr>`
      );
    })
    .join('');

  return (
    `<section id="speller-benchmarks" class="home-section panel home-text" aria-labelledby="speller-benchmarks-heading">\n` +
    `<h2 id="speller-benchmarks-heading">Spelling &amp; fuzzing benchmarks</h2>\n` +
    `<p class="muted">Live spelling correction compared against maintained incumbent dictionaries where available. Out-of-dictionary inflected forms and built-corpus false-accept rates are kept out of headline comparisons.</p>\n` +
    `<div class="data-table-wrap"><table class="data-table speller-scoreboard">` +
    `<thead><tr><th scope="col">Language</th><th scope="col">Incumbent</th><th scope="col">Coverage (type / token)</th><th scope="col">1-edit kbd Top-5</th><th scope="col">Fuzzing</th><th scope="col">Corpus relation</th></tr></thead>` +
    `<tbody>${rows}</tbody></table></div>\n` +
    `</section>`
  );
}
