// Loader and renderer for pangloss.spellerBench/1 and PanGloss 0.67+ camelCase benchmarks (#62).
import fs from 'node:fs';
import path from 'node:path';
import { esc, extLink, safeExternalUrl } from './html.mjs';

export const SPELLER_SCHEMA = 'pangloss.spellerBench/1';
export const SPELLER_SCHEMA_V1 = 'pangloss.spellerBench';

const LOCAL_PATH_RE = /(?:file|silfw):\/\/|(?:^|[\s"'(=,:;[{])(?:(?:\/(?:tmp|home|users|var|etc|mnt)\/|~\/)|[a-z]:[\\/])/i;

const LANG_ALIASES = {
  tur: ['tr'],
  tam: ['ta'],
  sme: ['se'],
  swh: ['sw'],
  ceb: ['ceb'],
  isl: ['is'],
};

const CONTEXTUAL_VARIANTS = [
  ['w0', 'Baseline (w=0)'],
  ['base', 'Base'],
  ['large', 'Large'],
];

export const STANDARD_TIERS = [
  ['tier0_diacritic', 'Diacritic only'],
  ['tier0_case', 'Case only'],
  ['tier0', 'Diacritic / case'],
  ['d1_kbd_alpha', '1-edit keyboard (alpha)'],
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

function matchesLang(actual, expected) {
  if (actual === expected) return true;
  const aliases = LANG_ALIASES[expected];
  return Array.isArray(aliases) && aliases.includes(actual);
}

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

function isValidFarValue(far) {
  if (far === undefined || far === null) return true;
  if (isPlainObject(far)) {
    if (!isNonNegInt(far.accepted) || !isPositiveInt(far.total)) return false;
    return far.accepted <= far.total;
  }
  return isPct(far);
}

function isValidCoverageSideV1(side) {
  if (!isPlainObject(side)) return false;
  if (side.typePct !== undefined && !isPct(side.typePct)) return false;
  if (side.tokenPct !== undefined && !isPct(side.tokenPct)) return false;
  if (side.typePct === undefined && side.tokenPct === undefined) return false;
  return true;
}

function isValidSuggestSideV1(side) {
  if (side === null) return true;
  if (!isPlainObject(side)) return false;
  if (side.count !== undefined && !isNonNegInt(side.count)) return false;
  for (const k of ['top1Pct', 'top3Pct', 'top5Pct', 'completePct']) {
    if (side[k] !== undefined && side[k] !== null && !isPct(side[k])) return false;
  }
  for (const k of ['latencyP50Ms', 'latencyP95Ms']) {
    if (side[k] !== undefined && side[k] !== null && !isNonNegNumber(side[k])) return false;
  }
  if (side.morphLmAppliedCount !== undefined && side.morphLmAppliedCount !== null && !isNonNegInt(side.morphLmAppliedCount)) {
    return false;
  }
  return true;
}

function isValidFuzzV1(fuzz) {
  if (!isPlainObject(fuzz)) return false;
  if (
    !isNonNegInt(fuzz.cases) ||
    !isNonNegInt(fuzz.crashes) ||
    !isNonNegInt(fuzz.timeouts) ||
    !isNonNegNumber(fuzz.maxMs)
  ) {
    return false;
  }
  if (fuzz.unexpectedAccepts !== undefined && !isNonNegInt(fuzz.unexpectedAccepts)) return false;
  return true;
}

function normCovV1(cov, far) {
  const out = {};
  if (isPct(cov.typePct)) out.type_pct = cov.typePct;
  if (isPct(cov.tokenPct)) out.token_pct = cov.tokenPct;
  if (isPlainObject(far)) out.false_accept = { accepted: far.accepted, total: far.total };
  else if (isPct(far)) out.false_accept_pct = far;
  return out;
}

function normSuggestSideV1(side) {
  const out = {};
  if (side.count !== undefined) out.n = side.count;
  if (isPct(side.top1Pct)) out.top1_pct = side.top1Pct;
  if (isPct(side.top3Pct)) out.top3_pct = side.top3Pct;
  if (isPct(side.top5Pct)) out.top5_pct = side.top5Pct;
  if (isPct(side.completePct)) out.complete_pct = side.completePct;
  if (isNonNegNumber(side.latencyP50Ms)) out.p50_ms = side.latencyP50Ms;
  if (isNonNegNumber(side.latencyP95Ms)) out.p95_ms = side.latencyP95Ms;
  if (isNonNegInt(side.morphLmAppliedCount)) out.applied = side.morphLmAppliedCount;
  return out;
}

function normSuggestMapV1(pgSuggest, incSuggest) {
  if (!pgSuggest && !incSuggest) return undefined;
  const keys = new Set([
    ...Object.keys(pgSuggest || {}),
    ...Object.keys(incSuggest || {}),
  ]);
  const out = {};
  for (const k of keys) {
    const pg = pgSuggest?.[k];
    const inc = incSuggest?.[k];
    if (pg === null && (inc === undefined || inc === null)) {
      out[k] = null;
      continue;
    }
    const tier = {};
    const count = pg?.count ?? inc?.count;
    if (count !== undefined) tier.n = count;
    if (isPlainObject(pg)) tier.pangloss = normSuggestSideV1(pg);
    if (isPlainObject(inc)) tier.incumbent = normSuggestSideV1(inc);
    out[k] = tier;
  }
  return out;
}

function normFuzzV1(fuzz) {
  const out = {
    n: fuzz.cases,
    crashes: fuzz.crashes,
    timeouts: fuzz.timeouts,
    max_ms: fuzz.maxMs,
  };
  if (isNonNegInt(fuzz.unexpectedAccepts)) out.unexpected_accepts = fuzz.unexpectedAccepts;
  return out;
}

function validateAndNormalizeV1(data) {
  if (data.schemaVersion !== 1) return { reason: `unsupported schemaVersion (${String(data.schemaVersion)})` };
  if (!isPlainObject(data.grammar) || !isValidCoverageSideV1(data.grammar.coverage)) {
    return { reason: 'invalid or missing grammar.coverage' };
  }
  if (!isValidFarValue(data.grammar.far)) return { reason: 'invalid grammar.far' };

  if (data.incumbentResults !== undefined && data.incumbentResults !== null) {
    if (!isPlainObject(data.incumbentResults)) return { reason: 'invalid incumbentResults' };
    if (
      data.incumbentResults.coverage !== undefined &&
      data.incumbentResults.coverage !== null &&
      !isValidCoverageSideV1(data.incumbentResults.coverage)
    ) {
      return { reason: 'invalid incumbentResults.coverage' };
    }
    if (!isValidFarValue(data.incumbentResults.far)) return { reason: 'invalid incumbentResults.far' };
    if (data.incumbentResults.suggest !== undefined && data.incumbentResults.suggest !== null) {
      if (!isPlainObject(data.incumbentResults.suggest)) return { reason: 'invalid incumbentResults.suggest' };
      for (const [tierKey, side] of Object.entries(data.incumbentResults.suggest)) {
        if (!isValidSuggestSideV1(side)) return { reason: `invalid incumbentResults.suggest tier ${tierKey}` };
      }
    }
    if (
      data.incumbentResults.fuzz !== undefined &&
      data.incumbentResults.fuzz !== null &&
      !isValidFuzzV1(data.incumbentResults.fuzz)
    ) {
      return { reason: 'invalid incumbentResults.fuzz' };
    }
  }

  if (!isValidIncumbent(data.incumbent)) return { reason: 'invalid or missing incumbent' };
  if (!isValidCorpus(data.corpus)) return { reason: 'invalid or missing corpus' };
  if (!isPositiveNumber(data.suggestBudgetMs)) return { reason: 'invalid or missing suggestBudgetMs' };
  if (!isPositiveInt(data.maxCandidates)) return { reason: 'invalid or missing maxCandidates' };
  if (!isPositiveInt(data.maxEdits)) return { reason: 'invalid or missing maxEdits' };
  if (!isPositiveInt(data.topK)) return { reason: 'invalid or missing topK' };

  if (data.grammar.suggest !== undefined && data.grammar.suggest !== null) {
    if (!isPlainObject(data.grammar.suggest)) return { reason: 'invalid grammar.suggest object' };
    for (const [tierKey, side] of Object.entries(data.grammar.suggest)) {
      if (!isValidSuggestSideV1(side)) return { reason: `invalid grammar.suggest tier ${tierKey}` };
    }
  }
  if (data.grammar.fuzz !== undefined && data.grammar.fuzz !== null && !isValidFuzzV1(data.grammar.fuzz)) {
    return { reason: 'invalid grammar.fuzz summary' };
  }

  const coverage = {
    pangloss: normCovV1(data.grammar.coverage, data.grammar.far),
  };
  if (data.incumbentResults?.coverage) {
    coverage.incumbent = normCovV1(data.incumbentResults.coverage, data.incumbentResults.far);
  }
  const suggest = normSuggestMapV1(data.grammar.suggest, data.incumbentResults?.suggest);
  const normalized = {
    schema: data.schema,
    schemaVersion: data.schemaVersion,
    lang: data.lang,
    incumbent: data.incumbent,
    corpus: data.corpus,
    suggest_budget_ms: data.suggestBudgetMs,
    max_candidates: data.maxCandidates,
    max_edits: data.maxEdits,
    top_k: data.topK,
    coverage,
  };
  if (suggest) normalized.suggest = suggest;
  if (data.grammar.fuzz) normalized.fuzz = normFuzzV1(data.grammar.fuzz);
  if (isNonEmptyString(data.grammarSha)) {
    normalized.grammarSha = data.grammarSha;
    normalized.grammar_sha256 = data.grammarSha;
  }
  if (isNonEmptyString(data.grammarId)) normalized.grammarId = data.grammarId;
  if (isNonEmptyString(data.panglossVersion)) {
    normalized.panglossVersion = data.panglossVersion;
    normalized.pangloss_version = data.panglossVersion;
  }
  if (isNonEmptyString(data.timestamp)) normalized.timestamp = data.timestamp;
  if (isNonEmptyString(data.costTableId)) normalized.costTableId = data.costTableId;
  if (Array.isArray(data.screenStates)) normalized.screenStates = data.screenStates;
  if (isFiniteNumber(data.lmUnitsPerNat)) normalized.lmUnitsPerNat = data.lmUnitsPerNat;
  if (isPlainObject(data.morphlm)) normalized.morphlm = data.morphlm;
  if (isPlainObject(data.contextual)) normalized.contextual = data.contextual;
  return { data: normalized };
}

// Reads and validates a pangloss.spellerBench/1 or pangloss.spellerBench (schemaVersion: 1) JSON file.
// Returns { data, mismatch } when valid (and fresh if expectations are provided), else { reason, mismatchKind?, mismatch? }.
export function readSpellerBench(file, lang, { expectedGrammarSha, expectedPanglossVersion, allowUnmatched = false } = {}) {
  if (!fs.existsSync(file)) return { reason: 'no speller benchmark file' };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { reason: 'the speller benchmark file is not JSON' };
  }
  if (!isPlainObject(data)) return { reason: 'the speller benchmark file must be a JSON object' };
  if (data.schema !== SPELLER_SCHEMA && data.schema !== SPELLER_SCHEMA_V1) {
    return { reason: `unexpected schema (${String(data.schema)})` };
  }
  if (!matchesLang(data.lang, lang)) {
    return { reason: `the speller benchmark file is for ${String(data.lang)}, not ${lang}` };
  }

  const localPathAt = findLocalPath(data);
  if (localPathAt) return { reason: `local filesystem path rejected at ${localPathAt}` };

  let normalized;
  if (data.schema === SPELLER_SCHEMA_V1) {
    const res = validateAndNormalizeV1(data);
    if (!res.data) return res;
    normalized = res.data;
  } else {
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
    normalized = data;
  }

  const actualSha =
    data.grammar_sha256 ?? data.grammarSha256 ?? data.grammarSha ?? data.inputs?.grammarSha256;
  const actualVer =
    data.pangloss_version ?? data.panglossVersion ?? data.inputs?.pangloss;
  const mismatch = {};
  if (expectedGrammarSha && actualSha !== expectedGrammarSha) {
    mismatch.grammar = true;
    mismatch.expectedGrammarSha = expectedGrammarSha;
    mismatch.actualGrammarSha = actualSha;
  }
  if (expectedPanglossVersion && (!actualVer || normalizeVersion(actualVer) !== normalizeVersion(expectedPanglossVersion))) {
    mismatch.version = true;
    mismatch.expectedPanglossVersion = normalizeVersion(expectedPanglossVersion);
    mismatch.actualPanglossVersion = actualVer ? normalizeVersion(actualVer) : undefined;
  }
  const hasMismatch = Boolean(mismatch.grammar || mismatch.version);
  if (!allowUnmatched && hasMismatch) {
    const reason = mismatch.grammar
      ? `grammar SHA mismatch (expected ${expectedGrammarSha}, got ${String(actualSha)})`
      : `PanGloss version mismatch (expected ${normalizeVersion(expectedPanglossVersion)}, got ${String(actualVer)})`;
    return { reason, mismatchKind: 'freshness', mismatch };
  }

  return { data: normalized, mismatch: hasMismatch ? mismatch : null };
}

function extractContextualMetrics(bench) {
  const inner = bench?.contextual?.contextual;
  if (!isPlainObject(inner) || !isPositiveInt(inner.count)) return null;
  const top1Pct = isPct(inner.top1Pct) ? inner.top1Pct : undefined;
  const top5Pct = isPct(inner.top5Pct) ? inner.top5Pct : undefined;
  if (top1Pct === undefined && top5Pct === undefined) return null;
  return {
    count: inner.count,
    top1Pct,
    top5Pct,
    completePct: isPct(inner.completePct) ? inner.completePct : undefined,
    p50Ms: isNonNegNumber(inner.latencyP50Ms) ? inner.latencyP50Ms : undefined,
    p95Ms: isNonNegNumber(inner.latencyP95Ms) ? inner.latencyP95Ms : undefined,
    appliedCount: isNonNegInt(inner.morphLmAppliedCount) ? inner.morphLmAppliedCount : undefined,
    lmUnitsPerNat: isFiniteNumber(bench.lmUnitsPerNat) ? bench.lmUnitsPerNat : undefined,
    panglossVersion: bench.panglossVersion ?? bench.pangloss_version,
    grammarSha: bench.grammarSha ?? bench.grammar_sha256,
  };
}

// Loads optional contextual PGMLM1 reranking files (ctx_<lang>_{w0,base,large}.json).
// Returns null when no valid contextual files exist for this language.
export function readContextualBench(spellerDir, lang) {
  if (!spellerDir || !fs.existsSync(spellerDir)) return null;
  const variants = {};
  for (const [key] of CONTEXTUAL_VARIANTS) {
    const file = path.join(spellerDir, `ctx_${lang}_${key}.json`);
    if (!fs.existsSync(file)) continue;
    const res = readSpellerBench(file, lang, { allowUnmatched: true });
    if (!res.data) continue;
    const metrics = extractContextualMetrics(res.data);
    if (metrics) variants[key] = metrics;
  }
  if (!Object.keys(variants).length) return null;
  return {
    lang,
    variants,
    count: variants.base?.count ?? variants.large?.count ?? variants.w0?.count,
    lmUnitsPerNat: variants.base?.lmUnitsPerNat ?? variants.large?.lmUnitsPerNat,
    panglossVersion: variants.base?.panglossVersion ?? variants.w0?.panglossVersion ?? variants.large?.panglossVersion,
    grammarSha: variants.base?.grammarSha ?? variants.w0?.grammarSha,
    largeGrammarSha: variants.large?.grammarSha,
  };
}

const fmtPct = (v) => (isFiniteNumber(v) ? `${v.toFixed(1)}%` : '—');
const fmtDeltaPp = (val, base) => {
  if (!isFiniteNumber(val) || !isFiniteNumber(base)) return '—';
  const diff = val - base;
  const rounded = Math.round(diff * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)} pp`;
};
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
  const ver = inc.version && inc.version !== 'unknown' ? ` ${esc(inc.version)}` : '';
  const lic = inc.licence === 'unknown' ? 'unknown licence' : esc(inc.licence);
  return `${name}${ver} (${lic})`;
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

function hasTierCases(tier) {
  if (!isPlainObject(tier)) return false;
  if (tier.n !== undefined && tier.n === 0) return false;
  return Boolean(tier.pangloss || tier.incumbent);
}

function renderSuggestSection(bench) {
  if (!bench.suggest) return '';
  const present = STANDARD_TIERS.filter(([key]) => hasTierCases(bench.suggest[key]));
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
      const hasSplitTier0 = present.some(([key]) => key === 'tier0_diacritic' || key === 'tier0_case');
      const hasLegacyTier0 = present.some(([key]) => key === 'tier0');
      if (hasLegacyTier0 && !hasSplitTier0) {
        html +=
          `<p class="muted speller-note">` +
          `Note: PanGloss accepts case-only variants as valid with no suggestions needed, so combined diacritic / case figures understate diacritic-only recovery.` +
          `</p>`;
      }
    }
  }

  const rare = bench.suggest.rare_inflected_d1;
  if (hasTierCases(rare)) {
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

function renderContextualSection(contextual) {
  if (!contextual || !isPlainObject(contextual.variants)) return '';
  const base = contextual.variants.w0 || null;
  const rows = CONTEXTUAL_VARIANTS.filter(([key]) => isPlainObject(contextual.variants[key]))
    .map(([key, label]) => {
      const v = contextual.variants[key];
      const d1 = key === 'w0' ? '—' : fmtDeltaPp(v.top1Pct, base?.top1Pct);
      const d5 = key === 'w0' ? '—' : fmtDeltaPp(v.top5Pct, base?.top5Pct);
      const applied =
        v.appliedCount !== undefined ? `${fmtInt(v.appliedCount)} / ${fmtInt(v.count)}` : '—';
      return (
        `<tr><th scope="row">${esc(label)}</th>` +
        `<td>${fmtPct(v.top1Pct)}</td>` +
        `<td>${fmtPct(v.top5Pct)}</td>` +
        `<td>${d1}</td>` +
        `<td>${d5}</td>` +
        `<td>${fmtMs(v.p50Ms)}</td>` +
        `<td>${applied}</td></tr>`
      );
    })
    .join('');
  if (!rows) return '';

  const notes = [];
  if (isPositiveInt(contextual.count)) notes.push(`${fmtInt(contextual.count)} contextual cases`);
  if (isFiniteNumber(contextual.lmUnitsPerNat)) notes.push(`model weight ${contextual.lmUnitsPerNat}`);
  const summary = notes.length
    ? `<p class="muted speller-note">${esc(notes.join(', '))}. Baseline (w=0) disables contextual reranking.</p>`
    : '';
  const shaNote =
    contextual.largeGrammarSha &&
    contextual.grammarSha &&
    contextual.largeGrammarSha !== contextual.grammarSha
      ? `<p class="muted speller-note">Large model measured on pack snapshot <code>${esc(contextual.largeGrammarSha.slice(0, 12))}</code>.</p>`
      : '';

  return (
    `<h4>Contextual reranking (PGMLM1)</h4>` +
    summary +
    `<div class="data-table-wrap"><table class="data-table speller-table speller-contextual">` +
    `<thead><tr><th scope="col">Model</th><th scope="col">Top-1</th><th scope="col">Top-5</th><th scope="col">Δ Top-1</th><th scope="col">Δ Top-5</th><th scope="col">p50</th><th scope="col">Applied</th></tr></thead>` +
    `<tbody>${rows}</tbody></table></div>` +
    shaNote
  );
}

function renderFuzzSummary(fuzz) {
  if (!fuzz) return '';
  const unexpected =
    fuzz.unexpected_accepts !== undefined
      ? ` · ${fmtInt(fuzz.unexpected_accepts)} unexpected accepts`
      : '';
  return (
    `<div class="speller-fuzz">` +
    `<strong>Fuzzing safety:</strong> ` +
    `${fmtInt(fuzz.n)} inputs · ${fmtInt(fuzz.crashes)} crashes · ${fmtInt(fuzz.timeouts)} timeouts${unexpected} · max ${fmtMs(fuzz.max_ms)}` +
    `</div>`
  );
}

function renderSnapshotMismatchNotice(bench, mismatch) {
  if (!mismatch || (!mismatch.grammar && !mismatch.version)) return '';
  const measuredParts = [];
  const actualVer = bench.panglossVersion ?? bench.pangloss_version;
  const actualSha = bench.grammarSha ?? bench.grammar_sha256;
  if (actualVer) measuredParts.push(`PanGloss ${esc(normalizeVersion(actualVer))}`);
  if (actualSha) measuredParts.push(`snapshot <code>${esc(actualSha.slice(0, 12))}</code>`);
  const buildParts = [];
  if (mismatch.version && mismatch.expectedPanglossVersion) {
    buildParts.push(`PanGloss ${esc(mismatch.expectedPanglossVersion)}`);
  }
  if (mismatch.grammar && mismatch.expectedGrammarSha) {
    buildParts.push(`project digest <code>${esc(mismatch.expectedGrammarSha.slice(0, 12))}</code>`);
  }
  const vs = buildParts.length ? ` (this site build uses ${buildParts.join(' and ')})` : '';
  return (
    `<p class="notice speller-note">Measured on a separate snapshot: ` +
    `${measuredParts.join(', ') || 'different build inputs'}${vs}.</p>`
  );
}

// Renders the per-grammar speller & fuzzing comparison section for the Quality tab.
export function renderSpellerPanel(bench, langName = '', { contextual = null, snapshotMismatch = null } = {}) {
  if (!bench) return '';
  const { incumbent, corpus, fuzz } = bench;
  const heading = langName ? `Spelling &amp; fuzzing benchmark (${esc(langName)})` : 'Spelling &amp; fuzzing benchmark';
  const corpusName = optionalExtLink(corpus.url, corpus.name);
  const sha = incumbent?.sourceSha256 ? ` · sha256 <code>${esc(incumbent.sourceSha256.slice(0, 12))}</code>` : '';
  const budget = runParamOf(bench, 'suggest_budget_ms');
  const maxCand = runParamOf(bench, 'max_candidates');
  const maxEdits = runParamOf(bench, 'max_edits');
  const topK = runParamOf(bench, 'top_k');
  const pgVer = bench.panglossVersion ?? bench.pangloss_version;
  const grammarSha = bench.grammarSha ?? bench.grammar_sha256;
  const measuredParts = [];
  if (pgVer) measuredParts.push(`PanGloss ${esc(normalizeVersion(pgVer))}`);
  if (grammarSha) measuredParts.push(`grammar snapshot <code>${esc(grammarSha.slice(0, 12))}</code>`);
  const measuredText = measuredParts.length ? ` Measured with ${measuredParts.join(', ')}.` : '';

  return (
    `<section class="speller-panel" aria-label="Spelling and fuzzing benchmark">` +
    `<h3>${heading}</h3>` +
    `<p class="speller-vs">PanGloss vs ${incumbentLabel(incumbent)}</p>` +
    renderSnapshotMismatchNotice(bench, snapshotMismatch) +
    renderCoverageTable(bench) +
    renderSuggestSection(bench) +
    renderContextualSection(contextual) +
    renderFuzzSummary(fuzz) +
    `<p class="muted speller-meta">` +
    `Corpus: ${corpusName} (${esc(corpus.licence)}, <code>relation: ${esc(corpus.relation)}</code>). ` +
    `Run parameters: <code>suggest_budget_ms=${esc(budget)}</code>, <code>max_candidates=${esc(maxCand)}</code>, ` +
    `<code>max_edits=${esc(maxEdits)}</code>, <code>top_k=${esc(topK)}</code>.` +
    `${measuredText} ` +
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
      const kbd = suggest?.d1_kbd_alpha || suggest?.d1_kbd;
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

  const versions = [...new Set(valid.map(({ bench }) => normalizeVersion(bench.panglossVersion ?? bench.pangloss_version)).filter(Boolean))];
  const versionNote = versions.length
    ? ` Measured on PanGloss ${esc(versions.join(', '))}.`
    : '';

  return (
    `<section id="speller-benchmarks" class="home-section panel home-text" aria-labelledby="speller-benchmarks-heading">\n` +
    `<h2 id="speller-benchmarks-heading">Spelling &amp; fuzzing benchmarks</h2>\n` +
    `<p class="muted">Live spelling correction compared against maintained incumbent dictionaries where available. Out-of-dictionary inflected forms and built-corpus false-accept rates are kept out of headline comparisons.${versionNote}</p>\n` +
    `<div class="data-table-wrap"><table class="data-table speller-scoreboard">` +
    `<thead><tr><th scope="col">Language</th><th scope="col">Incumbent</th><th scope="col">Coverage (type / token)</th><th scope="col">1-edit kbd Top-5</th><th scope="col">Fuzzing</th><th scope="col">Corpus relation</th></tr></thead>` +
    `<tbody>${rows}</tbody></table></div>\n` +
    `</section>`
  );
}
