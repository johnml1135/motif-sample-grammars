import { test, expect } from './support/walk.mjs';
import { GRAMMARS, data, exampleWords, hasWords, smallest } from './support/site.mjs';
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

test('objects.json is missing: the drawer shows an error without an unhandled rejection', async ({ page, server, trouble }) => {
  server.faults.missing = /\/data\/objects\.json$/;
  trouble.expect(/404|Failed to load data\/objects\.json/);
  const g = grammarPage(page, grammar.code);
  await g.open('rules');
  await g.expectContent('rules');
  const link = g.panel('rules').locator('a[href^="#obj-"]').first();
  await expect(link).toBeVisible();
  const expectedTitle = (await link.innerText()).trim();
  await link.click();
  await g.expectDrawer(true);
  await expect(page.locator('#drawer-body')).toContainText(/could not be loaded/i);
  server.faults.missing = null;
  await page.locator('#drawer-retry-btn').click();
  await g.expectDrawer(true);
  await expect(g.drawerTitle).toHaveText(expectedTitle);
  await page.locator('#drawer-close').click();
  await g.expectDrawer(false);
  await expect(link).toBeFocused();
});

test('lexicon.json fails then succeeds when the tab is reopened', async ({ page, server, trouble }) => {
  server.faults.missing = /\/data\/lexicon\.json$/;
  trouble.expect(/404|Failed to load data\/lexicon\.json/);
  const g = grammarPage(page, grammar.code);
  await g.open('lexicon');
  await expect(g.panel('lexicon')).toContainText(/could not be loaded/i);
  server.faults.missing = null;
  await g.showTab('sources');
  await g.showTab('lexicon');
  await g.expectContent('lexicon');
  await expect(page.locator('#lex-summary')).toContainText(data(grammar.code, 'lexicon').rows.length.toLocaleString('en-US'));
});

test('words.json fails then retries when the Guide tab is reopened', async ({ page, server, trouble }) => {
  const withWords = GRAMMARS.find((gr) => hasWords(gr.code));
  test.skip(!withWords, 'no grammar has words.json');
  server.faults.missing = /\/data\/words\.json$/;
  trouble.expect(/404|words\.json 404/);
  const g = grammarPage(page, withWords.code);
  const missingWords = page.waitForResponse((r) => /\/data\/words\.json$/.test(r.url()) && r.status() === 404);
  await g.open('guide');
  await missingWords;
  await expect(g.panel('guide').locator('.guide-section .lw').first()).toBeAttached();
  await expect(g.panel('guide').locator('.guide-section .lw[role="button"]')).toHaveCount(0);
  server.faults.missing = null;
  await g.showTab('sources');
  await g.showTab('guide');
  await expect(g.panel('guide').locator('.guide-section .lw[role="button"]').first()).toBeAttached();
});

test('editor.js is missing: Scratchpad falls back to the plain textarea and preview', async ({ page, server, trouble }) => {
  server.faults.missing = /\/assets\/editor\.js$/;
  trouble.expect(/404|text editor did not load|Failed to fetch dynamically imported module|Importing a module script failed/);
  const sp = scratchpad(page, grammar.code);
  await page.goto(`${grammar.code}/#scratchpad`);
  await expect(sp.engineStatus).toHaveClass(/\bready\b/, { timeout: 60_000 });
  const textarea = page.locator('#sp-textarea');
  await expect(textarea).toBeVisible();
  await textarea.fill(exampleWords(grammar)[0]);
  await expect(page.locator('#sp-statusbar')).toHaveText(/^\d+ words? · /);
});

test('static preview mode when no pack is bundled', async ({ page, server }) => {
  let packs = 0;
  page.context().on('request', (r) => r.url().endsWith('.pgpack') && packs++);
  server.faults.rewrite = (p, body) =>
    p.endsWith(`/${grammar.code}/`) || p.endsWith(`/${grammar.code}/index.html`)
      ? Buffer.from(body.toString().replace(/data-has-pack="true"/, 'data-has-pack="false"'))
      : body;
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await expect(sp.statusBar).toContainText('Static preview mode');
  expect(packs).toBe(0);
});

test('typing in Scratchpad after engine failure stays calm and keeps the error notice', async ({ page, server, trouble }) => {
  server.faults.missing = /\.pgpack$/;
  trouble.expect(/404/);
  const sp = scratchpad(page, grammar.code);
  await sp.open();
  await expect(sp.engineStatus).toHaveClass(/\berror\b/);
  await expect(sp.statusBar).toContainText('The other tabs still work');
  const word = exampleWords(grammar)[0];
  await expect(sp.textBox).toBeVisible();
  await sp.clear();
  await sp.expectEmpty();
  await sp.textBox.focus();
  await page.keyboard.type(word);
  await sp.expectText(word);
  await expect(sp.statusBar).toContainText('The other tabs still work');
});
