// Every walkthrough uses this `test`. It serves the built site, keeps the browser away from other
// sites, and fails a walkthrough on any console error, page error or failed request it did not say
// it expects.
import { test as base, expect } from '@playwright/test';
import { serve } from './server.mjs';
import { SITE_DIR } from './site.mjs';

export { expect };

export const test = base.extend({
  server: [
    async ({}, use) => {
      const server = await serve(SITE_DIR);
      await use(server);
      await server.close();
    },
    { scope: 'worker' },
  ],

  baseURL: async ({ server }, use) => use(server.url),

  // `expectTrouble(/pattern/)` lets a walkthrough that breaks something on purpose say what follows.
  trouble: [
    async ({ context, server }, use) => {
      const seen = [];
      const expected = [];
      const external = new Set();
      context.on('console', (message) => {
        if (message.type() === 'error') seen.push(`console: ${message.text()} ${message.location().url || ''}`);
      });
      context.on('weberror', (error) => seen.push(`page error: ${error.error().message}`));
      context.on('response', (response) => {
        if (response.status() >= 400) seen.push(`HTTP ${response.status()} ${response.url()}`);
      });
      context.on('requestfailed', (request) => {
        const why = request.failure()?.errorText || '';
        // Leaving a page cancels what it was still fetching.
        if (!/ERR_ABORTED|NS_BINDING_ABORTED|cancell?ed/i.test(why)) seen.push(`request failed: ${request.url()} ${why}`);
      });
      // Other sites are never contacted: each request gets an empty answer here.
      await context.route(
        (url) => url.protocol.startsWith('http') && url.origin !== server.origin,
        (route) => {
          external.add(route.request().url());
          return route.fulfill({ status: 200, body: '' });
        },
      );
      await use({ expect: (pattern) => expected.push(pattern), seen, external });
      server.faults.missing = null;
      server.faults.rewrite = null;
      const unexpected = seen.filter((line) => !expected.some((pattern) => pattern.test(line)));
      expect(unexpected, 'errors the walkthrough did not expect').toEqual([]);
    },
    { auto: true },
  ],
});
