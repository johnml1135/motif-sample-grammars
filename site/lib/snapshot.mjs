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
  if (snapshot.schema !== SCHEMA || snapshot.schemaVersion !== SCHEMA_VERSION || !snapshot.phonology) {
    throw new Error(`${file} is not a ${SCHEMA} version ${SCHEMA_VERSION} snapshot with phonology`);
  }
  return snapshot;
}

const ENTRIES_START = '\n  "lexicon": {\n    "entries": [';
const ENTRY_END = '\n      }';

/**
 * Yield the lexicon entries one at a time: the lexicon is most of a snapshot and need not be held
 * whole. Relies on the same two-space indent: an entry closes at six spaces.
 */
export async function* readEntries(file, { chunkSize = 1024 * 1024 } = {}) {
  if (!fs.existsSync(file)) throw new Error(`PanGloss snapshot not found: ${file}`);
  const input = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: chunkSize });
  let buffer = '';
  let inEntries = false;
  try {
    for await (const chunk of input) {
      buffer += chunk;
      if (!inEntries) {
        const at = buffer.indexOf(ENTRIES_START);
        if (at < 0) {
          buffer = buffer.slice(-ENTRIES_START.length);
          continue;
        }
        buffer = buffer.slice(at + ENTRIES_START.length);
        inEntries = true;
      }
      // An entry starts on a new line, so this is an empty list.
      if (buffer.startsWith(']')) return;
      let from = 0;
      for (;;) {
        const end = buffer.indexOf(ENTRY_END, from);
        const next = end + ENTRY_END.length;
        if (end < 0 || next >= buffer.length) break;
        const last = buffer[next] !== ',';
        yield JSON.parse(buffer.slice(from, next));
        if (last) return;
        from = next + 1;
      }
      buffer = buffer.slice(from);
    }
  } finally {
    input.destroy();
  }
  throw new Error(`${file} has no complete lexicon`);
}
