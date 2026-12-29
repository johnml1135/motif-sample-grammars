// Live words: the text the Guide and issues mark as the language's writing system, each word parsed
// at build time with the PanGloss CLI and the page's own pack. Only marked text counts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { graphemes, msaIdsOf, readingsFromParse, slotsByMsa } from '../assets/card-core.js';
import { esc } from './html.mjs';

const WORD_TIMEOUT_MS = 5000;
const MAX_ENTRIES = 6;
const MAX_TRANSLATION_READINGS = 6;

const unescapeHtml = (s) =>
  s.replace(/&(lt|gt|quot|#39|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[e]);

// Punctuation around a word. Apostrophes stay: in some languages they are letters.
const LEADING = /^[*("“‘«\[{.,;:!?¿¡…]+/;
const TRAILING = /[.,;:!?…)\]}"”»]+$/;
const QUOTE_END = /’[.,;:!?…)\]}"”»]*$/;
const BETWEEN = /(\s+|[/,→]+)/;

/** A mark's text as pieces `{ text, word }`; joined again the pieces are the text. */
export function splitMark(text) {
  const pieces = [];
  const push = (t, word = false) => t && pieces.push({ text: t, word });
  let quotes = 0; // ‘ opened and not yet closed: only then is a final ’ not a letter
  text.split(BETWEEN).forEach((part, i) => {
    if (i % 2) return push(part);
    const lead = LEADING.exec(part)?.[0] ?? '';
    const rest = part.slice(lead.length);
    quotes += lead.split('‘').length - 1;
    const closing = quotes ? QUOTE_END.exec(rest)?.[0] : undefined;
    if (closing) quotes--;
    const inner = closing ? rest.slice(0, rest.length - closing.length) : rest;
    const tail = (TRAILING.exec(inner)?.[0] ?? '') + (closing ?? '');
    push(lead);
    push(rest.slice(0, rest.length - tail.length), true);
    push(tail);
  });
  return pieces;
}

const HYPHEN_END = /^[-‐‑–]|[-‐‑–]$/;
// Signs of a pattern or a formula, not of a word the parser can be asked about.
const PATTERN = /[0-9*=∅<>[\]{}()|?^~#_]/;
const LETTERS_ONLY = /^[\p{L}\p{M}\p{Cf}'’ʼ]+$/u;

export const isAffixWritten = (word) => HYPHEN_END.test(word) && word.replace(/[-‐‑–]/g, '') !== '';
export const isAskable = (word) => !HYPHEN_END.test(word) && !PATTERN.test(word) && /\p{L}/u.test(word);

const formKey = (s) => s.normalize('NFC').replace(/[’ʼ]/g, "'");

// The morph types that attach to a stem and never stand alone as a word.
const AFFIX = /(pre|suf|in|circum|simul|supra|inter)fix/;

/** Entry ids by written form, from the lexicon rows and every allomorph the site knows. */
function formIndex(rows, morphForms) {
  const index = new Map();
  const add = (form, guid) => {
    if (!form) return;
    const key = formKey(form);
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(guid);
  };
  for (const row of rows) add(row[1], row[0]);
  for (const value of Object.values(morphForms)) if (Array.isArray(value)) add(value[1], value[0]);
  return index;
}

/**
 * What the grammar itself says about a form: whether it is one of its phonemes, and which stems are
 * written so. `phonemes` are the written forms in the PanGloss snapshot.
 */
export function grammarForms({ rows, morphForms = {}, phonemes = [] }) {
  const index = formIndex(rows, morphForms);
  const types = new Map(rows.map((r) => [r[0], r[4] || '']));
  const sounds = new Set(phonemes.map((p) => formKey(p).toLowerCase()));
  const spelled = (s) => s === '' || [...sounds].some((p) => p && s.startsWith(p) && spelled(s.slice(p.length)));
  const isPhoneme = (word) => sounds.has(formKey(word).toLowerCase());
  return {
    isPhoneme,
    // A phoneme, or one written character the phonemes spell (a Tamil consonant with its dot).
    isLetter: (word) => isPhoneme(word) || (graphemes(word).length === 1 && spelled(formKey(word).toLowerCase())),
    stems(form) {
      const ids = index.get(formKey(form)) ?? index.get(formKey(form.toLowerCase())) ?? [];
      return [...ids].filter((id) => types.has(id) && !AFFIX.test(types.get(id)));
    },
    isKnown: (form) => index.has(formKey(form)) || index.has(formKey(form.toLowerCase())),
  };
}

/** A list of letters ("a e i ch"): several pieces, every one a phoneme of the grammar. */
export const isLetterList = (words, grammar) => words.length > 1 && words.every(grammar.isPhoneme);

/**
 * What the page may say about one word. `parsed` is PanGloss's `parse` answer, or undefined for
 * a word it was not asked about. Returns null for what is only shown as text of the language: a
 * phoneme or letter PanGloss does not read, an affix on its own, a pattern.
 */
export function judge(word, parsed, grammar) {
  if (isAffixWritten(word)) {
    const entries = grammar.stems(word.replace(/^[-‐‑–]+|[-‐‑–]+$/g, ''));
    return entries.length ? { state: 'stem', entries } : null;
  }
  if (!parsed) return null;
  const finished = parsed.status === 'ok' || parsed.status === 'SKIPPED';
  if (parsed.analyses?.length) return { state: 'reads', incomplete: !finished };
  // A letter, or a single character in running text, is not a claim about a word.
  if (grammar.isLetter(word)) return null;
  if (!finished) return { state: 'stopped' };
  if (graphemes(word).length < 2) return null;
  const entries = grammar.stems(word);
  if (entries.length) return { state: 'stem', entries };
  // An affix on its own; or readings PanGloss cannot show, so say nothing.
  if (grammar.isKnown(word) || parsed.unavailable?.length || !LETTERS_ONLY.test(word)) return null;
  return { state: 'none' };
}

/**
 * Walk HTML and give `onText` each text inside a marked span, outside links and code; its result
 * replaces the text. Marked spans also get the class `lv`.
 */
export function mapMarks(html, langs, onText) {
  const open = []; // one flag per open span: is its text the language's?
  let inLink = 0;
  let inCode = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith('<')) {
        const tag = /^<(\/?)([a-z0-9]+)/i.exec(part);
        if (!tag) return part;
        const [, closing, name] = tag;
        const step = closing ? -1 : 1;
        if (name === 'a') inLink += step;
        else if (name === 'code' || name === 'pre') inCode += step;
        else if (name === 'span') {
          if (closing) open.pop();
          else {
            const lang = /\slang="([^"]*)"/.exec(part)?.[1];
            const marked = lang !== undefined && langs.has(lang);
            // A span without a language keeps the one around it.
            open.push(lang === undefined ? Boolean(open.at(-1)) : marked);
            if (marked) {
              return /\sclass="/.test(part) ? part.replace(/\sclass="/, ' class="lv ') : part.replace('<span', '<span class="lv"');
            }
          }
        }
        return part;
      }
      return part && open.at(-1) && !inLink && !inCode ? onText(part) : part;
    })
    .join('');
}

// ---- Interlinear examples written as "label: text" lines ----

const wordsOf = (value) => {
  const span = /^(<span\b[^>]*>)([^<]*)<\/span>$/.exec(value);
  if (span) return span[2].trim().split(/\s+/).map((w) => `${span[1]}${w}</span>`);
  return value.includes('<') ? [value] : value.trim().split(/\s+/);
};

/** `::: {.interlinear}` blocks become a table: labels in one column, morphemes over their glosses. */
export function layoutInterlinear(html) {
  return html.replace(/<div class="interlinear">\s*<p>([\s\S]*?)<\/p>\s*<\/div>/g, (block, body) => {
    const lines = body.split('\n').map((line) => /^([\p{L} ]{1,20}:)\s*(.*)$/u.exec(line.trim()));
    if (lines.some((l) => !l)) return block;
    const rows = lines.map(([, label, value]) => ({ label, value, kind: label.slice(0, -1).toLowerCase() }));
    const morphemes = rows.find((r) => r.kind === 'morphemes');
    const gloss = rows.find((r) => r.kind === 'gloss');
    const columns = morphemes && gloss ? wordsOf(morphemes.value).length : 1;
    const aligned = columns > 1 && wordsOf(gloss.value).length === columns;
    const cells = (row) => {
      if (aligned && (row === morphemes || row === gloss)) return wordsOf(row.value).map((w) => `<td>${w}</td>`).join('');
      return `<td${aligned ? ` colspan="${columns}"` : ''}>${row.value}</td>`;
    };
    return (
      `<div class="interlinear"><table class="il-example"><tbody>` +
      rows.map((r) => `<tr class="il-${esc(r.kind.replace(/\s+/g, '-'))}"><th scope="row">${r.label}</th>${cells(r)}</tr>`).join('') +
      `</tbody></table></div>`
    );
  });
}

// ---- Asking PanGloss ----

/** One `serve` run over the requests; the replies in order. Throws unless every one is answered. */
function serve(pangloss, pack, requests) {
  const run = spawnSync(
    pangloss,
    ['serve', '--project', pack, '--guess=false', '--word-timeout-ms', String(WORD_TIMEOUT_MS)],
    {
      input: requests.map((r, i) => JSON.stringify({ ...r, id: String(i) })).join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 1024 ** 3,
      timeout: 15 * 60 * 1000,
    },
  );
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`pangloss serve ended with ${run.status ?? run.signal}: ${run.stderr.slice(-500)}`);
  const replies = new Map();
  for (const line of run.stdout.split('\n')) {
    if (!line.trim()) continue;
    const reply = JSON.parse(line);
    if (reply.id !== undefined) replies.set(reply.id, reply);
  }
  return requests.map((_, i) => {
    const reply = replies.get(String(i));
    if (!reply) throw new Error(`pangloss serve answered ${replies.size} of ${requests.length} requests`);
    return reply;
  });
}

/** Compact form of PanGloss's `parse.translation` for `words.json`, or undefined when absent/unavailable. */
function compactTranslation(parsed) {
  const t = parsed?.translation;
  if (!t || t.status === 'unavailable') return undefined;
  const readings = Array.isArray(t.readings) ? t.readings : [];
  if (!readings.length && t.status !== 'partial') return undefined;
  const out = {
    s: t.status,
    r: readings.slice(0, MAX_TRANSLATION_READINGS).map((r) => {
      const entry = { text: r.text, source: r.source };
      if (Array.isArray(r.uncertain) && r.uncertain.length) entry.uncertain = r.uncertain;
      return entry;
    }),
  };
  const leftOut = Array.isArray(t.leftOut) ? t.leftOut.length : 0;
  if (leftOut > 0) out.l = leftOut;
  if (t.truncated) out.tr = true;
  return out;
}

/**
 * The data the word cards read, and each word's state. `ask(requests)` is one PanGloss batch.
 */
export function analyse(words, { ask, grammar, rows, objects, vernacular }) {
  const askable = words.filter(isAskable);
  const answers = ask(
    askable.map((word) => ({ op: 'parse', word, analyses: true, casePolicy: 'written-then-lower', translation: true })),
  );
  const parsed = new Map(askable.map((word, i) => [word, answers[i].type === 'error' ? undefined : answers[i]]));

  const msaIds = [...new Set([...parsed.values()].flatMap((p) => msaIdsOf(p)))];
  const followUp = [];
  for (let i = 0; i < msaIds.length; i += 1000) followUp.push({ op: 'lexiconEntry', msaIds: msaIds.slice(i, i + 1000) });
  let found = [];
  let slots = new Map();
  if (followUp.length) {
    const replies = ask([...followUp, { op: 'templates' }]);
    const refused = replies.find((r) => r.type === 'error');
    if (refused) throw new Error(`pangloss serve refused: ${refused.message || refused.code}`);
    slots = slotsByMsa(replies.pop());
    found = replies.flatMap((r) => r.entries || []);
  }

  const rowById = new Map(rows.map((r) => [r[0], r]));
  const linkable = (id) => Boolean(id) && (rowById.has(id.toLowerCase()) || Boolean(objects[id.toLowerCase()]));
  const table = () => {
    const list = [];
    const at = new Map();
    const index = (item) => {
      const key = JSON.stringify(item);
      if (!at.has(key)) at.set(key, list.push(item) - 1);
      return at.get(key);
    };
    return { list, index };
  };
  const morphs = table();
  const entries = table();
  // Fields a morph does not have are left out, for size.
  const slim = (m) =>
    Object.fromEntries(
      Object.entries({
        form: m.form,
        gloss: m.gloss,
        category: m.category,
        entryId: linkable(m.entryId) ? m.entryId : '',
        isRoot: m.isRoot,
        dictionaryForm: m.dictionaryForm,
        irregular: m.irregular,
        slots: m.slots.map((s) => ({ ...(linkable(s.id) ? { id: s.id } : {}), name: s.name })),
        features: m.features,
      }).filter(([, v]) => (Array.isArray(v) ? v.length : v)),
    );

  const states = new Map();
  const data = {};
  for (const word of words) {
    const verdict = judge(word, parsed.get(word), grammar);
    if (!verdict) continue;
    states.set(word, verdict.state);
    const item = {};
    if (verdict.state === 'reads') {
      item.r = readingsFromParse(parsed.get(word), found, vernacular, slots).map((r) => r.morphs.map((m) => morphs.index(slim(m))));
    }
    const translation = compactTranslation(parsed.get(word));
    if (translation) item.t = translation;
    if (verdict.entries) {
      item.e = verdict.entries
        .map((id) => rowById.get(id))
        .filter(Boolean)
        .slice(0, MAX_ENTRIES)
        .map(([id, form, gloss, pos, type]) => entries.index({ id, form, gloss, pos, type }));
    }
    if (verdict.incomplete) item.i = 1;
    data[word] = item;
  }
  return { states, data: { words: data, morphs: morphs.list, entries: entries.list } };
}

const LEGEND =
  `<p class="lw-legend">Words in the language: <span class="lw lw-reads">PanGloss reads it</span> · ` +
  `<span class="lw lw-stem">stem in the lexicon</span> · <span class="lw lw-none">no reading</span>. ` +
  `Select a word for its analysis; from the keyboard, Tab reaches each section’s words and the arrow keys move among them.</p>`;

/** The parts of a grammar page that hold the Guide and the issues. */
function panelRanges(html) {
  return ['guide', 'issues'].flatMap((name) => {
    const at = html.indexOf(`data-tab-panel="${name}"`);
    if (at < 0) return [];
    const next = [html.indexOf('<section class="tab-panel"', at), html.indexOf('</main>', at)].filter((i) => i >= 0);
    return [[at, next.length ? Math.min(...next) : html.length]];
  });
}

/**
 * The finished grammar page with its Guide and issues set as live words, and the data for their
 * cards. A program or pack that was asked for and is not there stops the build; a build without
 * PanGloss, or a failing PanGloss run, warns and leaves the words plain.
 */
export function liveWords(html, { code, extracted, phonemes = [], pangloss, pack, warn = console.warn }) {
  const started = Date.now();
  const { summary, lexicon, morphIndex, objects } = extracted;
  const vernacular = summary.vernacularWs?.[0] || code;
  const langs = new Set([code, ...(summary.vernacularWs || [])]);
  const ranges = panelRanges(html);
  const rewrite = (source, part) => {
    let out = source;
    for (const [from, to] of [...ranges].reverse()) out = out.slice(0, from) + part(out.slice(from, to)) + out.slice(to);
    return out;
  };
  const laidOut = rewrite(html, (panel) => layoutInterlinear(panel));
  ranges.splice(0, ranges.length, ...panelRanges(laidOut));

  const grammar = grammarForms({ rows: lexicon.rows, morphForms: morphIndex.f, phonemes });
  const marked = new Set();
  const plain = rewrite(laidOut, (panel) =>
    mapMarks(panel, langs, (text) => {
      const pieces = splitMark(unescapeHtml(text)).filter((p) => p.word).map((p) => p.text);
      if (!isLetterList(pieces, grammar)) for (const w of pieces) marked.add(w);
      return text;
    }),
  );
  if (!marked.size) return { html: plain, data: null, counts: null };
  if (!pangloss) {
    warn(`${code}: ${marked.size} marked words shown plain, without cards: build with --pangloss <program> to analyse them`);
    return { html: plain, data: null, counts: null };
  }
  if (!fs.existsSync(pangloss)) throw new Error(`${code}: the --pangloss program is not there`);
  if (!pack || !fs.existsSync(pack)) throw new Error(`${code}: --pangloss was given but the grammar has no pack`);

  let result;
  try {
    result = analyse([...marked], {
      ask: (requests) => (requests.length ? serve(pangloss, pack, requests) : []),
      grammar,
      rows: lexicon.rows,
      objects,
      vernacular,
    });
  } catch (err) {
    warn(`${code}: words not analysed, shown plain (${err.message})`);
    return { html: plain, data: null, counts: null };
  }

  ranges.splice(0, ranges.length, ...panelRanges(laidOut));
  const counts = { reads: 0, stem: 0, none: 0, stopped: 0, plain: 0 };
  let live = rewrite(laidOut, (panel) =>
    mapMarks(panel, langs, (text) => {
      const pieces = splitMark(unescapeHtml(text));
      const list = isLetterList(pieces.filter((p) => p.word).map((p) => p.text), grammar);
      return pieces
        .map((p) => {
          const state = p.word && !list ? result.states.get(p.text) : undefined;
          if (p.word) counts[state || 'plain']++;
          return state ? `<span class="lw lw-${state}">${esc(p.text)}</span>` : esc(p.text);
        })
        .join('');
    }),
  );
  if (result.states.size) live = live.replace(/<div class="guide-content">/g, (div) => div + LEGEND);
  return { html: live, data: result.data, counts, unique: marked.size, ms: Date.now() - started };
}
