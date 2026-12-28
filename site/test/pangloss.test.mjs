import test from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../lib/remote.mjs';
import { newIssueUrl } from '../lib/html.mjs';
import { benchmarkMarkdown, loadPanGloss, readmeSection, renderPanGlossMain } from '../lib/pangloss.mjs';

const offline = (warnings) =>
  createRemote({
    fetchImpl: async () => {
      throw new Error('network is off');
    },
    onWarn: (m) => warnings.push(m),
  });

test('without a network the pages still render and link to GitHub, with warnings', async () => {
  const warnings = [];
  const remote = offline(warnings);
  const page = renderPanGlossMain(await loadPanGloss(remote, 'v9.9.9'));
  assert.match(page, /releases\/tag\/v9\.9\.9/);
  assert.match(page, /blob\/v9\.9\.9\/README\.md#performance/);
  assert.match(page, /could not be loaded/);
  assert.ok(warnings.length >= 2);
});

test('README sections are rendered as written, with links resolved at the tag and no raw HTML', () => {
  const readme = [
    '# PanGloss',
    'Lede <script>alert(1)</script> [docs](docs/a.md) [bad](javascript:alert(1)).',
    '## Performance',
    'Intro.',
    '<!-- bench:begin -->',
    '| grammar | result |',
    '|---|---|',
    '| x | no claim: too short |',
    '<!-- bench:end -->',
    '### Benchmark it yourself',
    '```',
    '## not a heading',
    '```',
    '## Where it runs',
    'Here.',
  ].join('\n');
  assert.equal(readmeSection(readme, 'Where it runs'), 'Here.');
  assert.match(benchmarkMarkdown(readme), /no claim: too short/);
  assert.doesNotMatch(benchmarkMarkdown(readme), /yourself|bench:/);
  assert.equal(benchmarkMarkdown('## Performance\nno markers'), '');
  const page = renderPanGlossMain({ version: 'v9.9.9', readme, assets: null });
  assert.match(page, /href="https:\/\/github\.com\/sillsdev\/PanGloss\/blob\/v9\.9\.9\/docs\/a\.md"/);
  assert.match(page, /no claim: too short/);
  assert.doesNotMatch(page, /<script>|href="javascript:/);
});

test('the report link prefills the language', () => {
  assert.equal(new URL(newIssueUrl('swh', 'Swahili')).searchParams.get('title'), 'swh: ');
});

test('the performance tables say which version was measured, and when the site uses another', () => {
  const readme = '## Performance\nIntro.\n<!-- bench:begin -->\nPanGloss v0.1.0 on a PC.\n\n| a |\n|---|\n| 1 |\n<!-- bench:end -->\n';
  const other = renderPanGlossMain({ version: 'v0.2.0', readme, assets: null });
  assert.match(other, /measured with PanGloss v0\.1\.0\.<\/strong> This differs from the version this site uses, v0\.2\.0/);
  assert.doesNotMatch(renderPanGlossMain({ version: 'v0.1.0', readme, assets: null }), /This differs/);
  assert.doesNotMatch(other, /How it works/);
});

test('the GitHub token is sent to api.github.com and nowhere else, and is never logged', async () => {
  const sent = [];
  const warnings = [];
  const remote = createRemote({
    token: 'secret-token',
    fetchImpl: async (url, { headers }) => {
      sent.push([new URL(url).host, headers.authorization]);
      return { ok: false, status: 403 };
    },
    onWarn: (m) => warnings.push(m),
  });
  await remote.api('repos/o/r');
  await remote.text('https://raw.githubusercontent.com/o/r/main/README.md');
  assert.deepEqual(sent, [['api.github.com', 'Bearer secret-token'], ['raw.githubusercontent.com', undefined]]);
  assert.doesNotMatch(warnings.join(), /secret-token/);
});
