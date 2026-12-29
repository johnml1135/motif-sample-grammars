// The word cards of the Guide and issues. The states are in the page already (lib/guide-words.mjs);
// this adds the glosses on hover or focus, the card on click, and the keyboard: one tab stop for
// each section, arrow keys among its words.
import { glossSummary, moreReadingsText, placeCard } from './card-core.js';

const OPEN_DELAY = 120;
const PANELS = '[data-tab-panel="guide"], [data-tab-panel="issues"]';
const NO_READING = 'PanGloss gives no reading for this form.';
const STOPPED = 'PanGloss reached a limit before it finished this word.';
const TRANSLATION_SOURCE = {
  entry: 'dictionary',
  composed: 'composed',
  literal: 'literal',
  name: 'name',
  'word-gloss': 'word gloss',
};
const TRANSLATION_DOUBT = {
  literal: 'built from morpheme glosses, not a natural translation',
  'not-said': 'some morphemes are not expressed in this translation',
  tie: 'tied with another reading',
  'affix-order': 'affix order is uncertain',
  'irregular-form': 'irregular form',
  ambiguous: 'ambiguous meaning',
};

const translationTipTag = (reading) => {
  if (!reading) return '';
  if (reading.source === 'literal') return 'lit.';
  if (reading.uncertain?.length) return 'uncertain';
  return '';
};

const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** An entry's form as cited: hyphens on the side it attaches. */
function cited({ form, type }) {
  if (/prefix|proclitic/.test(type)) return `${form}-`;
  if (/suffix|enclitic/.test(type)) return `-${form}`;
  if (/infix/.test(type)) return `-${form}-`;
  return form;
}

export function createGuideWords({ tryWord, fetchData = () => fetch('data/words.json').then((r) => {
  if (!r.ok) throw new Error(`words.json ${r.status}`);
  return r.json();
}), doc = document }) {
  const win = doc.defaultView;
  let data = null;
  let loading = null;
  let tip = null; // { el, word }
  let card = null; // { el, word }
  let timer = null;
  let quiet = false; // focus we move ourselves shows no glosses

  const wordOf = (target) => target?.closest?.('.lw[role="button"]') ?? null;
  const itemOf = (el) => (data && Object.hasOwn(data.words, el.textContent) ? data.words[el.textContent] : null);
  const readingsOf = (item) => (item.r || []).map((ids) => ({ morphs: ids.map((i) => data.morphs[i]) }));
  const entriesOf = (item) => (item.e || []).map((i) => data.entries[i]);
  const wordsIn = (section) => [...section.querySelectorAll('.lw[role="button"]')];
  const sectionOf = (el) => el.closest('.guide-section') || el.parentElement;

  function prepare() {
    for (const section of doc.querySelectorAll(PANELS)) {
      for (const article of section.querySelectorAll('.guide-section')) {
        let first = true;
        for (const el of article.querySelectorAll('.lw')) {
          if (!itemOf(el)) continue;
          el.setAttribute('role', 'button');
          el.setAttribute('aria-haspopup', 'dialog');
          el.tabIndex = first ? 0 : -1;
          first = false;
        }
      }
    }
  }

  /** Fetch the analyses once, when a tab that has live words is first shown. */
  function load() {
    if (loading || !doc.querySelector('.guide-section .lw')) return loading;
    loading = fetchData().then(
      (json) => {
        data = json;
        prepare();
      },
      () => {
        loading = null; // the words stay plain; opening the tab again tries again
      },
    );
    return loading;
  }

  // From 1600 px the object drawer stands beside the page (layout.css); below that it covers it.
  const openDrawer = () => doc.querySelector('.drawer.open');
  const docked = () => Boolean(win.matchMedia?.('(min-width: 1600px)').matches);

  function place(box, anchor) {
    const rect = anchor.getClientRects()[0] || anchor.getBoundingClientRect();
    const beside = docked() && openDrawer();
    const viewport = { width: beside ? beside.offsetLeft : doc.documentElement.clientWidth || win.innerWidth, height: win.innerHeight };
    Object.assign(box.style, { width: '', maxHeight: '', top: '0px', left: '0px' });
    const width = Math.min(box.offsetWidth, viewport.width - 16);
    if (width) box.style.width = `${width}px`;
    const at = placeCard(rect, { width, height: box.scrollHeight + 2 }, viewport);
    Object.assign(box.style, { top: `${at.top}px`, left: `${at.left}px`, maxHeight: `${at.maxHeight}px` });
  }

  /** Returns whether any glosses were showing. */
  function hideTip() {
    win.clearTimeout(timer);
    if (!tip) return false;
    tip.word.removeAttribute('aria-describedby');
    tip.el.remove();
    tip = null;
    return true;
  }

  function glosses(item, state) {
    if (item.r?.length) {
      const readings = readingsOf(item);
      const { root, line } = glossSummary(readings[0]);
      const trans = item.t?.r?.length
        ? (() => {
            const top = item.t.r[0];
            const tag = translationTipTag(top);
            const more = item.t.r.length > 1 ? ` (+${item.t.r.length - 1})` : '';
            return `<span class="wc-trans">${esc(top.text)}${tag ? ` <span class="gw-tag">${esc(tag)}</span>` : ''}${esc(more)}</span>`;
          })()
        : '';
      return (
        trans +
        `<span class="wc-root">${esc(root || 'no gloss')}</span><span class="wc-line">${esc(line)}</span>` +
        `<span class="wc-count">${esc(moreReadingsText(readings.length))}</span>`
      );
    }
    if (item.e) {
      return entriesOf(item)
        .slice(0, 3)
        .map((e) => `<span class="wc-line">${esc(cited(e))} · ${esc(e.gloss || 'no gloss')} · ${esc(e.type)}</span>`)
        .join('');
    }
    return `<span class="wc-none">${esc(state === 'stopped' ? STOPPED : NO_READING)}</span>`;
  }

  const stateOf = (el) => (el.classList.contains('lw-stopped') ? 'stopped' : 'none');

  function showTip(el) {
    const item = itemOf(el);
    if (!item || card || tip?.word === el) return;
    hideTip();
    const box = doc.createElement('div');
    box.className = 'wc-card gw-tip';
    box.id = 'gw-tip';
    box.setAttribute('role', 'tooltip');
    box.innerHTML = glosses(item, stateOf(el));
    doc.body.append(box);
    el.setAttribute('aria-describedby', box.id);
    tip = { el: box, word: el };
    place(box, el);
  }

  const link = (id, text) =>
    id ? `<button type="button" class="wc-link fw-obj-link" data-guid="${esc(id)}">${esc(text)}</button>` : esc(text);

  function readingHtml(reading, index, total) {
    const row = (label, cls, cell) => {
      const cells = reading.morphs.map(cell);
      if (cells.every((c) => !c)) return '';
      return `<tr class="${cls}"><th scope="row">${label}</th>${cells
        .map((c, i) => `<td class="${reading.morphs[i].isRoot ? 'wc-is-root' : ''}">${c || '—'}</td>`)
        .join('')}</tr>`;
    };
    const notes = reading.morphs.filter((m) => m.irregular).map((m) => `${m.form}: an irregularly inflected form`);
    return (
      `<div class="wc-reading">` +
      (total > 1 ? `<h4>Reading ${index + 1} of ${total}</h4>` : '') +
      `<div class="wc-scroll"><table><tbody>` +
      row('Morpheme', 'wc-r-form', (m) =>
        link(m.entryId, m.form) + (m.dictionaryForm ? '<span class="wc-small wc-dict">dictionary form</span>' : ''),
      ) +
      row('Gloss', 'wc-r-gloss', (m) => esc(m.gloss)) +
      row('Category', 'wc-r-cat', (m) => esc(m.category)) +
      row('Slot', 'wc-r-slot', (m) => (m.slots || []).map((s) => link(s.id, s.name)).join('<br>')) +
      row('Features', 'wc-r-feat', (m) => (m.features || []).map(esc).join('<br>')) +
      `</tbody></table></div>` +
      (notes.length ? `<p class="wc-small">${notes.map(esc).join('; ')}</p>` : '') +
      `</div>`
    );
  }

  function entryHtml(entry) {
    return (
      `<div class="wc-reading"><p class="gw-entry">${link(entry.id, cited(entry))}</p><dl class="gw-dl">` +
      [['Gloss', entry.gloss], ['Category', entry.pos], ['Type', entry.type]]
        .filter(([, v]) => v)
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
        .join('') +
      `</dl></div>`
    );
  }

  function translationHtml(t) {
    if (!t) return '';
    const items = (t.r || [])
      .map((r) => {
        const source = TRANSLATION_SOURCE[r.source] || r.source || '';
        const doubts = (r.uncertain || []).map((u) => TRANSLATION_DOUBT[u] || u);
        const cautious = r.source === 'literal' || doubts.length > 0;
        const meta = [source, ...doubts].filter(Boolean).join('; ');
        return (
          `<li class="${cautious ? 'gw-trans-cautious' : ''}">` +
          `<span class="gw-trans-text">${esc(r.text)}</span>` +
          (meta ? ` <span class="gw-trans-meta">(${esc(meta)})</span>` : '') +
          `</li>`
        );
      })
      .join('');
    const notes = [];
    if (t.l > 0) notes.push(`${t.l} literal reading${t.l === 1 ? '' : 's'} omitted.`);
    if (t.tr) notes.push('Additional readings omitted.');
    if (t.s === 'partial') notes.push('Translation may be incomplete because a limit was reached.');
    if (!items && !notes.length) return '';
    return (
      `<div class="gw-trans">` +
      `<h4>Translation</h4>` +
      (items ? `<ul class="gw-trans-list">${items}</ul>` : '') +
      (notes.length ? `<p class="wc-small">${esc(notes.join(' '))}</p>` : '') +
      `</div>`
    );
  }

  function cardBody(el, item) {
    if (item.e) return `<p class="wc-small">In the lexicon under this form:</p>${entriesOf(item).map(entryHtml).join('')}`;
    const readings = readingsOf(item);
    const trans = translationHtml(item.t);
    const body = readings.length
      ? (item.i ? `<p class="wc-none">${esc(STOPPED)} These readings were found before that.</p>` : '') +
        trans +
        readings.map((r, i) => readingHtml(r, i, readings.length)).join('')
      : `<p class="wc-none">${esc(stateOf(el) === 'stopped' ? STOPPED : NO_READING)}</p>` + trans;
    return `${body}<p><a class="gw-try" href="#try">Open in Try a Word</a></p>`;
  }

  function close({ refocus = false } = {}) {
    if (!card) return;
    const { el, word } = card;
    card = null;
    word.setAttribute('aria-expanded', 'false');
    el.remove();
    if (refocus) focusQuietly(word);
  }

  function focusQuietly(el) {
    quiet = true;
    el.focus({ preventScroll: true });
    quiet = false;
  }

  function open(el) {
    const item = itemOf(el);
    if (!item) return;
    hideTip();
    close();
    rove(el);
    const box = doc.createElement('div');
    box.className = 'wc-card gw-card';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', `About ${el.textContent}`);
    box.tabIndex = -1;
    box.innerHTML =
      `<div class="wc-card-head"><strong lang="${esc(el.closest('[lang]')?.lang)}">${esc(el.textContent)}</strong>` +
      `<button type="button" class="wc-close" aria-label="Close details">Close</button></div>` +
      cardBody(el, item);
    doc.body.append(box);
    card = { el: box, word: el };
    el.setAttribute('aria-expanded', 'true');
    place(box, el);
    box.focus({ preventScroll: true });
  }

  /** Make `el` its section's one tab stop. */
  function rove(el) {
    for (const other of wordsIn(sectionOf(el))) other.tabIndex = other === el ? 0 : -1;
  }

  function move(el, key) {
    const words = wordsIn(sectionOf(el));
    const at = words.indexOf(el);
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: words.length - 1 }[key];
    if (to === undefined) return false;
    const next = words[Math.max(0, Math.min(words.length - 1, to))];
    rove(next);
    next.focus();
    return true;
  }

  doc.addEventListener('pointerover', (e) => {
    const el = wordOf(e.target);
    if (!el || e.pointerType === 'touch' || el.contains(e.relatedTarget)) return;
    win.clearTimeout(timer);
    timer = win.setTimeout(() => showTip(el), OPEN_DELAY);
  });
  doc.addEventListener('pointerout', (e) => {
    const el = wordOf(e.target);
    if (el && !el.contains(e.relatedTarget)) hideTip();
  });
  doc.addEventListener('focusin', (e) => {
    const el = wordOf(e.target);
    if (!el) return;
    rove(el);
    if (!quiet && el.matches(':focus-visible')) showTip(el);
  });
  doc.addEventListener('focusout', (e) => {
    if (wordOf(e.target)) hideTip();
  });
  doc.addEventListener('pointerdown', (e) => {
    if (card && !card.el.contains(e.target) && !card.word.contains(e.target)) close();
  });
  doc.addEventListener('click', (e) => {
    const el = wordOf(e.target);
    if (el) {
      if (card?.word === el) close({ refocus: true });
      else open(el);
      return;
    }
    if (!card || !card.el.contains(e.target)) return;
    if (e.target.closest('.wc-close')) close({ refocus: true });
    else if (e.target.closest('.gw-try')) {
      e.preventDefault();
      const text = card.word.textContent;
      close();
      tryWord(text);
    }
  });
  // Before the page opens the drawer: the keyboard goes back to the word, so the drawer returns it there.
  doc.addEventListener(
    'click',
    (e) => {
      if (card && card.el.contains(e.target) && e.target.closest('.wc-link')) close({ refocus: true });
    },
    true,
  );
  // Ahead of the drawer's own listener: one Escape closes the card, or the glosses, and leaves a
  // docked drawer open.
  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      if (!card && !hideTip()) return;
      e.preventDefault();
      e.stopPropagation();
      close({ refocus: true });
    },
    true,
  );
  doc.addEventListener('keydown', (e) => {
    if (card && e.key === 'Tab' && card.el.contains(e.target)) {
      // The card sits at the end of the page: leaving it either way returns to its word.
      const stops = [...card.el.querySelectorAll('button, a[href]')];
      const edge = e.shiftKey ? [stops[0], card.el] : [stops.at(-1)];
      if (edge.includes(e.target)) {
        e.preventDefault();
        close({ refocus: true });
      }
      return;
    }
    const el = wordOf(e.target);
    if (!el || el !== e.target || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open(el);
    } else if (move(el, e.key)) e.preventDefault();
  });

  const follow = (e) => {
    hideTip();
    // A resize comes from the window, which is no node of the card.
    if (!card || (e?.target instanceof win.Node && e.type === 'scroll' && card.el.contains(e.target))) return;
    // A drawer that covers the page leaves no room for a card.
    if (e?.type !== 'scroll' && openDrawer() && !docked()) return close({ refocus: card.el.contains(doc.activeElement) });
    const rect = card.word.getBoundingClientRect();
    if (e?.type === 'scroll' && (rect.bottom <= 0 || rect.top >= win.innerHeight)) close();
    else place(card.el, card.word);
  };
  win?.addEventListener('resize', follow);
  win?.addEventListener('scroll', follow, true);
  // Opening or closing the drawer moves the words without a scroll or a resize.
  doc.addEventListener('drawer-change', follow);
  // Back and a new address leave the card behind.
  const leave = () => {
    hideTip();
    close();
  };
  win?.addEventListener('hashchange', leave);
  win?.addEventListener('popstate', leave);

  return { load, close };
}
