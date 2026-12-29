import { test, expect } from './support/walk.mjs';
import { GRAMMARS } from './support/site.mjs';

test('a linguist lands on the home page and follows the links to a grammar and to PanGloss', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.getByRole('link', { name: 'Jump to the grammars' }).click();
  await expect(page.locator('#grammars-heading')).toBeInViewport();

  const [first] = GRAMMARS;
  await page.locator('.grammar-card h3').getByRole('link', { name: first.name }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(first.name);

  await page.getByRole('link', { name: 'About PanGloss' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'PanGloss' })).toBeVisible();

  await page.getByRole('navigation', { name: 'On this page' }).getByRole('link').last().click();
  await expect(page.locator('section.prose').last()).toBeInViewport();

  await page.getByRole('link', { name: 'All grammars' }).first().click();
  await expect(page.locator('.grammar-card')).toHaveCount(GRAMMARS.length);
});

test('no page of the site has a dead link or a link to a missing anchor', async ({ page, server }, testInfo) => {
  await page.goto('./');
  // Every page reachable from the home page, read as the browser reads it.
  const report = await page.evaluate(async (start) => {
    const pages = new Map();
    const links = [];
    const external = new Set();
    const queue = [start];
    // Asking for the head only is enough for a download. A body nobody reads keeps its connection,
    // and after six of those the browser answers nothing more.
    const read = async (url) => {
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok) return null;
      if (!(head.headers.get('content-type') || '').startsWith('text/html')) return {};
      return new DOMParser().parseFromString(await (await fetch(url)).text(), 'text/html');
    };
    while (queue.length) {
      const url = queue.shift();
      if (pages.has(url)) continue;
      const doc = await read(url);
      pages.set(url, doc);
      for (const el of doc?.querySelectorAll?.('a[href], link[href], script[src], img[src]') || []) {
        const raw = el.getAttribute('href') ?? el.getAttribute('src');
        const target = new URL(raw, url);
        if (!/^https?:$/.test(target.protocol)) continue;
        if (target.origin !== location.origin) {
          external.add(target.href);
          continue;
        }
        const hash = decodeURIComponent(target.hash.slice(1));
        target.hash = '';
        links.push({ from: url, raw, to: target.href, hash });
        queue.push(target.href);
      }
    }
    const broken = links.flatMap(({ from, raw, to, hash }) => {
      const doc = pages.get(to);
      if (!doc) return [`${from} -> ${raw}: nothing there`];
      // A grammar page also takes a tab's name as its anchor.
      if (hash && !doc.getElementById?.(hash) && !doc.querySelector?.(`[data-tab="${CSS.escape(hash)}"]`)) {
        // Rules link to objects, which open in the drawer.
        if (!hash.startsWith('obj-')) return [`${from} -> ${raw}: no such anchor`];
      }
      return [];
    });
    return { broken, external: [...external].sort(), pages: [...pages.keys()] };
  }, server.url);

  await testInfo.attach('external-links.txt', { body: report.external.join('\n'), contentType: 'text/plain' });
  expect(report.broken).toEqual([]);
  for (const { code } of GRAMMARS) expect(report.pages).toContain(`${server.url}${code}/`);
});
