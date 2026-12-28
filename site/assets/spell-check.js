// Spelling checks that look each different word up once, in chunks small enough to let other requests in.

/**
 * `segment(text)` gives words `{ start, end, text }`; `check(words)` gives one result per word;
 * `pause()` lets queued requests run. `run` reports after each chunk, with null for a word not yet
 * checked, and stops silently once a later `run` has begun.
 */
export function createSpellChecker({ segment, check, pause, chunk = 25 }) {
  const known = new Map();
  let latest = 0;
  return {
    clear: () => known.clear(),
    async run(text, report) {
      const mine = ++latest;
      const words = segment(text);
      const missing = [...new Set(words.map((w) => w.text))].filter((word) => !known.has(word));
      // An unfinished answer is shown for this text and asked for again next time.
      const unfinished = new Map();
      let done = 0;
      const send = () =>
        report({
          words,
          results: words.map((w) => known.get(w.text) || unfinished.get(w.text) || null),
          checked: done,
          pending: missing.length - done,
        });
      if (!missing.length) return send();
      while (done < missing.length) {
        if (done) await pause();
        if (mine !== latest) return undefined;
        const part = missing.slice(done, done + chunk);
        const results = check(part);
        part.forEach((word, i) => {
          if (!results[i]) return;
          (results[i].status === 'incomplete' ? unfinished : known).set(word, results[i]);
        });
        done += part.length;
        send();
      }
      return undefined;
    },
  };
}
