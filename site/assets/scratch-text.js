// The Scratchpad's text rules, free of the DOM.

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
