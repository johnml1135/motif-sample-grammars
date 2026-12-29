// docs/adr/0007: the site parses a .fwdata file only for the Guide's records and the open issues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeXml, readListRecords, streamFwdata } from '../lib/fwdata-guide-records.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GRAMMARS = path.join(SITE, 'test/fixtures/issues-grammar');
const PARSER = 'lib/fwdata-guide-records.mjs';

const sources = ['build.mjs', ...['lib', 'assets'].flatMap((d) => fs.readdirSync(path.join(SITE, d)).map((f) => `${d}/${f}`))]
  .filter((f) => /\.m?js$/.test(f))
  .map((f) => [f, fs.readFileSync(path.join(SITE, f), 'utf8')]);
const having = (pattern) => sources.filter(([, text]) => pattern.test(text)).map(([f]) => f).sort();

test('only the Guide and issues reader knows the .fwdata format, and only the issues reader may stream one', () => {
  assert.deepEqual(having(/<rt\b|objsur/), [PARSER]);
  assert.deepEqual(having(/fwdata-guide-records/), ['build.mjs', 'lib/issues.mjs']);
  // The build may take the one narrow reader from it, and nothing that would read other records.
  const build = sources.find(([f]) => f === 'build.mjs')[1];
  assert.deepEqual(build.split('\n').filter((l) => l.includes('fwdata-guide-records')), [
    "import { readListRecords } from './lib/fwdata-guide-records.mjs';",
  ]);
  const issues = sources.find(([f]) => f === 'lib/issues.mjs')[1];
  assert.doesNotMatch(issues, /export[^;\n]*(streamFwdata|fwdata-guide-records)/);
});

// Watches the build's own reads of any file that holds a FieldWorks project, whatever its name, so a
// renamed copy is caught too. NOT caught: a child process reading a project, a copy whose
// <languageproject> root has been removed or moved past the first 4 KB, reads through fs APIs not
// listed below, and code that the fixture build never runs.
test('a build reads a FieldWorks project only from that reader, or to hash it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-boundary-'));
  const log = path.join(dir, 'opened.txt');
  const spy = path.join(dir, 'spy.mjs');
  fs.writeFileSync(
    spy,
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const note = fs.appendFileSync;
const { openSync, readSync, closeSync } = fs;
const isProject = (target) => {
  if (String(target).endsWith('.fwdata')) return true;
  try {
    const fd = openSync(target, 'r');
    const head = Buffer.alloc(4096);
    const length = readSync(fd, head, 0, head.length, 0);
    closeSync(fd);
    return head.toString('utf8', 0, length).includes('<languageproject');
  } catch {
    return false;
  }
};
Error.stackTraceLimit = 30;
for (const [object, name] of [[fs, 'createReadStream'], [fs, 'readFileSync'], [fs, 'openSync'], [fs, 'readFile'], [fs.promises, 'readFile'], [fs.promises, 'open']]) {
  const real = object[name];
  object[name] = function (target, ...rest) {
    if (typeof target !== 'number' && isProject(target)) note(${JSON.stringify(log)}, JSON.stringify([name, new Error().stack]) + '\\n');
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

test('the reader names list records, and of any other record says only its class', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-records-'));
  const file = path.join(dir, 'xx.fwdata');
  const record = (cls, guid) =>
    `<rt class="${cls}" guid="${guid}">\n<Abbreviation>\n<AUni ws="fr">ABR</AUni>\n</Abbreviation>\n<Name>\n<AUni ws="fr">Livre &amp; &lt;notes&gt;</AUni>\n</Name>\n</rt>\n`;
  fs.writeFileSync(file, `<languageproject>\n${record('CmPossibility', 'aa')}${record('PartOfSpeech', 'bb')}${record('CmPossibility', 'cc')}</languageproject>\n`);
  const cards = await readListRecords(file, ['aa', 'bb'], ['fr']);
  assert.deepEqual(cards, {
    aa: { guid: 'aa', kind: 'Reference / Feature', name: 'Livre & <notes>', subtitle: 'ABR', description: '', fields: [] },
    bb: {
      guid: 'bb',
      kind: 'PartOfSpeech',
      name: 'bb',
      subtitle: 'A FieldWorks record of class PartOfSpeech',
      description: 'The site shows no details of this kind of record.',
      fields: [],
    },
  });
  fs.rmSync(dir, { recursive: true });
});

test('streamFwdata handles chunk boundaries, self-closing tags, and XML entities', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-chunks-'));
  const file = path.join(dir, 'chunks.fwdata');
  const xml =
    '<languageproject>\n' +
    '<rt class="CmPossibility" guid="AA-1"><Name><AUni ws="en">caf&#xe9; &#233; &apos;hi&apos; &lt;b&gt; &quot;q&quot; &amp; z</AUni></Name></rt>\n' +
    '<rt class="PartOfSpeech" guid="BB-2"/>\n' +
    '<rt class="CmPossibility" guid="CC-3"><Name><AUni ws="en">skip</AUni></Name></rt>\n' +
    '</languageproject>\n';
  fs.writeFileSync(file, xml, 'utf8');
  const realCreateReadStream = fs.createReadStream;
  try {
    for (const chunkSize of [1, 7, 64]) {
      fs.createReadStream = (target, opts) => realCreateReadStream(target, { ...opts, highWaterMark: chunkSize });
      const seen = [];
      await streamFwdata(file, new Set(['PartOfSpeech']), new Set(['aa-1']), (cls, guid, body) => {
        seen.push({ cls, guid, body });
      });
      assert.equal(seen.length, 2, `chunkSize=${chunkSize}`);
      assert.equal(seen[0].cls, 'CmPossibility');
      assert.equal(seen[0].guid, 'aa-1');
      assert.equal(decodeXml(seen[0].body.match(/<AUni[^>]*>([\s\S]*?)<\/AUni>/)[1]), "café é 'hi' <b> \"q\" & z");
      assert.equal(seen[1].cls, 'PartOfSpeech');
      assert.equal(seen[1].guid, 'bb-2');
      assert.equal(seen[1].body, '');
    }
  } finally {
    fs.createReadStream = realCreateReadStream;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
