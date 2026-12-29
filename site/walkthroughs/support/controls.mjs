// Finds every control on the page, so that a new button is checked without anybody listing it in a
// walkthrough; kinds.mjs says what each kind of control is and how it is used.
import { expect } from '@playwright/test';
import { FOR_PAGE, KINDS } from './kinds.mjs';

export const CONTROLS = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [tabindex="0"], [contenteditable="true"]';

// Controls that are not on screen because the page has put them away, not because of a fault. Each
// kind put away here is required by a state of 9-every-control that shows it (kinds.mjs).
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
 * Every control under `scope` that is not put away is of a known kind, visible once scrolled to,
 * inside the screen, topmost at its own centre, named, and enabled unless it is meant not to be;
 * and each kind named in `expected` is among them. Returns how many there are.
 */
export async function expectControlsUsable(page, where, scope = 'body', expected = []) {
  // A drawer still sliding in is not yet where it will be.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const { faults, count, seen } = await page.locator(scope).evaluate(
    async (root, { controls, putAway, mayBeDisabled, kinds }) => {
      const faults = [];
      const seen = new Set();
      const found = [...(root.matches(controls) ? [root] : []), ...root.querySelectorAll(controls)].filter((el) => !el.closest(putAway.join(',')));
      const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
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
        const kind = kinds.find((k) => el.matches(k.match));
        if (kind) seen.add(kind.name);
        else problem('a kind of control that support/kinds.mjs does not list');
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        // A tab arrow shows only while there is more that way: put the tabs where there is.
        let savedTabs = null;
        if (el.matches('.tabs-more')) {
          const tabs = el.parentElement.querySelector('.tabs');
          savedTabs = [tabs, tabs.scrollLeft];
          tabs.scrollLeft = el.matches('.tabs-more-left') ? tabs.scrollWidth : 0;
          await frames();
        }
        try {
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
            await frames();
            hit = document.elementFromPoint(x, y);
          }
          const own = owns(hit);
          if (!own) problem(`covered by ${hit ? describe(hit) : 'nothing'}`);
          if ((el.disabled || el.getAttribute('aria-disabled') === 'true') && !mayBeDisabled.some((s) => el.matches(s))) problem('disabled');
          if (!name(el)) problem('has no accessible name');
        } finally {
          if (savedTabs) savedTabs[0].scrollLeft = savedTabs[1];
        }
      }
      window.scrollTo(0, 0);
      return { faults: [...new Set(faults)], count: found.length, seen: [...seen] };
    },
    { controls: CONTROLS, putAway: await putAwayOn(page), mayBeDisabled: MAY_BE_DISABLED, kinds: FOR_PAGE },
  );
  expect(faults.slice(0, 15), `controls that cannot be used (${where}; ${faults.length} of ${count})`).toEqual([]);
  expect(expected.filter((name) => !seen.includes(name)), `controls that should be there (${where})`).toEqual([]);
  return count;
}

export async function expectNoSidewaysScroll(page, where) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where} scrolls sideways by ${over}px`).toBeLessThanOrEqual(0);
}

// ---- Using each control ----

/**
 * Mark the controls under `scope` that are to be used and describe them: every one of an 'each'
 * kind, and the first, middle and last of a 'sample' kind.
 */
async function markSample(page, scope, frame) {
  return page.locator(scope).evaluate(
    (root, { controls, putAway, kinds, frame }) => {
      document.querySelectorAll('[data-walk]').forEach((el) => el.removeAttribute('data-walk'));
      const groups = new Map();
      for (const el of [...(root.matches(controls) ? [root] : []), ...root.querySelectorAll(controls)]) {
        if (el.closest(putAway.join(',')) || el.disabled) continue;
        const kind = kinds.find((k) => el.matches(k.match));
        if (!kind || (kind.chrome && !frame)) continue;
        const where = `${el.closest('[data-view]')?.dataset.view || ''} ${el.parentElement.classList[0] || el.parentElement.tagName}`;
        const key = `${kind.name}|${where}|${kind.byText ? el.textContent.trim() : ''}`;
        if (!groups.has(key)) groups.set(key, { kind, list: [] });
        groups.get(key).list.push(el);
      }
      const marked = [];
      for (const { kind, list } of groups.values()) {
        const picked = kind.click === 'each' ? list : kind.click === 'skip' ? [list[0]] : new Set([list[0], list[Math.floor(list.length / 2)], list.at(-1)]);
        for (const el of picked) {
          el.setAttribute('data-walk', String(marked.length));
          const text = (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30);
          marked.push({ kind: kind.name, label: `${kind.name} "${text}"` });
        }
      }
      return marked;
    },
    { controls: CONTROLS, putAway: await putAwayOn(page), kinds: FOR_PAGE, frame },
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
 * What the control shows of its own use (the text typed in it, its tick, its chosen line) does not
 * count. A link within the page changes the address even when nothing answers it, so its address
 * does not count either. It is read through a handle, which still works when the click has removed
 * the control; once the page has been left it fails, which is an effect too.
 */
const snapshot = (handle) =>
  handle.evaluate((el) => {
    const focused = document.activeElement;
    const typed = el.matches('input, select, textarea, [contenteditable="true"]');
    const within = el.matches('a[href^="#"]');
    // What is only read out arrives on a timer, a second after the typing that it is about, so it
    // would pass for the work of whatever was clicked meanwhile.
    const spoken = new Set(['', ...[...document.querySelectorAll('.sr-only[role="status"]')].map((e) => e.textContent.trim())]);
    let text = document.body.innerText;
    if (typed && el.matches('[contenteditable="true"]')) text = text.replace(el.innerText, '');
    return JSON.stringify([
      within ? location.href.split('#')[0] : location.href,
      // A link to nothing called "#" jumps to the top: for a link, where it arrives is judged instead,
      // and so the page's own scroll counts neither here nor below.
      within ? 0 : Math.round(window.scrollY),
      [...document.querySelectorAll('*')]
        .filter((e) => !(typed && el.contains(e)))
        .map((e) => `${e.className?.baseVal ?? e.className}|${e.getAttribute('style') || ''}|${e.open ?? ''}|${e.hidden}|${within && (e === document.documentElement || e === document.body) ? 0 : e.scrollTop}|${e.scrollLeft}`)
        .join(),
      text.split('\n').filter((line) => !spoken.has(line.trim())),
      [...document.querySelectorAll('input, select, textarea')].filter((e) => e !== el).map((e) => `${e.value}|${e.checked}`).join(),
      // Focus on nothing, or on the control itself, shows nothing was done.
      focused === document.body || focused === el ? '' : `${focused?.tagName}${focused?.id}`,
    ]);
  });

/** The snapshot once the page has stopped answering what was done before. */
async function settled(handle) {
  let last = await snapshot(handle);
  await expect
    .poll(async () => {
      const before = last;
      last = await snapshot(handle);
      return last === before;
    }, { intervals: [100, 100, 200, 400], timeout: 10_000, message: 'the page does not come to rest' })
    .toBe(true);
  return last;
}

/** Whether a link within the page names something that is now on the screen. */
const arrived = (page, href) =>
  page.evaluate((id) => {
    const box = document.getElementById(id)?.getBoundingClientRect();
    return Boolean(box && box.width && box.bottom > 0 && box.top < window.innerHeight);
  }, decodeURIComponent(href.slice(1)));

/**
 * Use a control as its kind says. A click goes to the control itself, so that nothing a pointer
 * does on the way there counts as the click's work; whether a pointer can reach the control is
 * expectControlsUsable's job.
 */
async function use(page, target, kind) {
  if (kind.act === 'choose') return target.selectOption({ index: 1 });
  if (kind.act === 'type') {
    await target.fill('zzqxv');
    return target.press('Enter');
  }
  return target.evaluate((el) => el.click());
}

/**
 * Use every control under `scope` that its kind says to, and see that each does something.
 * `restore` puts the page back before each one. `frame` includes the header, tabs and footer.
 * `expected` names the kinds that must be there.
 */
export async function expectClicksDoSomething(page, { where, scope = 'body', restore: go, frame = false, expected = [] }) {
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
  const marked = await markSample(page, scope, frame);
  const seen = new Set(marked.map((m) => m.kind));
  expect(expected.filter((name) => !seen.has(name)), `controls that should be there (${where})`).toEqual([]);
  const dead = [];
  for (const [n, { kind: name, label }] of marked.entries()) {
    const kind = KINDS.find((k) => k.name === name);
    if (kind.click === 'skip') continue;
    await restore();
    await markSample(page, scope, frame);
    const target = page.locator(`[data-walk="${n}"]`);
    if (!(await target.count())) {
      dead.push(`${label}: not there the second time`);
      continue;
    }
    await unchoose(target);
    // Choosing something else may have drawn the controls anew.
    await markSample(page, scope, frame);
    await target.scrollIntoViewIfNeeded();
    // What a button draws again as it was would show nothing.
    if (kind.fresh) await page.locator(kind.fresh).evaluate((el) => (el.innerHTML = ''));
    await page.evaluate(() => document.activeElement?.blur?.());
    const handle = await target.elementHandle();
    const href = await handle.getAttribute('href');
    const before = await settled(handle);
    let happened = false;
    const note = () => (happened = true);
    page.on('popup', note);
    page.on('download', note);
    const within = href?.startsWith('#');
    const url = page.url();
    await use(page, target, kind);
    // A setting of the next parse shows nothing until there is one.
    if (kind.then === 'parse') await page.locator('#word-input').press('Enter');
    await expect
      .poll(
        async () =>
          happened ||
          (!within && page.url() !== url) ||
          (await snapshot(handle).catch(() => 'left')) !== before ||
          (within && page.url().endsWith(href) && (await arrived(page, href).catch(() => false))),
        { timeout: 5_000, intervals: [20, 50, 100, 250] },
      )
      .toBe(true)
      .catch(() => dead.push(label));
    // A followed link finishes arriving before the next page is asked for.
    await page.waitForLoadState('load');
    page.off('popup', note);
    page.off('download', note);
    for (const other of page.context().pages()) if (other !== page) await other.close();
  }
  expect(dead, `controls that did nothing when used (${where})`).toEqual([]);
  expect(marked.length, `no control at all (${where})`).toBeGreaterThan(0);
}
