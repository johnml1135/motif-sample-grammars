// The two rules of the spelling popover that must not go wrong, kept free of the DOM so they can be tested.

/**
 * `text` with one checked word replaced, or null when the offsets no longer describe it.
 * `word` is `{ start, end, text }` from a check of `checkedText`; comparing the whole text as well
 * as the span keeps an edit from landing on another occurrence of the same word.
 */
export function replaceWord(text, checkedText, word, replacement) {
  if (text !== checkedText || text.slice(word.start, word.end) !== word.text) return null;
  return text.slice(0, word.start) + replacement + text.slice(word.end);
}

/** The suggestions from `incoming` to append after those already `shown` (words), up to `limit` in all. */
export function suggestionsToAppend(shown, incoming, limit) {
  const seen = new Set(shown);
  const added = [];
  for (const suggestion of incoming) {
    if (seen.size >= limit) break;
    if (seen.has(suggestion.word)) continue;
    seen.add(suggestion.word);
    added.push(suggestion);
  }
  return added;
}
