import { test, expect } from './support/walk.mjs';
import { data, exampleWords, smallest } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';
import { scratchpad } from './pages/scratchpad.mjs';

const grammar = smallest();

/** The parser is out, the page says so, and everything that does not need it still works. */
async function expectSaidAndRestWorks(page, message) {
  const g = grammarPage(page, grammar.code);
  await g.open('try');
  await expect(g.status).toHaveClass(/\berror\b/);
  await expect(g.status).toContainText(message);
  await g.wordInput.fill(exampleWords(grammar)[0]);
  await g.wordInput.press('Enter');
  await expect(g.output).toContainText('The other tabs still work');
  await expect(g.output).not.toContainText(/Waiting|Parsing/);

  const sp = scratchpad(page, grammar.code);
  await g.showTab('scratchpad');
  await expect(sp.engineStatus).toHaveClass(/\berror\b/);
  await expect(sp.statusBar).toContainText('The other tabs still work');

  for (const id of ['guide', 'rules', 'lexicon', 'phonology']) {
    await g.showTab(id);
    await g.expectContent(id);
  }
}

for (const [what, missing] of [
  ['the grammar pack', /\.pgpack$/],
  ['the engine script', /\/pg_wasm\.js$/],
  ['the WASM file', /\.wasm$/],
]) {
  test(`${what} is missing: the page says so and the rest works`, async ({ page, server, trouble }) => {
    server.faults.missing = missing;
    trouble.expect(/404/);
    await expectSaidAndRestWorks(page, 'Could not load');
  });
}

test('the engine refuses the grammar: the page says so and the rest works', async ({ page, server }) => {
  server.faults.rewrite = (path, body) => (path.endsWith('.pgpack') ? Buffer.from('not a grammar pack') : body);
  await expectSaidAndRestWorks(page, 'does not work for this grammar');
});

test('a data file is missing: the other tabs still work', async ({ page, server, trouble }) => {
  server.faults.missing = /\/data\/rules\.json$/;
  trouble.expect(/404|Failed to load data\/rules\.json/);
  const g = grammarPage(page, grammar.code);
  await g.open('rules');
  await expect(g.panel('rules')).toContainText(/could not be loaded/i);
  await g.showTab('lexicon');
  await g.expectContent('lexicon');
  await expect(page.locator('#lex-summary')).toContainText(data(grammar.code, 'lexicon').rows.length.toLocaleString('en-US'));
});
