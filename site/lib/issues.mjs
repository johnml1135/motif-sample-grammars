// Issues kept in a FieldWorks project as Notebook records (Motif ADR 0047). Only these are read:
// MotifIssueNumber, MotifIssueStatus, MotifIssueParent, MotifIssuePos, the Title and the Description.
// MotifIssueData, Discussion and every other field are deliberately never read: they can name the
// author and their layout is not final. Motif's writer is unfinished, so everything is tolerant of
// missing and unknown fields.
import { streamFwdata } from './fwdata-extract.mjs';
import { esc, safeExternalUrl } from './html.mjs';

const CLOSED = new Set(['done', 'answered', 'dropped']);
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const decodeXml = (s) =>
  String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const section = (xml, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '';
const refs = (xml) => [...xml.matchAll(/<objsur\s+guid="([^"]+)"/g)].map((m) => m[1].toLowerCase());

function parseRuns(xml) {
  return [...xml.matchAll(/<Run\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Run>)/g)].map((m) => ({
    attrs: Object.fromEntries([...m[1].matchAll(/([A-Za-z]+)="([^"]*)"/g)].map((a) => [a[1], decodeXml(a[2])])),
    text: decodeXml(m[2] ?? '').replace(/\uFFFC/g, ''),
  }));
}

const plain = (xml) => parseRuns(xml).map((r) => r.text).join('').trim();

/** The text of one custom field, however FieldWorks wrapped it. */
function customText(body, name) {
  const value = new RegExp(`<Custom name="${name}"[^>]*?(?:/>|>([\\s\\S]*?)</Custom>)`).exec(body)?.[1] ?? '';
  return plain(value) || decodeXml(/<Uni>([\s\S]*?)<\/Uni>/.exec(value)?.[1] ?? '').trim();
}

const PARENT_RE =
  /^(?:\{[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}|\([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\)|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

/** The forms of a guid Motif accepts for a parent, as the record guids are written. */
function normalizeParent(text) {
  if (!PARENT_RE.test(text)) return '';
  const hex = text.replace(/[^0-9a-f]/gi, '').toLowerCase();
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** The guid a silfw:// link points at, or '' when it is not one. */
export function silfwGuid(url) {
  if (!/^silfw:/i.test(url || '')) return '';
  let text = url;
  try {
    text = decodeURIComponent(url);
  } catch {
    // Keep the text as stored.
  }
  return /[?&]guid=([0-9a-f-]{36})/i.exec(text)?.[1].toLowerCase() ?? '';
}

const cmp = (a, b) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);
const byNumber = (a, b) => cmp(a.number, b.number) || cmp(a.guid, b.guid);
const byPosition = (a, b) => cmp(a.position, b.position) || byNumber(a, b);

/** Set each issue's parent; a missing parent or a loop leaves it at the top level. */
function linkParents(issues) {
  const byGuid = new Map(issues.map((i) => [i.guid, i]));
  for (const i of issues) {
    i.parent = byGuid.get(i.rawParent) ?? null;
  }
  for (const start of [...issues].sort(byNumber)) {
    const path = [];
    for (let node = start; node; node = node.parent) {
      const at = path.indexOf(node);
      if (at >= 0) {
        path.slice(at).sort(byNumber)[0].parent = null;
        break;
      }
      path.push(node);
    }
  }
  for (const i of issues) i.children = [];
  for (const i of [...issues].sort(byPosition)) i.parent?.children.push(i);
}

/** Every issue of a .fwdata project, in display order, with the guids its descriptions link to. */
export async function readIssues(fwdataPath) {
  const directRecords = new Set();
  const records = new Map();
  let analysisWs = 'en';
  await streamFwdata(fwdataPath, new Set(['LangProject', 'RnResearchNbk', 'RnGenericRec']), null, (cls, guid, _o, body) => {
    if (cls === 'LangProject') {
      analysisWs = section(section(body, 'CurAnalysisWss'), 'Uni').trim().split(/\s+/)[0] || analysisWs;
    } else if (cls === 'RnResearchNbk') {
      for (const r of refs(section(body, 'Records'))) directRecords.add(r);
    } else if (body.includes('name="MotifIssueNumber"')) {
      records.set(guid, body);
    }
  });

  const issues = [];
  for (const [guid, body] of records) {
    const rawNumber = customText(body, 'MotifIssueNumber');
    if (!rawNumber || !directRecords.has(guid)) continue;
    const rawPosition = customText(body, 'MotifIssuePos');
    issues.push({
      guid,
      rawNumber,
      number: /^\d+$/.test(rawNumber) ? Number(rawNumber) : null,
      title: plain(section(body, 'Title')),
      status: customText(body, 'MotifIssueStatus').toLowerCase() || 'open',
      rawParent: normalizeParent(customText(body, 'MotifIssueParent')),
      // As Motif's reader: anything but digits counts as no position, which sorts last.
      position: /^\d+$/.test(rawPosition) ? Number(rawPosition) : null,
      textGuid: refs(section(body, 'Description'))[0] ?? '',
      paragraphs: [],
    });
  }

  const paragraphGuids = new Map();
  const textGuids = new Set(issues.map((i) => i.textGuid).filter(Boolean));
  if (textGuids.size) {
    await streamFwdata(fwdataPath, new Set(), textGuids, (_c, guid, _o, body) => {
      paragraphGuids.set(guid, refs(section(body, 'Paragraphs')));
    });
  }
  const paragraphs = new Map();
  const wanted = new Set([...paragraphGuids.values()].flat());
  if (wanted.size) {
    await streamFwdata(fwdataPath, new Set(), wanted, (_c, guid, _o, body) => {
      const style = /<Prop\b[^>]*?\bnamedStyle="([^"]*)"/.exec(section(body, 'StyleRules'))?.[1] ?? '';
      paragraphs.set(guid, { style: decodeXml(style), runs: parseRuns(section(body, 'Contents')) });
    });
  }
  for (const i of issues) {
    i.paragraphs = (paragraphGuids.get(i.textGuid) ?? []).map((g) => paragraphs.get(g)).filter(Boolean);
  }

  linkParents(issues);
  const issueGuids = new Set(issues.map((i) => i.guid));
  const linked = issues.flatMap((i) => i.paragraphs.flatMap((p) => p.runs.map((r) => silfwGuid(r.attrs.externalLink))));
  return {
    issues: [...issues].sort(byPosition),
    analysisWs,
    referencedGuids: [...new Set(linked.filter((g) => GUID_RE.test(g) && !issueGuids.has(g)))],
  };
}

// ---- Rendering ----

function renderRun(run, ctx) {
  const { attrs } = run;
  let html = esc(run.text).replace(/\u2028|\n/g, '<br>');
  if (!html) return '';
  const style = attrs.namedStyle;
  if (style === 'Code') html = `<code>${html}</code>`;
  else if (style === 'Emphasized Text') html = `<em>${html}</em>`;
  if (attrs.bold && attrs.bold !== 'off') html = `<strong>${html}</strong>`;
  if (attrs.italic && attrs.italic !== 'off') html = `<em>${html}</em>`;
  if (attrs.ws && attrs.ws !== ctx.analysisWs) html = `<span lang="${esc(attrs.ws)}" dir="auto">${html}</span>`;

  const link = attrs.externalLink || '';
  const guid = silfwGuid(link);
  if (ctx.issueGuids.has(guid)) return `<a href="#issue-${esc(guid)}">${html}</a>`;
  if (GUID_RE.test(guid)) {
    return `<a href="#obj-${guid}" class="fw-obj-link" data-guid="${guid}">${html}</a>`;
  }
  if (/^https?:/i.test(link)) {
    return `<a href="${esc(safeExternalUrl(link))}" target="_blank" rel="noopener noreferrer">${html}</a>`;
  }
  return html;
}

const runsHtml = (runs, ctx) => runs.map((r) => renderRun(r, ctx)).join('');

/** Table rows are paragraphs whose cells are separated by tabs. */
function rowHtml(runs, tag, ctx) {
  const cells = [[]];
  for (const run of runs) {
    run.text.split('\t').forEach((text, i) => {
      if (i) cells.push([]);
      cells.at(-1).push({ ...run, text });
    });
  }
  return `<tr>${cells.map((c) => `<${tag}>${runsHtml(c, ctx)}</${tag}>`).join('')}</tr>`;
}

const GROUPS = {
  'Bulleted List': ['<ul>', '</ul>'],
  'Numbered List': ['<ol>', '</ol>'],
  'Table Header': ['<div class="data-table-wrap"><table>', '</table></div>'],
  'Table Row': ['<div class="data-table-wrap"><table>', '</table></div>'],
};

function renderParagraphs(paragraphs, ctx) {
  let out = '';
  let open = null;
  for (const p of paragraphs) {
    const group = GROUPS[p.style] ?? null;
    if (open?.[0] !== group?.[0] || p.style === 'Table Header') {
      out += (open?.[1] ?? '') + (group?.[0] ?? '');
      open = group;
    }
    const heading = /^Heading (\d)$/.exec(p.style);
    if (p.style === 'Table Header') out += rowHtml(p.runs, 'th', ctx);
    else if (p.style === 'Table Row') out += rowHtml(p.runs, 'td', ctx);
    else if (group) out += `<li>${runsHtml(p.runs, ctx)}</li>`;
    else {
      const html = runsHtml(p.runs, ctx);
      if (!html) continue;
      if (heading) {
        const level = Math.min(Math.max(Number(heading[1]), 3), 6);
        out += `<h${level}>${html}</h${level}>`;
      } else if (p.style === 'Block Quote') out += `<blockquote><p>${html}</p></blockquote>`;
      else out += `<p>${html}</p>`;
    }
  }
  return out + (open?.[1] ?? '');
}

const isClosed = (i) => CLOSED.has(i.status);
const label = (i) => (i.number === null ? i.rawNumber : `BI-${i.number}`);
const titleOf = (i) => i.title || '(no title)';

/** The issues of one group as [issue, depth], each under its parent when the parent is in the group. */
function walk(issues, closed) {
  const out = [];
  const inGroup = (i) => Boolean(i) && isClosed(i) === closed;
  const visit = (issue, depth) => {
    out.push([issue, depth]);
    for (const child of issue.children) if (inGroup(child)) visit(child, depth + 1);
  };
  for (const issue of issues) if (inGroup(issue) && !inGroup(issue.parent)) visit(issue, 0);
  return out;
}

function renderToc(issues, closed) {
  const inGroup = (i) => Boolean(i) && isClosed(i) === closed;
  const list = (items) =>
    `<ul class="toc-list">` +
    items
      .map((i) => {
        const children = i.children.filter(inGroup);
        return (
          `<li class="toc-item" data-target="issue-${esc(i.guid)}">` +
          `<a class="toc-link" href="#issue-${esc(i.guid)}"><span class="toc-id">${esc(label(i))}</span>${esc(titleOf(i))}</a>` +
          (children.length ? list(children) : '') +
          `</li>`
        );
      })
      .join('') +
    `</ul>`;
  const roots = issues.filter((i) => inGroup(i) && !inGroup(i.parent));
  return roots.length ? list(roots) : '';
}

function renderArticle(issue, depth, ctx) {
  const done = issue.children.filter((c) => c.status === 'done').length;
  const meta = [label(issue), issue.status, issue.children.length ? `${done} of ${issue.children.length} done` : '']
    .filter(Boolean)
    .join(' · ');
  const parent = issue.parent;
  const partOf =
    parent && isClosed(parent) !== isClosed(issue)
      ? `<p class="muted">Part of <a href="#issue-${esc(parent.guid)}">${esc(label(parent))} ${esc(titleOf(parent))}</a></p>`
      : '';
  const body = renderParagraphs(issue.paragraphs, ctx);
  const search = `${label(issue)} ${titleOf(issue)} ${issue.status} ${issue.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(''))
    .join(' ')}`.toLowerCase();
  return (
    `<article id="issue-${esc(issue.guid)}" class="guide-section depth-${Math.min(depth, 2)}" data-search="${esc(search)}">` +
    `<div class="guide-section-head"><div class="guide-section-id">${esc(meta)}</div><h2>${esc(titleOf(issue))}</h2></div>` +
    partOf +
    (body ? `<div class="guide-body">${body}</div>` : '') +
    `</article>`
  );
}

/** The inside of the Issues tab, laid out like the Grammar Guide. */
export function renderIssuesPanel({ issues, analysisWs }) {
  const ctx = { analysisWs, issueGuids: new Set(issues.map((i) => i.guid)) };
  const articles = (closed) => walk(issues, closed).map(([i, d]) => renderArticle(i, d, ctx)).join('\n');
  const closedCount = issues.filter(isClosed).length;
  const closedSummary = `<summary>Done, answered and dropped (${closedCount})</summary>`;
  return (
    `<div class="guide-layout">` +
    `<aside class="guide-sidebar" aria-label="Issues contents">` +
    `<input type="search" class="guide-search" spellcheck="false" autocomplete="off" aria-label="Search issues" placeholder="Search issues…">` +
    renderToc(issues, false) +
    (closedCount ? `<details class="closed-issues">${closedSummary}${renderToc(issues, true)}</details>` : '') +
    `</aside>` +
    `<div class="guide-content">` +
    (closedCount === issues.length ? `<p>No open issues.</p>` : articles(false)) +
    (closedCount ? `<details class="closed-issues">${closedSummary}${articles(true)}</details>` : '') +
    `</div></div>`
  );
}
