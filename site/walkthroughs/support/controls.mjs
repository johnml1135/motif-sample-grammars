// Finds every control on the page, so that a new button is checked without anybody listing it here.
import { expect } from '@playwright/test';

export const CONTROLS = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [tabindex="0"], [contenteditable="true"]';

// Controls that are not on screen because the page has put them away, not because of a fault.
const PUT_AWAY = [
  '[hidden]', // script-only controls before the script, the phonology view not chosen
  '.tab-panel:not(.active)',
  '.drawer:not(.open)',
  'details:not([open]) > :not(summary)', // folded
  '.hidden', // filtered out by a search
  '[style*="display: none"]', // the popover and the Scratchpad mode not chosen
  '[style*="display:none"]',
  '.ph-view:not(.ph-show-aside) .ph-aside', // columns behind "Show more features"
];

/** PUT_AWAY, and what this screen size puts away: hover-only, folding and tab-arrow buttons. */
const putAwayOn = (page) =>
  page.evaluate((list) => {
    const at = (query) => matchMedia(query).matches;
    return [
      ...list,
      // A mouse opens a word's card by hovering, so the "Details" button is for touch only.
      ...(at('(hover: hover) and (pointer: fine)') ? ['.wc-details'] : []),
      // The contents list folds behind a button on narrow screens only.
      ...(at('(max-width: 880px)') ? ['.toc-folds:not(.toc-open) > .toc-list', '.toc-folds:not(.toc-open) > .closed-issues'] : ['.toc-toggle']),
      // Arrows show only beside tabs that are out of sight.
      ...(at('(max-width: 600px)') ? ['.tabs-wrap:not(.more-left) > .tabs-more-left', '.tabs-wrap:not(.more-right) > .tabs-more-right'] : ['.tabs-more']),
    ];
  }, PUT_AWAY);

// Disabled on purpose: the ends of the lexicon's pages.
const MAY_BE_DISABLED = ['#lex-prev', '#lex-next'];

/**
 * Every control under `scope` that is not put away is visible once scrolled to, inside the screen,
 * topmost at its own centre, named, and enabled unless it is meant not to be.
 */
export async function expectControlsUsable(page, where, scope = 'body') {
  // A drawer still sliding in is not yet where it will be.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const { faults, count } = await page.locator(scope).evaluate(
    async (root, { controls, putAway, mayBeDisabled }) => {
      const faults = [];
      const found = [...root.querySelectorAll(controls)].filter((el) => !el.closest(putAway.join(',')));
      const describe = (el) => {
        const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : '';
        const text = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
        return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls} "${text}"`;
      };
      const name = (el) => {
        const by = (el.getAttribute('aria-labelledby') || '')
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ');
        return [
          el.getAttribute('aria-label'),
          by,
          ...[...(el.labels || [])].map((l) => l.textContent),
          el.matches('input, select, textarea, [contenteditable]') ? '' : el.textContent,
          el.getAttribute('title'),
          el.getAttribute('placeholder'),
          el.querySelector('img[alt]')?.alt,
        ].some((n) => n?.trim());
      };
      for (const el of found) {
        const problem = (text) => faults.push(`${describe(el)}: ${text}`);
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        // A tab arrow shows only while there is more that way: put the tabs where there is.
        if (el.matches('.tabs-more')) {
          const tabs = el.parentElement.querySelector('.tabs');
          tabs.scrollLeft = el.matches('.tabs-more-left') ? tabs.scrollWidth : 0;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        }
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          problem('not visible');
          continue;
        }
        // A link that wraps has a box per line; the first is enough to hit.
        const box = [...el.getClientRects()].find((r) => r.width >= 1 && r.height >= 1);
        if (!box) {
          problem('has no size');
          continue;
        }
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const width = document.documentElement.clientWidth;
        if (x < 0 || x > width || y < 0 || y > window.innerHeight) {
          problem(`outside the screen at ${Math.round(x)},${Math.round(y)}`);
          continue;
        }
        const owns = (hit) => hit && (el.contains(hit) || [...(el.labels || [])].some((l) => l.contains(hit)));
        let hit = document.elementFromPoint(x, y);
        // The page hears of a scroll a frame later, and only then puts away what it showed for the old place.
        if (!owns(hit)) {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          hit = document.elementFromPoint(x, y);
        }
        const own = owns(hit);
        if (!own) problem(`covered by ${hit ? describe(hit) : 'nothing'}`);
        if ((el.disabled || el.getAttribute('aria-disabled') === 'true') && !mayBeDisabled.some((s) => el.matches(s))) problem('disabled');
        if (!name(el)) problem('has no accessible name');
      }
      window.scrollTo(0, 0);
      return { faults: [...new Set(faults)], count: found.length };
    },
    { controls: CONTROLS, putAway: await putAwayOn(page), mayBeDisabled: MAY_BE_DISABLED },
  );
  expect(faults.slice(0, 15), `controls that cannot be used (${where}; ${faults.length} of ${count})`).toEqual([]);
  return count;
}

export async function expectNoSidewaysScroll(page, where) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where} scrolls sideways by ${over}px`).toBeLessThanOrEqual(0);
}

// ---- Clicking each control ----

// Clicks that rightly change nothing anyone can see.
const NO_EFFECT_ALLOWED = [
  // A wide table or code block takes focus only so that the keyboard can scroll it.
  '[role="group"][tabindex="0"], [role="region"][tabindex="0"], pre[tabindex="0"]',
  // Opens the visitor's mail program, outside the page.
  'a[href^="mailto:"]',
];

/** Mark the first, middle and last control of each kind under `scope`, and return how many are marked. */
async function markSample(page, scope) {
  return page.locator(scope).evaluate(
    (root, { controls, putAway }) => {
      document.querySelectorAll('[data-walk]').forEach((el) => el.removeAttribute('data-walk'));
      const kinds = new Map();
      for (const el of root.querySelectorAll(controls)) {
        if (el.closest(putAway.join(',')) || el.disabled) continue;
        const cls = [...el.classList].filter((c) => !/^(active|open|ph-hit|ph-current|sp-word-selected|is-selected)$/.test(c)).join('.');
        const parent = el.parentElement;
        const kind = `${el.tagName}.${cls} in ${parent.tagName}.${parent.classList[0] || ''} ${el.closest('[data-tab-panel]')?.dataset.tabPanel || ''}`;
        if (!kinds.has(kind)) kinds.set(kind, []);
        kinds.get(kind).push(el);
      }
      let n = 0;
      for (const list of kinds.values()) {
        const picked = new Set([list[0], list[Math.floor(list.length / 2)], list.at(-1)]);
        for (const el of picked) el.setAttribute('data-walk', String(n++));
      }
      return n;
    },
    { controls: CONTROLS, putAway: await putAwayOn(page) },
  );
}

/** A click on what is already chosen does nothing, so choose something else in the same group first. */
async function unchoose(target) {
  await target.evaluate((el) => {
    const chosen = (e) => e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true' || e.classList.contains('active') || e.classList.contains('is-selected');
    if (chosen(el)) [...el.parentElement.children].find((e) => e !== el && !chosen(e) && e.tagName === el.tagName)?.click();
  });
}

/**
 * What a visitor could notice: the page's content and state, the address, the focus and the scroll.
 * It is read through a handle, which still works when the click has removed the control; once the
 * page has been left it fails, which is an effect too.
 */
const snapshot = (handle) =>
  handle.evaluate((el) => {
    const focused = document.activeElement;
    return JSON.stringify([
      location.href,
      Math.round(window.scrollY),
      [...document.querySelectorAll('*')].map((e) => `${e.className?.baseVal ?? e.className}|${e.getAttribute('style') || ''}|${e.open ?? ''}|${e.hidden}|${e.scrollTop}|${e.scrollLeft}`).join(),
      document.body.innerText,
      [...document.querySelectorAll('input, select, textarea')].map((e) => `${e.value}|${e.checked}`).join(),
      // Focus on nothing, or on the control itself unless it is one to type or choose in, shows
      // nothing was done: a click focuses its button whether or not anything listens.
      focused === document.body || (focused === el && !el.matches('input, select, textarea, [contenteditable]')) ? '' : `${focused?.tagName}${focused?.id}`,
    ]);
  });

/**
 * Click a sample of every kind of control under `scope` and see that each does something.
 * `restore` puts the page back before each click.
 */
export async function expectClicksDoSomething(page, { where, scope = 'body', restore: go, touch = false }) {
  // A link clicked just before may still be on its way, and then interrupts the next page load.
  const restore = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await go();
      } catch (error) {
        if (attempt === 5 || !/interrupted by another navigation|ERR_ABORTED/.test(error.message)) throw error;
        await page.waitForLoadState('load');
      }
    }
  };
  await restore();
  const total = await markSample(page, scope);
  const dead = [];
  for (let n = 0; n < total; n++) {
    await restore();
    await markSample(page, scope);
    const target = page.locator(`[data-walk="${n}"]`);
    if (!(await target.count())) continue;
    if (await target.evaluate((el, allowed) => el.matches(allowed), NO_EFFECT_ALLOWED.join(', '))) continue;
    const label = await target.evaluate((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}"`);
    await unchoose(target);
    // Choosing something else may have drawn the controls anew.
    await markSample(page, scope);
    await target.scrollIntoViewIfNeeded();
    // A click in a box already being typed in would show nothing.
    await page.evaluate(() => document.activeElement?.blur?.());
    const handle = await target.elementHandle();
    const before = await snapshot(handle);
    let happened = false;
    const note = () => (happened = true);
    page.on('popup', note);
    page.on('download', note);
    const url = page.url();
    // A select opens a list the page cannot see; choosing from it is its effect.
    if (await target.evaluate((el) => el.matches('select'))) {
      await target.selectOption({ index: 1 });
    } else if (touch) await target.tap();
    else await target.click();
    await expect
      .poll(async () => happened || page.url() !== url || (await snapshot(handle).catch(() => 'left')) !== before, { timeout: 5_000, intervals: [20, 50, 100, 250] })
      .toBe(true)
      .catch(() => dead.push(label));
    // A followed link finishes arriving before the next page is asked for.
    await page.waitForLoadState('load');
    page.off('popup', note);
    page.off('download', note);
    for (const other of page.context().pages()) if (other !== page) await other.close();
  }
  expect(dead, `controls that did nothing when clicked (${where})`).toEqual([]);
  return total;
}
