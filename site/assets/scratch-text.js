// The Scratchpad's text rules, free of the DOM.
// The editor holds the visitor's text as one fenced code block, which Markdown and FWMD leave as written.

/** `text` as the Markdown of one code block, with a fence no line of the text can close. */
export function wrapText(text) {
  const runs = text.match(/^ {0,3}`+/gm) || [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.trim().length + 1)));
  return text ? `${fence}\n${text}\n${fence}` : `${fence}\n${fence}`;
}

/** The text inside `markdown`, or null when it is no longer one plain code block. */
export function unwrapText(markdown) {
  const match = /^(`{3,})\n(?:([\s\S]*)\n)?\1\n*$/.exec(markdown);
  if (!match) return null;
  const inner = match[2] ?? '';
  // A line that closes the fence early would split the block in two.
  const closes = new RegExp(`^ {0,3}\`{${match[1].length},}[ \\t]*$`, 'm');
  return closes.test(inner) ? null : inner;
}

/** How many leading and trailing UTF-16 units two texts share, without counting any unit twice. */
export function commonEnds(before, after) {
  const max = Math.min(before.length, after.length);
  let head = 0;
  while (head < max && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { head, tail };
}

/**
 * The checked words that still stand after an edit, with their results, moved to where they are now.
 * A word the edit reaches or touches is dropped: typing beside a word changes it.
 */
export function shiftWords(words, results, before, after) {
  const kept = { words: [], results: [] };
  if (before === after) return { words, results };
  const { head, tail } = commonEnds(before, after);
  const oldEnd = before.length - tail;
  const delta = after.length - before.length;
  words.forEach((word, i) => {
    let moved = null;
    // At the very edge of an edit, only space still sets the word apart from it.
    const apart = (at) => /^\s?$/.test(after.charAt(at));
    if (word.end < head || (word.end === head && apart(word.end))) moved = word;
    else if (word.start >= oldEnd) {
      moved = { ...word, start: word.start + delta, end: word.end + delta };
      if (word.start === oldEnd && moved.start > 0 && !apart(moved.start - 1)) moved = null;
    }
    // The segmenter can join a word to its neighbour, so the letters must still be there.
    if (!moved || after.slice(moved.start, moved.end) !== word.text) return;
    kept.words.push(moved);
    kept.results.push(results[i]);
  });
  return kept;
}

/** The index of the word holding `offset`, its end included, or -1. */
export function wordIndexAt(words, offset) {
  if (offset === null || offset === undefined) return -1;
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offset < words[mid].start) hi = mid - 1;
    else if (offset > words[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

const BROWSER_KEYS = new Set(['z', 'y', 'c', 'x', 'v']);
const NATIVE_STYLES = new Set(['b', 'i', 'u']);
const MOVEMENT = /^(Arrow|Home$|End$|Page|Backspace$|Delete$|Control$|Shift$|Alt|Meta$|Tab$|Escape$)/;

/**
 * What to do with a key in the editor, whose formatting keys would break plain text:
 * 'lookup' opens the word at the caret, 'newline' types a line break, 'native' keeps the editor out of it,
 * 'block' also keeps the browser out, and 'pass' leaves the key to the editor.
 */
export function editorKeyAction({ key, code = '', ctrlKey, metaKey, altKey, shiftKey, altGraph = false }) {
  const mod = ctrlKey || metaKey;
  if (altGraph) return 'pass';
  if ((mod && key === '.') || (altKey && !mod && key === 'Enter')) return 'lookup';
  if (key === 'Enter') return mod || shiftKey ? 'newline' : 'pass';
  if (MOVEMENT.test(key) || !(mod || altKey)) return 'pass';
  // By position, so a keyboard layout that is not Latin keeps its undo and select all.
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : /^Key([A-Z])$/.exec(code)?.[1].toLowerCase();
  if (mod && !altKey && BROWSER_KEYS.has(letter)) return 'pass';
  // The browser's own select all keeps the text in its block; the editor's selects the block itself.
  if (mod && !altKey && letter === 'a') return 'native';
  if (mod && !altKey && NATIVE_STYLES.has(letter)) return 'block';
  return 'native';
}
