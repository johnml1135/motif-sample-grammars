// docs/adr/0007: the site parses a .fwdata file only for the Guide's records and the open issues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readListRecords } from '../lib/fwdata-guide-records.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GRAMMARS = path.join(SITE, 'test/fixtures/issues-grammar');
const PARSER = 'lib/fwdata-guide-records.mjs';

const sources = ['build.mjs', ...['lib', 'assets'].flatMap((d) => fs.readdirSync(path.join(SITE, d)).map((f) => `${d}/${f}`))]
  .filter((f) => /\.m?js$/.test(f))
  .map((f) => [f, fs.readFileSync(path.join(SITE, f), 'utf8')]);
const having = (pattern) => sources.filter(([, text]) => pattern.test(text)).map(([f]) => f).sort();

test('only the Guide and issues reader knows the .fwdata format, and only two modules use it', () => {
  assert.deepEqual(having(/<rt\b|objsur/), [PARSER]);
  assert.deepEqual(having(/fwdata-guide-records\.mjs/), ['build.mjs', 'lib/issues.mjs']);
});

test('a build opens a .fwdata file only from that reader, or to hash it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-boundary-'));
  const log = path.join(dir, 'opened.txt');
  const spy = path.join(dir, 'spy.mjs');
  fs.writeFileSync(
    spy,
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const note = fs.appendFileSync;
Error.stackTraceLimit = 30;
for (const [object, name] of [[fs, 'createReadStream'], [fs, 'readFileSync'], [fs, 'openSync'], [fs, 'readFile'], [fs.promises, 'readFile'], [fs.promises, 'open']]) {
  const real = object[name];
  object[name] = function (target, ...rest) {
    if (String(target).endsWith('.fwdata')) note(${JSON.stringify(log)}, JSON.stringify([name, new Error().stack]) + '\\n');
    return real.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
`,
  );
  try {
    execFileSync(process.execPath, [
      '--import', pathToFileURL(spy).href, path.join(SITE, 'build.mjs'), '--out', path.join(dir, 'out'),
      '--grammars', GRAMMARS, '--packs', path.join(dir, 'none'), '--wasm', path.join(dir, 'none'),
      '--snapshots', path.join(SITE, 'test/fixtures/issues-snapshots'),
    ], { env: { ...process.env, PANGLOSS_VERSION: '' }, stdio: 'pipe' });
    const opened = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)[1]);
    assert.ok(opened.length, 'the spy saw the issues being read');
    for (const stack of opened) assert.match(stack, /fwdata-guide-records\.mjs|lib\/quality\.mjs/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the reader gives cards for list records only, never for grammar objects', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-records-'));
  const file = path.join(dir, 'xx.fwdata');
  const record = (cls, guid) =>
    `<rt class="${cls}" guid="${guid}">\n<Abbreviation>\n<AUni ws="fr">ABR</AUni>\n</Abbreviation>\n<Name>\n<AUni ws="fr">Livre &amp; &lt;notes&gt;</AUni>\n</Name>\n</rt>\n`;
  fs.writeFileSync(file, `<languageproject>\n${record('CmPossibility', 'aa')}${record('PartOfSpeech', 'bb')}${record('CmPossibility', 'cc')}</languageproject>\n`);
  const cards = await readListRecords(file, ['aa', 'bb'], ['fr']);
  assert.deepEqual(cards, {
    aa: { guid: 'aa', kind: 'Reference / Feature', name: 'Livre & <notes>', subtitle: 'ABR', description: '', fields: [] },
  });
  fs.rmSync(dir, { recursive: true });
});
