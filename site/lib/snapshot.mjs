// The parts of a `pangloss import` snapshot the site uses. Nothing here opens a FieldWorks file.
import fs from 'node:fs';
import readline from 'node:readline';

const SCHEMA = 'pangloss.snapshot';
const SCHEMA_VERSION = 4;
const WANTED = ['schema', 'schemaVersion', 'project', 'featureSystems', 'phonology', 'morphology'];
/**
 * Read only the parts of a snapshot the site uses. A snapshot is pretty-printed with two-space
 * indent, so each top-level property starts a line, and reading stops before the large lexicon.
 */
export async function readSnapshot(file) {
  if (!fs.existsSync(file)) throw new Error(`PanGloss snapshot not found: ${file}`);
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const snapshot = {};
  let key = null;
  let buffer = [];
  const flush = () => {
    if (key && WANTED.includes(key)) snapshot[key] = JSON.parse(buffer.join('\n').replace(/,\s*$/, ''));
    key = null;
    buffer = [];
  };
  try {
    for await (const line of lines) {
      const start = /^ {2}"(\w+)": (.*)$/.exec(line);
      if (start || line === '}') {
        flush();
        if (line === '}' || WANTED.every((k) => k in snapshot)) break;
        key = start[1];
        buffer = [start[2]];
      } else if (key && WANTED.includes(key)) {
        buffer.push(line);
      }
    }
  } finally {
    lines.close();
    input.destroy();
  }
  if (snapshot.schema !== SCHEMA || snapshot.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`${file} is not a ${SCHEMA} version ${SCHEMA_VERSION} snapshot`);
  }
  for (const part of ['phonology', 'morphology']) {
    if (!snapshot[part]) throw new Error(`${file} has no ${part}`);
  }
  return snapshot;
}

const ENTRIES_START = '\n  "lexicon": {\n    "entries": [';
const ENTRY_END = '\n      }';
const LEXICON_END = '\n  }';

const parseEntry = (file, text) => {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: a lexicon entry is not valid JSON: ${err.message}`);
  }
};

/**
 * Yield the lexicon entries one at a time: the lexicon is most of a snapshot and need not be held
 * whole. Relies on the same two-space indent: an entry closes at six spaces. Once the last entry has
 * been taken, `lexicon.missingLexemeForms` holds the entries whose last allomorph is not the lexeme
 * form; it follows the entries in the file.
 */
export async function* readEntries(file, { chunkSize = 1024 * 1024, lexicon = {} } = {}) {
  if (!fs.existsSync(file)) throw new Error(`PanGloss snapshot not found: ${file}`);
  const input = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: chunkSize });
  let buffer = '';
  let state = 'before';
  try {
    for await (const chunk of input) {
      // A CR can only be part of a line ending here: JSON escapes it inside strings.
      buffer += chunk.replaceAll('\r', '');
      if (state === 'before') {
        const at = buffer.indexOf(ENTRIES_START);
        if (at < 0) {
          buffer = buffer.slice(-ENTRIES_START.length);
          continue;
        }
        buffer = buffer.slice(at + ENTRIES_START.length);
        state = 'entries';
      }
      if (state === 'entries') {
        // An entry starts on a new line, so this is an empty list.
        if (buffer.startsWith(']')) state = 'after';
        let from = 0;
        while (state === 'entries') {
          const end = buffer.indexOf(ENTRY_END, from);
          const next = end + ENTRY_END.length;
          if (end < 0 || next >= buffer.length) break;
          if (buffer[next] !== ',') state = 'after';
          yield parseEntry(file, buffer.slice(from, next));
          from = next + (state === 'entries' ? 1 : 0);
        }
        buffer = buffer.slice(from);
      }
      if (state === 'after') {
        const end = buffer.indexOf(LEXICON_END);
        if (end < 0) continue;
        const missing = /"missingLexemeForms": \[([^\]]*)\]/.exec(buffer.slice(0, end))?.[1] ?? '';
        lexicon.missingLexemeForms = new Set([...missing.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
        return;
      }
    }
  } finally {
    input.destroy();
  }
  throw new Error(`${file} has no ${state === 'before' ? 'lexicon' : 'complete lexicon'}`);
}
