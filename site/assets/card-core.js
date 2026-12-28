// What the word cards say and where they go, kept free of the DOM so it can be tested.
// Everything comes from PanGloss answers: `parse`, `lexiconEntry` and `templates`.

const firstText = (byWritingSystem, preferred) =>
  byWritingSystem?.[preferred] || Object.values(byWritingSystem || {})[0] || '';

/** The MSA ids named by a `parse` answer's analyses, for one `lexiconEntry` request. */
export function msaIdsOf(parse) {
  const ids = new Set();
  for (const analysis of parse?.analyses || []) {
    for (const morph of analysis.morphs || []) if (morph.msa) ids.add(morph.msa);
  }
  return [...ids].slice(0, 1000);
}

/**
 * The readings of a word: `parse` gives the morphemes as ids, `entries` (from `lexiconEntry`)
 * give their forms, glosses and categories. Readings that would read the same are given once.
 */
export function readingsFromParse(parse, entries, vernacular, slots = new Map()) {
  const byMsa = new Map();
  for (const entry of entries || []) {
    for (const msa of entry.msas || []) byMsa.set(msa.id, { entry, msa });
  }
  const seen = new Set();
  const readings = [];
  for (const analysis of parse?.analyses || []) {
    const morphs = (analysis.morphs || []).map((m) => {
      const found = byMsa.get(m.msa);
      const entry = found?.entry;
      const allomorph = entry?.allomorphs?.find((a) => a.id === m.form);
      const sense = entry?.senses?.find((s) => s.msaId === m.msa) || entry?.senses?.[0];
      const morphType = firstText(entry?.morphType, 'en');
      const written = m.guessedString || firstText(allomorph?.form, vernacular) || firstText(entry?.headword, vernacular);
      // A process has no letters of its own; its sense says when the process is a copying one.
      const reduplication =
        !written && [firstText(sense?.gloss, 'en'), firstText(sense?.definition, 'en')].some((text) => /\bredup/i.test(text));
      return {
        formId: m.form || '',
        msaId: m.msa || '',
        entryId: entry?.id || '',
        form: written || (reduplication ? 'reduplication' : '?'),
        reduplication,
        gloss: firstText(sense?.gloss, 'en'),
        category: firstText(sense?.posName, 'en') || firstText(sense?.posAbbr, 'en'),
        isRoot: found ? found.msa.kind === 'stem' : Boolean(m.guessedString),
        morphType,
        guessed: Boolean(m.guessedString),
        // PanGloss names no form for some morphemes, an irregular variant among them.
        dictionaryForm: Boolean(entry) && !allomorph && !m.guessedString,
        irregular: Boolean(m.inflType),
        slots: slots.get(m.msa)?.slots || [],
        features: slots.get(m.msa)?.features || [],
      };
    });
    const key = JSON.stringify(morphs.map((m) => [m.form, m.gloss, m.category, m.entryId]));
    if (seen.has(key)) continue;
    seen.add(key);
    readings.push({ morphs });
  }
  return readings;
}

/** The root's gloss (both roots' for a compound) and the morpheme-by-morpheme gloss line. */
export function glossSummary(reading) {
  const morphs = reading?.morphs || [];
  const roots = morphs.filter((m) => m.isRoot);
  return {
    root: roots.map((m) => m.gloss || (m.guessed ? 'unknown root' : '')).filter(Boolean).join(' + '),
    line: morphs.map((m) => firstSense(m.gloss) || '?').join('-'),
  };
}

// The line stays one line, so a long definition is cut to its first part; the card has it whole.
// A comma inside parentheses belongs to the part it is in.
const firstSense = (gloss) => gloss.split(/[;,](?![^()]*\))/)[0].trim();

export function moreReadingsText(count) {
  if (count <= 1) return '';
  return `+${count - 1} more reading${count === 2 ? '' : 's'}`;
}

/** Why a looked-up word has no gloss, or '' when it has one. */
export function noGlossText(answer) {
  if (!answer) return '';
  if (answer.error) return 'No gloss: the lookup failed.';
  if (answer.readings.length) return '';
  return answer.status === 'ok'
    ? 'No gloss: this grammar cannot parse it.'
    : 'No gloss: the parse did not finish in time.';
}

// ---- How a suggestion differs from the typed word ----

export function graphemes(text) {
  if (typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter().segment(text), (s) => s.segment);
  }
  return text.match(/\P{M}\p{M}*|\p{M}+/gu) || [];
}

/**
 * The suggested word as runs `{ text, changed, removedBefore }`, from a longest common subsequence
 * of letters. `removedBefore` marks a place where typed letters are gone and none replaced them;
 * a final empty run carries a removal at the end.
 */
export function diffLetters(typed, suggested) {
  // Pasted text may be decomposed, while suggestions come composed.
  const a = graphemes(typed.normalize('NFC'));
  const b = graphemes(suggested.normalize('NFC'));
  const swapped = swapAt(a, b);
  if (swapped >= 0) {
    return [
      { text: b.slice(0, swapped).join(''), changed: false, removedBefore: false },
      { text: b.slice(swapped, swapped + 2).join(''), changed: true, removedBefore: false },
      { text: b.slice(swapped + 2).join(''), changed: false, removedBefore: false },
    ].filter((run) => run.text);
  }
  const lcs = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const runs = [];
  const push = (text, changed, removedBefore = false) => {
    const last = runs[runs.length - 1];
    if (last && last.changed === changed && !removedBefore) last.text += text;
    else runs.push({ text, changed, removedBefore });
  };
  let i = 0;
  let j = 0;
  let removed = 0;
  let added = 0;
  // Letters dropped and not replaced since the last common letter show as a removal.
  const takeRemoval = () => {
    const gone = removed > 0 && added === 0;
    removed = 0;
    added = 0;
    return gone;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push(b[j], false, takeRemoval());
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])) {
      removed++;
      i++;
    } else {
      push(b[j], true);
      added++;
      j++;
    }
  }
  if (takeRemoval()) runs.push({ text: '', changed: false, removedBefore: true });
  return runs;
}

/** Where two neighbouring letters changed places, or -1 when that is not the whole difference. */
function swapAt(a, b) {
  if (a.length !== b.length) return -1;
  const i = a.findIndex((letter, k) => letter !== b[k]);
  if (i < 0 || a[i] !== b[i + 1] || a[i + 1] !== b[i]) return -1;
  return a.slice(i + 2).every((letter, k) => letter === b[i + 2 + k]) ? i : -1;
}

const COUNT_WORDS = ['no', 'one', 'two', 'three'];

/** The kind of change in plain words. */
export function changeText({ kind, edits }) {
  if (kind === 'case') return 'only capital letters differ';
  if (kind === 'diacritic') return 'only accents or other marks differ';
  if (kind === 'script') return 'letters from another writing system are replaced';
  if (edits > 0) return `${COUNT_WORDS[edits] || edits} letter${edits === 1 ? '' : 's'} different`;
  return 'a spelling variant';
}

// ---- Slots and affix features ----

/** `CanonicalFeature` entries as "name: value" strings. */
export function featureTexts(features, prefix = '') {
  return (features || []).flatMap(({ feature, value }) => {
    const name = feature?.label;
    if (!name) return [];
    if (Array.isArray(value?.complex)) return featureTexts(value.complex, name === 'head' ? prefix : `${prefix}${name} `);
    const text = (value?.symbolic || []).map((v) => v.label).filter(Boolean).join(' or ');
    return text ? [`${prefix}${name}: ${text}`] : [];
  });
}

/** From a `templates` answer: for each inflectional affix's MSA id, its slots and features. */
export function slotsByMsa(answer) {
  const map = new Map();
  for (const template of answer?.templates || []) {
    for (const slot of template.slots || []) {
      for (const affix of slot.affixes || []) {
        if (!affix.msaGuid) continue;
        const found = map.get(affix.msaGuid) || { slots: [], features: [] };
        map.set(affix.msaGuid, found);
        // One slot sits in several templates.
        if (!found.slots.some((s) => s.id === slot.guid && s.name === slot.name)) {
          found.slots.push({ id: slot.guid || '', name: slot.name || '' });
        }
        for (const text of featureTexts(affix.features)) {
          if (!found.features.includes(text)) found.features.push(text);
        }
      }
    }
  }
  return map;
}

// ---- One lookup at a time ----

/**
 * The worker is one thread and a call cannot be cancelled, so words are looked up one per
 * message: `want` queues them, `clear` drops those not yet sent, and answers are kept by word.
 */
export function createLookup(send) {
  const answers = new Map();
  let queue = [];
  let inflight = null;
  const next = () => {
    if (inflight !== null) return;
    while (queue.length) {
      const word = queue.shift();
      if (answers.has(word)) continue;
      inflight = word;
      send(word);
      return;
    }
  };
  return {
    get: (word) => answers.get(word),
    want(word, { first = false } = {}) {
      if (answers.has(word) || inflight === word) return;
      queue = queue.filter((w) => w !== word);
      if (first) queue.unshift(word);
      else queue.push(word);
      next();
    },
    receive(word, answer) {
      // A failure is not kept, so asking again tries again.
      if (!answer.error) answers.set(word, answer);
      if (inflight === word) inflight = null;
      next();
    },
    clear() {
      queue = [];
    },
  };
}

// ---- Where the card goes ----

/**
 * Below the anchor, else above it, else on the roomier side with its height cut to fit: the card
 * never covers its anchor and stays inside the viewport. All values are viewport pixels.
 */
export function placeCard(anchor, size, viewport, gap = 6, margin = 8) {
  const below = viewport.height - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  const useBelow = size.height <= below || (size.height > above && below >= above);
  const height = Math.max(0, Math.min(size.height, useBelow ? below : above));
  const width = Math.min(size.width, viewport.width - 2 * margin);
  return {
    top: useBelow ? anchor.bottom + gap : anchor.top - gap - height,
    left: Math.max(margin, Math.min(anchor.left, viewport.width - width - margin)),
    width,
    maxHeight: height,
  };
}
