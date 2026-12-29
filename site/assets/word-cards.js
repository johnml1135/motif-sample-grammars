// Suggestion tiles with their glosses, and the card that shows everything about one word.
import {
  changeText,
  createLookup,
  diffLetters,
  glossSummary,
  moreReadingsText,
  noGlossText,
  placeCard,
} from './card-core.js';

const CONFIDENCE_ISSUE = 1833;
const DETAILS_ISSUE = 1838;
const OPEN_DELAY = 120;
const CLOSE_DELAY = 250;

/**
 * `post` sends a message to the PanGloss worker; `esc` escapes HTML; `linkable(ids)` resolves
 * to the ids that have a lexicon or grammar item on this site.
 */
export function createWordCards({ post, esc, linkable }) {
  const lookup = createLookup((word) => post({ type: 'gloss', word }));
  const tiles = new Set(); // suggestion tiles on the page
  let card = null; // { el, anchor, host, context, pinned }
  let openTimer = null;
  let closeTimer = null;
  let hovered = null; // key of the editor word under the pointer
  const issueLink = (number) =>
    `<a href="https://github.com/sillsdev/PanGloss/issues/${number}" target="_blank" rel="noopener noreferrer">PanGloss issue #${number}</a>`;

  function diffHtml(typed, word) {
    return diffLetters(typed, word)
      .map((run) => {
        const gap = run.removedBefore ? '<span class="wc-removed" title="A letter you typed is left out here"></span>' : '';
        return gap + (run.changed ? `<mark class="wc-changed">${esc(run.text)}</mark>` : esc(run.text));
      })
      .join('');
  }

  function glossHtml(answer) {
    if (!answer) return '<span class="wc-root wc-wait">Looking up…</span><span class="wc-line"></span><span class="wc-count"></span>';
    const none = noGlossText(answer);
    if (none) return `<span class="wc-none">${esc(none)}</span>`;
    const { root, line } = glossSummary(answer.readings[0]);
    return (
      `<span class="wc-root">${esc(root || 'no gloss')}</span>` +
      `<span class="wc-line">${esc(line)}</span>` +
      `<span class="wc-count">${esc(moreReadingsText(answer.readings.length))}</span>`
    );
  }

  function paintTile(tile) {
    tile.gloss.innerHTML = glossHtml(lookup.get(tile.word) || tile.failed);
  }

  /** A tile for one suggestion; its height is reserved so glosses arriving move nothing. */
  function suggestionTile(suggestion, typed, { onPick, search }) {
    const el = document.createElement('div');
    el.className = 'wc-tile';
    el.innerHTML =
      `<button type="button" class="wc-pick" data-sugg="${esc(suggestion.word)}">` +
      `<span class="wc-word">${diffHtml(typed, suggestion.word)}</span>` +
      `<span class="wc-gloss"></span></button>` +
      `<button type="button" class="wc-details" aria-expanded="false" aria-label="Details for ${esc(suggestion.word)}">Details</button>`;
    const pick = el.querySelector('.wc-pick');
    const more = el.querySelector('.wc-details');
    pick.addEventListener('click', () => {
      close();
      onPick(suggestion.word);
    });
    const context = { word: suggestion.word, typed, suggestion, search };
    attach(el, pick, context);
    more.addEventListener('click', () => {
      if (card?.host === el && card.pinned) close();
      else open(el, el, context, true);
    });
    const tile = { el, word: suggestion.word, gloss: el.querySelector('.wc-gloss') };
    tiles.add(tile);
    paintTile(tile);
    lookup.want(suggestion.word);
    return el;
  }

  /** Hover or keyboard focus on `host` opens the card for `context.word`. */
  function attach(host, focusTarget, context) {
    host.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(closeTimer);
      if (card?.host === host || card?.pinned) return;
      clearTimeout(openTimer);
      openTimer = setTimeout(() => open(host, host, context, false), OPEN_DELAY);
    });
    host.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(openTimer);
      if (card?.host === host) closeSoon();
    });
    focusTarget.addEventListener('focus', () => {
      // A tap also focuses; only keyboard focus opens the card.
      if (!focusTarget.matches(':focus-visible') || focusTarget.dataset.wcQuiet) return;
      if (card?.host !== host) open(host, host, context, false);
    });
    host.addEventListener('focusout', (e) => {
      if (card?.host !== host || host.contains(e.relatedTarget) || card.el.contains(e.relatedTarget)) return;
      if (e.relatedTarget) close();
      else closeSoon();
    });
  }

  function closeSoon() {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (card && !card.pinned && !card.el.matches(':hover') && !card.el.contains(document.activeElement)) close();
    }, CLOSE_DELAY);
  }

  /**
   * The card of a word that cannot hold it, such as one inside the editor: it goes in `host` and
   * sits by `anchor`, anything with `getClientRects` and `getBoundingClientRect`. `key` names the
   * occurrence; `returnFocus` takes the keyboard back when the card is dismissed.
   */
  function openWord({ key, word, anchor, host, returnFocus, pinned = true, focus = false }) {
    open(host, anchor, { key, word, returnFocus }, pinned);
    if (!card) return;
    const { el } = card;
    el.tabIndex = -1;
    el.addEventListener('focusout', (e) => {
      if (card?.el === el && e.relatedTarget && !el.contains(e.relatedTarget)) close();
    });
    // The card itself, which stays while its content is redrawn.
    if (focus) el.focus({ preventScroll: true });
  }

  /** The pointer is over a word as `openWord` takes it, or over none. */
  function hoverWord(target) {
    const key = target ? target.key : null;
    if (key === hovered) return;
    hovered = key;
    clearTimeout(openTimer);
    if (!target) {
      if (card?.context.key !== undefined) closeSoon();
      return;
    }
    clearTimeout(closeTimer);
    if (card?.pinned || card?.context.key === key) return;
    openTimer = setTimeout(() => openWord({ ...target, pinned: false }), OPEN_DELAY);
  }

  function close() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (!card) return;
    card.host.querySelector('.wc-details')?.setAttribute('aria-expanded', 'false');
    card.el.remove();
    card = null;
  }

  function open(host, anchor, context, pinned) {
    close();
    const el = document.createElement('div');
    el.className = 'wc-card';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', `About ${context.word}`);
    el.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') closeSoon();
    });
    // Inside the host, so Tab goes from the word straight into its card.
    host.append(el);
    card = { el, anchor, host, context, pinned, links: new Set() };
    host.querySelector('.wc-details')?.setAttribute('aria-expanded', 'true');
    lookup.want(context.word, { first: true });
    paintCard();
  }

  const linkHtml = (id, text) =>
    card.links.has(id)
      ? `<button type="button" class="wc-link fw-obj-link" data-guid="${esc(id)}">${esc(text)}</button>`
      : esc(text);

  function readingHtml(reading, index, total) {
    const row = (label, cls, cell) => {
      const cells = reading.morphs.map(cell);
      if (cells.every((c) => !c)) return '';
      return `<tr class="${cls}"><th scope="row">${label}</th>${cells
        .map((c, i) => `<td class="${reading.morphs[i].isRoot ? 'wc-is-root' : ''}">${c || '—'}</td>`)
        .join('')}</tr>`;
    };
    const notes = reading.morphs
      .flatMap((m) => [
        m.guessed ? `${m.form}: a guessed root, not in the lexicon` : '',
        m.irregular ? `${m.form}: an irregularly inflected form` : '',
      ])
      .filter(Boolean);
    return (
      `<div class="wc-reading">` +
      (total > 1 ? `<h4>Reading ${index + 1} of ${total}</h4>` : '') +
      `<div class="wc-scroll"><table><tbody>` +
      row('Morpheme', 'wc-r-form', (m) =>
        (m.entryId ? linkHtml(m.entryId, m.form) : esc(m.form)) +
        (m.reduplication ? '<span class="wc-small wc-dict">copies the stem; no spelling of its own</span>' : '') +
        (m.dictionaryForm ? '<span class="wc-small wc-dict">dictionary form</span>' : ''),
      ) +
      row('Gloss', 'wc-r-gloss', (m) => esc(m.gloss)) +
      row('Category', 'wc-r-cat', (m) => esc(m.category)) +
      row('Slot', 'wc-r-slot', (m) => m.slots.map((slot) => linkHtml(slot.id, slot.name)).join('<br>')) +
      row('Features', 'wc-r-feat', (m) => m.features.map(esc).join('<br>')) +
      `</tbody></table></div>` +
      (notes.length ? `<p class="wc-small">${notes.map(esc).join('; ')}</p>` : '') +
      `</div>`
    );
  }

  function changeHtml({ typed, suggestion, search }) {
    if (!suggestion) return '';
    const searched = [
      search?.maxEdits ? `within ${search.maxEdits} edit${search.maxEdits === 1 ? '' : 's'}` : '',
      Number.isFinite(search?.elapsedMs) && search.elapsedMs ? `in ${search.elapsedMs} ms` : '',
    ].filter(Boolean);
    return (
      `<div class="wc-change">` +
      `<p><strong>Change from “${esc(typed)}”:</strong> ${esc(changeText(suggestion))}` +
      (suggestion.changes?.length ? ` (${esc(suggestion.changes.map(describeChange).join(', '))})` : '') +
      `</p>` +
      `<dl>` +
      (Number.isFinite(suggestion.edits) ? `<dt>Edits</dt><dd>${suggestion.edits}</dd>` : '') +
      (Number.isFinite(suggestion.cost)
        ? `<dt>Ranking cost</dt><dd>${suggestion.cost}<span class="wc-small">A score used only to order the list; lower comes first. It is not a probability, and equal scores are in no meaningful order.</span></dd>`
        : '') +
      (searched.length ? `<dt>Search</dt><dd>${esc(searched.join(', '))}${search.timedOut ? '; it reached its time limit' : ''}</dd>` : '') +
      `</dl>` +
      `<p class="wc-small">PanGloss does not give a confidence yet (${issueLink(CONFIDENCE_ISSUE)}).</p>` +
      `</div>`
    );
  }

  function describeChange(change) {
    if (typeof change === 'string') return change;
    return change?.from !== undefined ? `${change.from} to ${change.to}` : JSON.stringify(change);
  }

  function paintCard() {
    if (!card) return;
    const { word, typed, suggestion } = card.context;
    const answer = lookup.get(word) || card.context.failed;
    let body;
    if (!answer) body = '<p class="wc-small">Looking up the readings…</p>';
    else if (noGlossText(answer)) body = `<p class="wc-none">${esc(noGlossText(answer))}</p>`;
    else {
      body =
        answer.readings.map((r, i) => readingHtml(r, i, answer.readings.length)).join('') +
        `<p class="wc-small">Stem features and inflection classes are not available here yet (${issueLink(DETAILS_ISSUE)}).</p>`;
    }
    const focused = card.el.contains(document.activeElement) ? document.activeElement.dataset.guid : null;
    // Links arrive after the first paint; a reader who has scrolled stays where they are.
    const scrolled = card.el.scrollTop;
    card.el.innerHTML =
      `<div class="wc-card-head"><strong>${suggestion ? diffHtml(typed, word) : esc(word)}</strong>` +
      `<button type="button" class="wc-close" aria-label="Close details">Close</button></div>` +
      body +
      changeHtml(card.context);
    card.el.querySelector('.wc-close').addEventListener('click', () => dismiss({ refocus: true }));
    measure();
    if (!card) return;
    card.el.scrollTop = scrolled;
    if (focused) card.el.querySelector(`[data-guid="${focused}"]`)?.focus({ preventScroll: true });
    offerLinks(answer);
  }

  async function offerLinks(answer) {
    const ids = (answer?.readings || [])
      .flatMap((r) => r.morphs.flatMap((m) => [m.entryId, ...m.slots.map((slot) => slot.id)]))
      .filter(Boolean);
    const mine = card;
    const found = await linkable(ids);
    if (card !== mine) return;
    const fresh = [...found].filter((id) => !mine.links.has(id));
    if (!fresh.length) return;
    for (const id of fresh) mine.links.add(id);
    paintCard();
  }

  /** Find the card's natural width; needed when its content changes. */
  function measure() {
    const { el } = card;
    Object.assign(el.style, { width: '', maxHeight: '', top: '0px', left: '0px' });
    card.width = el.offsetWidth;
    place();
  }

  /** Put the card by its word, leaving the card's own scroll alone; close it once the word is out of sight. */
  function place() {
    if (!card) return;
    const { el, anchor } = card;
    const rects = anchor.getClientRects();
    const rect = rects[0] || anchor.getBoundingClientRect();
    // An on-screen keyboard shrinks the visual viewport, not the window.
    const visual = window.visualViewport;
    // A drawer docked beside the page (from 1600 px, layout.css) is not room for a card.
    const drawer = window.matchMedia?.('(min-width: 1600px)').matches && document.querySelector('.drawer.open');
    const viewport = {
      width: drawer ? drawer.offsetLeft : document.documentElement.clientWidth,
      height: visual ? visual.offsetTop + visual.height : window.innerHeight,
    };
    const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom || 0;
    if (rect.bottom <= Math.max(0, header) || rect.top >= viewport.height) {
      dismiss();
      return;
    }
    const width = Math.min(card.width, viewport.width - 16);
    el.style.width = `${width}px`;
    const at = placeCard(rect, { width, height: el.scrollHeight + 2 }, viewport);
    Object.assign(el.style, { top: `${at.top}px`, left: `${at.left}px`, maxHeight: `${at.maxHeight}px` });
  }

  /**
   * Close, keeping keyboard focus on the word the card belonged to when focus was in the card;
   * `refocus` (the Close button) returns it there however the card was closed.
   */
  function dismiss({ refocus = false } = {}) {
    if (!card) return;
    const { el, host, context } = card;
    const hadFocus = el.contains(document.activeElement);
    close();
    if (!refocus && !hadFocus) return;
    if (context.returnFocus) {
      context.returnFocus();
      return;
    }
    const target = host.querySelector('.wc-pick') || host;
    target.dataset.wcQuiet = '1';
    target.focus({ preventScroll: true });
    delete target.dataset.wcQuiet;
  }

  // On the way down, so that one Escape closes the card and nothing under it.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && card) {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    }
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (card && !card.host.contains(e.target) && !card.el.contains(e.target)) close();
  });
  document.addEventListener('click', (e) => {
    // The object drawer takes over from the card.
    // Before the page opens the drawer: the keyboard goes back to the word, so the drawer can return it there.
    if (card && e.target.closest('.wc-link')) dismiss({ refocus: true });
  }, true);
  window.addEventListener('resize', place);
  // Opening or closing the drawer moves the words without a scroll or a resize.
  document.addEventListener('drawer-change', place);
  window.visualViewport?.addEventListener('resize', place);
  window.addEventListener('scroll', (e) => {
    if (card && e.target !== card.el && !card.el.contains(e.target)) place();
  }, true);

  return {
    suggestionTile,
    openWord,
    hoverWord,
    close,
    /** An accepted word in the text: hover, focus, click or tap shows its readings. */
    attachWord(el, word) {
      const context = { word };
      attach(el, el, context);
      // Spans stay inline so the text does not reflow; the card is fixed-positioned.
      // The card sits inside the word, so its events arrive here too. Close has already removed
      // the card by then, which `closest` still sees and `card.el.contains` would not.
      el.addEventListener('click', (e) => {
        if (e.target.closest('.wc-card')) return;
        if (card?.host === el && card.pinned) close();
        else open(el, el, context, true);
      });
      el.addEventListener('keydown', (e) => {
        if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        open(el, el, context, true);
      });
    },
    /** The popover closed or changed word: stop looking words up for it. */
    reset() {
      hovered = null;
      close();
      tiles.clear();
      lookup.clear();
    },
    /** Returns true when the worker message was one of ours. */
    handleMessage(msg) {
      if (msg.type === 'gloss-result') {
        const answer = msg.error ? { error: msg.error, readings: [] } : msg;
        lookup.receive(msg.word, answer);
        for (const tile of tiles) {
          if (tile.word !== msg.word) continue;
          if (msg.error) tile.failed = answer;
          paintTile(tile);
        }
        if (card?.context.word === msg.word) {
          card.context.failed = msg.error ? answer : undefined;
          paintCard();
        }
        return true;
      }
      return false;
    },
  };
}
