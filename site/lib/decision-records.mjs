// The Guide's top-level section "Decision records" is closed at first, with everything under it, in
// the text and in the contents list. Native <details>, so it works by keyboard and without scripts.

// A section number may stand before the title ("10.", "10", "10.2", "10)"). tools/good_page.py has
// the same rule.
const TITLE = /^(?:[0-9]+(?:\.[0-9]+)*[.)]?\s+)?decision records$/i;
export const isDecisionRecords = (title) => TITLE.test(title.trim());

// The summary counts the sections under the heading; with none there is nothing to count.
const summary = (under) => `<summary>Decision records${under ? ` (${under})` : ''}</summary>`;

const below = (node) => (node.children || []).reduce((n, child) => n + 1 + below(child), 0);

/** The inside of one contents item. `links` is its own link, `children` the list under it. */
export function tocEntry(node, top, link, children) {
  if (!top || !isDecisionRecords(node.title)) return link + children;
  return `<details class="toc-records">${summary(below(node))}${link}${children}</details>`;
}

/** The sections in reading order, `html[i]` being that of `records[i]`. */
export function joinGuideSections(records, html) {
  const out = [];
  let open = false;
  records.forEach((r, i) => {
    if (r.depth === 0 && isDecisionRecords(r.title)) {
      let end = i + 1;
      while (records[end]?.depth > 0) end++;
      out.push(`<details class="guide-records">${summary(end - i - 1)}`);
      open = true;
    }
    out.push(html[i]);
    if (open && !(records[i + 1]?.depth > 0)) {
      out.push('</details>');
      open = false;
    }
  });
  return out.join('\n');
}
