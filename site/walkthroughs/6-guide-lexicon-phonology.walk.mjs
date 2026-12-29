import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/walk.mjs';
import { GRAMMARS, REPO_ROOT, data, exists, hasGuide, hasGuideLinks, hasGuideSource, hasPhonemes, lexiconRows, notWalked } from './support/site.mjs';
import { grammarPage } from './pages/grammar.mjs';

for (const grammar of GRAMMARS) {
  const { code, name, summary } = grammar;

  test(`${name}: the Guide the grammar has is in the page`, async ({ page }) => {
    test.skip(!hasGuide(grammar) && !hasGuideSource(code), 'the grammar has no Guide');
    expect(hasGuide(grammar), 'the grammar has a Guide file, and its page has no Guide section').toBe(true);
    const g = grammarPage(page, code);
    await g.open('guide');
    await expect(g.panel('guide').locator('.guide-section')).toHaveCount(grammar.guideStats.totalRecords);
    await expect(g.panel('guide').locator('.toc-link')).toHaveCount(grammar.guideStats.totalRecords);
  });

  test(`${name}: links in the Guide open their objects`, async ({ page }) => {
    test.skip(!hasGuideLinks(grammar), 'the Guide links no object of the grammar');
    const g = grammarPage(page, code);
    const objects = data(code, 'objects');
    const rows = lexiconRows(code);
    await g.open('guide');
    const links = g.panel('guide').locator('.guide-section .fw-obj-link[data-guid]');
    const guids = await links.evaluateAll((all) => all.map((a) => a.dataset.guid.toLowerCase()));
    // A link to another section of the Guide goes there instead (10-guide-words walks those).
    const sections = new Set(await page.locator('.guide-section[data-record]').evaluateAll((all) => all.map((s) => s.dataset.record.toLowerCase())));
    const known = guids.flatMap((id, i) => (!sections.has(id) && (objects[id] || rows.has(id)) ? [{ id, i }] : []));
    expect(guids.length, 'the data counts links, and the Guide shows none').toBeGreaterThan(0);
    if (!known.length) return notWalked(test, 'a Guide link to an object', 'every link of the Guide goes to another section');
    // The first, one from the middle and the last.
    for (const { id, i } of [known[0], known[Math.floor(known.length / 2)], known.at(-1)]) {
      await links.nth(i).click();
      await g.expectDrawer(true);
      await expect(g.drawerTitle).toHaveText(objects[id]?.name || rows.get(id)[1]);
      await expect(page.locator('#drawer-kind')).not.toHaveText('Unresolved Object');
      await page.keyboard.press('Escape');
      await g.expectDrawer(false);
    }
  });

  test(`${name}: the lexicon search finds an entry and opens it`, async ({ page }) => {
    const g = grammarPage(page, code);
    const rows = data(code, 'lexicon').rows;
    const row = rows.find((r) => r[4] === 'stem' && r[1].length > 3 && r[2] && !r[1].startsWith('(')) || rows[0];
    await g.open('lexicon');
    await g.expectContent('lexicon');
    await expect(page.locator('#lex-summary')).toContainText(`of ${rows.length.toLocaleString('en-US')} entries`);
    await page.locator('#lex-search').fill(row[1]);
    const found = page.locator(`#lex-tbody tr[data-guid="${row[0]}"]`);
    const next = page.locator('#lex-next');
    // Many forms can contain the one searched for.
    while (!(await found.count()) && (await next.isEnabled())) await next.click();
    await expect(found).toContainText(row[2]);
    await found.click();
    await g.expectDrawer(true);
    await expect(g.drawerTitle).toHaveText(data(code, 'objects')[row[0].toLowerCase()]?.name || row[1]);
    await g.drawerClose.click();
    await g.expectDrawer(false);
  });

  test(`${name}: Phonology shows the sounds and the rules`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('phonology');
    const panel = g.panel('phonology');
    await expect(panel.locator('.ph-rule')).toHaveCount(summary.phonRules);
    if (!hasPhonemes(grammar)) return notWalked(test, 'choosing a sound', 'the grammar has no phonemes');
    const pick = panel.locator('.ph-view:visible .ph-pick').first();
    await pick.click();
    await expect(panel.locator('.ph-detail')).toBeVisible();
    await expect(panel.locator('.ph-status')).toContainText('is selected');
    await panel.locator('.ph-detail').getByRole('button', { name: 'Close' }).click();
    await expect(panel.locator('.ph-detail')).toBeHidden();
    await expect(pick).toBeFocused();
    const views = panel.locator('[data-show-view="classes"]');
    if (await views.count()) {
      await views.click();
      await expect(panel.locator('.ph-view[data-view="classes"]')).toBeVisible();
    }
  });

  test(`${name}: Quality, licence and README say what they should`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('quality');
    const quality = g.panel('quality');
    if (exists(`quality/${code}.json`)) {
      await expect(quality.locator('.quality-figure strong').first()).toHaveText(/\d%/);
      await expect(quality).toContainText('Non-words accepted');
    } else {
      await expect(quality).toContainText(/not measured/i);
    }

    await g.showTab('sources');
    const readme = fs.readFileSync(path.join(REPO_ROOT, 'grammars', code, 'README.md'), 'utf8');
    const title = /^#+ +(.+)$/m.exec(readme)[1].replace(/[*_`]/g, '').trim();
    await expect(g.panel('sources').getByRole('heading', { name: title }).first()).toBeVisible();

    await g.panel('sources').getByRole('link', { name: 'View the full licence text' }).click();
    await expect(page).toHaveURL(new RegExp(`${code}/LICENSE\\.txt$`));
    const response = await page.request.get(`${code}/LICENSE.txt`);
    expect(response.ok()).toBe(true);
    expect((await response.text()).length).toBeGreaterThan(200);
  });

  test(`${name}: search, filters, Phonology highlights, and Quality details work`, async ({ page }) => {
    const g = grammarPage(page, code);
    await g.open('guide');
    if (hasGuide(grammar) && grammar.guideStats.totalRecords > 1) {
      const search = g.panel('guide').locator('.guide-search');
      const targetId = (await g.panel('guide').locator('.guide-section .guide-section-id').last().innerText()).trim();
      await search.fill(targetId);
      await expect(g.panel('guide').locator('.guide-section:not(.hidden)')).not.toHaveCount(0);
      await expect(g.panel('guide').locator('.guide-section:not(.hidden)').first()).toContainText(targetId);
      await search.fill('zzqxv-no-match');
      await expect(g.panel('guide').locator('.guide-section:not(.hidden)')).toHaveCount(0);
      await search.fill('');
      await expect(g.panel('guide').locator('.guide-section')).toHaveCount(grammar.guideStats.totalRecords);
    }

    await g.showTab('rules');
    await g.expectContent('rules');
    const rulesFilter = g.panel('rules').locator('#rules-filter');
    await rulesFilter.fill('zzqxv-no-match');
    await expect(g.panel('rules').locator('#rules-list')).toContainText(/No (matching|compound|stem)/i);
    await rulesFilter.fill('');
    await expect(g.panel('rules').locator('#rules-list')).not.toContainText(/No matching/i);

    await g.showTab('lexicon');
    await g.expectContent('lexicon');
    const rows = data(code, 'lexicon').rows;
    const withGlossAndPos = rows.find((r) => r[2] && r[2].length >= 4 && r[3] && /^[\p{L}\p{N}]+$/u.test(r[2].split(/\s+/)[0]));
    if (withGlossAndPos) {
      if (await page.locator('#lex-next').isEnabled()) {
        await page.locator('#lex-next').click();
        await expect(page.locator('#lex-page-info')).toContainText('Page 2 of');
      }
      const word = withGlossAndPos[2].split(/\s+/)[0];
      await page.locator('#lex-pos').selectOption(withGlossAndPos[3]);
      await page.locator('#lex-search').fill(word);
      await expect(page.locator('#lex-page-info')).toContainText('Page 1 of');
      await expect(page.locator('#lex-tbody')).toContainText(withGlossAndPos[3]);
      await page.locator('#lex-pos').selectOption('');
      await page.locator('#lex-search').fill('');
    }
    // Check Unicode normalization and Turkish dotted-I case folding in vernacular search.
    const dottedRow = rows.find((r) => r[1].includes('İ'));
    if (dottedRow) {
      const target = dottedRow[1].split(/\s+/).find((w) => w.includes('İ'));
      const asciiFolded = target.replace(/İ/g, 'i').toLowerCase();
      await page.locator('#lex-search').fill(asciiFolded);
      await expect(page.locator(`#lex-tbody tr[data-guid="${dottedRow[0]}"]`), `${code}: "${asciiFolded}" should match "${target}"`).toBeVisible();
      await page.locator('#lex-search').fill('');
    }
    const accentedRow = rows.find((r) => r[1] && r[1] !== r[1].normalize('NFD') && !r[1].includes('İ') && !r[1].startsWith('('));
    if (accentedRow) {
      const nfdQuery = accentedRow[1].normalize('NFD');
      await page.locator('#lex-search').fill(nfdQuery);
      await expect(page.locator('#lex-tbody tr').first()).toBeVisible();
      await expect(page.locator('#lex-summary')).not.toContainText(/^0 of /);
      await page.locator('#lex-search').fill('');
    }

    await g.showTab('phonology');
    const panel = g.panel('phonology');
    if (hasPhonemes(grammar)) {
      const valueSelect = panel.locator('[data-highlight="value"]');
      if (await valueSelect.count()) {
        await valueSelect.selectOption({ index: 1 });
        await expect(panel.locator('.ph-status')).toContainText(/of \d+ phonemes/);
        await expect(panel.locator('tr.ph-hit').first()).toBeVisible();
      }
      const classSelect = panel.locator('[data-highlight="class"]');
      if (await classSelect.count()) {
        await classSelect.selectOption({ index: 1 });
        await expect(panel.locator('.ph-status')).toContainText(/phoneme|output/i);
      }
      const cell = panel.locator('td[data-value]:visible').first();
      if (await cell.count()) {
        await cell.click();
        await expect(panel.locator('.ph-status')).toContainText(/of \d+ phonemes/);
      }
      const asideBox = panel.locator('.ph-view:visible [data-show-aside]').first();
      if (await asideBox.count()) {
        await asideBox.check();
        const activeView = asideBox.locator('xpath=ancestor::*[contains(@class,"ph-view")]');
        await expect(activeView).toHaveClass(/\bph-show-aside\b/);
        const asideOptions = valueSelect.locator('optgroup[data-aside] option');
        const asideOption = (await asideOptions.count()) ? await asideOptions.first().getAttribute('value') : null;
        if (asideOption) {
          await valueSelect.selectOption(asideOption);
          await expect(panel.locator('.ph-status')).toContainText(/of \d+ phonemes/);
        }
        await asideBox.uncheck();
        await expect(activeView).not.toHaveClass(/\bph-show-aside\b/);
        if (asideOption) await expect(valueSelect).toHaveValue('');
      }
      const pick = panel.locator('.ph-view:visible .ph-pick').first();
      await pick.click();
      const detailLink = panel.locator('.ph-detail ul li a[href^="#ph-"]').first();
      if (await detailLink.count()) {
        const href = await detailLink.getAttribute('href');
        await detailLink.click();
        await expect(page.locator(`[id="${href.slice(1)}"]`)).toBeAttached();
        await expect(page.locator(`[id="${href.slice(1)}"]`)).toHaveClass(/\bph-current\b/);
      }
    }

    if (exists(`quality/${code}.json`)) {
      await g.showTab('quality');
      const quality = g.panel('quality');
      const how = quality.locator('details').filter({ has: page.locator('summary', { hasText: 'How this is counted' }) }).first();
      if (await how.count()) {
        await how.locator('summary').click();
        await expect(how).toHaveAttribute('open', '');
      }
      const articles = quality.locator('details').filter({ has: page.locator('summary', { hasText: /articles?:/i }) }).first();
      if (await articles.count()) {
        await articles.locator('summary').click();
        await expect(articles).toHaveAttribute('open', '');
      }
    }
  });
}
