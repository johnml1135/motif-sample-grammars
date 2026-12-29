import fs from 'node:fs';
import yaml from 'js-yaml';
import MarkdownIt from 'markdown-it';
import fwmd from 'markdown-it-fwmd';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64_GUID_RE = /^[A-Za-z0-9+/_-]{22}={0,2}$/;

/**
 * Normalize a FieldWorks GUID (either canonical hyphenated UUID or base64/base64url
 * 16-byte string) into lowercase hyphenated UUID form.
 */
export function normalizeGuid(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';
  if (UUID_RE.test(s)) return s.toLowerCase();
  if (B64_GUID_RE.test(s)) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 16) {
      const hex = buf.toString('hex');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    }
  }
  return s.toLowerCase();
}

/**
 * Split a multi-record Motif FWMD guide file into raw { meta, body } entries.
 * Each record starts with a YAML front matter block delimited by `---` lines.
 */
export function splitFwmdRecords(source) {
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const starts = [];

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== '---') continue;
    // Find closing --- within the next 30 lines
    let close = -1;
    for (let j = i + 1; j < Math.min(i + 30, lines.length); j++) {
      if (lines[j].trim() === '---') {
        close = j;
        break;
      }
      if (lines[j].trim() === '') break;
    }
    if (close === -1) continue;
    const header = lines.slice(i + 1, close).join('\n');
    // Require record front matter signature so thematic breaks (`---`) in prose are ignored
    if (!/(^|\n)(fwmd|record|guid)\s*:/m.test(header)) continue;
    try {
      const meta = yaml.load(header);
      if (meta && typeof meta === 'object' && ('fwmd' in meta || 'record' in meta || 'guid' in meta)) {
        starts.push({ startLine: i, bodyStart: close + 1, meta });
        i = close;
      }
    } catch {
      // Not valid YAML front matter; treat as prose
    }
  }

  if (starts.length === 0) {
    return [{ meta: { fwmd: 1, record: '', guid: '', parent: '', position: 0 }, body: text }];
  }

  const out = [];
  for (let k = 0; k < starts.length; k++) {
    const endLine = k + 1 < starts.length ? starts[k + 1].startLine : lines.length;
    const body = lines.slice(starts[k].bodyStart, endLine).join('\n').trim();
    out.push({ meta: starts[k].meta, body });
  }
  return out;
}

/**
 * Extract top-level `::: {field=NAME}` fenced divs from a record body,
 * tracking nested `:::` blocks properly.
 */
export function extractRecordFields(body) {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const fields = { title: '', description: '', discussion: '' };
  const extras = [];

  const openRe = /^(:{3,})\s*\{([^}]*)\}\s*$/;
  const openBareRe = /^(:{3,})\s+[^\s{}]+\s*$/;
  const closeRe = /^:{3,}\s*$/;

  let i = 0;
  while (i < lines.length) {
    const m = openRe.exec(lines[i]);
    if (m) {
      const attrMatch = /(?:^|\s)field=(?:"([^"]*)"|([^\s}]+))/.exec(m[2]);
      if (attrMatch) {
        const fieldName = attrMatch[1] ?? attrMatch[2];
        let depth = 1;
        let j = i + 1;
        for (; j < lines.length; j++) {
          if (closeRe.test(lines[j])) {
            depth--;
            if (depth === 0) break;
          } else if (openRe.test(lines[j]) || openBareRe.test(lines[j])) {
            depth++;
          }
        }
        const content = lines.slice(i + 1, j).join('\n').trim();
        if (fieldName in fields) {
          fields[fieldName] = fields[fieldName] ? `${fields[fieldName]}\n\n${content}` : content;
        } else {
          extras.push({ name: fieldName, content });
        }
        i = j + 1;
        continue;
      }
    }
    i++;
  }

  return { ...fields, extras };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Create a configured markdown-it + markdown-it-fwmd renderer.
 */
export function createFwmdRenderer() {
  const md = new MarkdownIt({
    html: false,
    linkify: false,
    typographer: false,
  });

  // Load markdown-it-fwmd plugin (works across 0.2.x, 0.8.x, and 0.9.x exports)
  const plugin = typeof fwmd === 'function' ? fwmd : fwmd?.default;
  if (typeof plugin === 'function') {
    md.use(plugin);
  }

  const defaultFence = md.renderer.rules.fence?.bind(md.renderer.rules);
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const tok = tokens[idx];
    const info = (tok.info || '').trim();
    const lang = info.split(/\s+/)[0] || '';
    if (lang === 'motif-query') {
      return (
        `<div class="motif-query-block">` +
        `<div class="motif-query-label">Motif query</div>` +
        `<pre class="motif-query" tabindex="0"><code>${escapeHtml(tok.content)}</code></pre>` +
        `</div>\n`
      );
    }
    if (defaultFence) return defaultFence(tokens, idx, options, env, self);
    return `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(tok.content)}</code></pre>\n`;
  };

  return md;
}

const SAFE_ATTRS = new Set([
  'class',
  'id',
  'href',
  'title',
  'lang',
  'dir',
  'colspan',
  'rowspan',
  'scope',
  'align',
  'role',
  'tabindex',
  'open',
  'start',
  'type',
  'value',
  'alt',
  'src',
  'width',
  'height',
]);

function decodeBasicEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '');
}

function isSafeHref(href) {
  const trimmed = decodeBasicEntities(href).replace(/[\u0000-\u0020]+/g, '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#') || trimmed.startsWith('./') || trimmed.startsWith('../')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('mailto:')) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false; // block javascript:, silfw:, data:, vbscript:, etc.
  return true;
}

// The code a browser knows the language by: the two letters of `ta` for `tam`. A code it cannot read
// is left as it is.
function canonicalLanguage(code) {
  try {
    return Intl.getCanonicalLocales(code)[0] ?? code;
  } catch {
    return code;
  }
}

/**
 * A screen reader knows a language by its canonical code only. For a finished page: the build itself
 * looks for the grammar's own codes, and `data-lang` keeps them.
 */
export const screenReaderLanguages = (html) =>
  html.replace(/(<[^>]*\slang=")([^"]*)(?=")/g, (m, tag, code) => tag + canonicalLanguage(code));

/**
 * Post-process rendered record HTML:
 * 1. Rewrite `/objects/<guid>` links into interactive object inspector triggers and collect GUIDs.
 * 2. Prefix footnote/example IDs & internal fragment links to prevent collisions across records.
 * 3. Strip unsafe attributes (inline style, event handlers, silfw:// URLs, unknown attrs).
 */
export function postProcessRecordHtml(html, recordPrefix, referencedGuids) {
  // Rewrite /objects/<guid> anchors first so they get data-guid cleanly
  let out = html.replace(
    /<a\b([^>]*?)\bhref="\/objects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"([^>]*)>/gi,
    (_match, before, guid, after) => {
      const id = guid.toLowerCase();
      referencedGuids.add(id);
      return `<a${before}href="#obj-${id}" class="fw-obj-link" data-guid="${id}"${after}>`;
    },
  );

  // Prefix footnote and example anchor IDs so records never collide on one page
  if (recordPrefix) {
    out = out.replace(
      /\b(id|href)="(#?)(fnref|fn|ex)-?([A-Za-z0-9_.:-]+)"/g,
      (_m, attr, hash, kind, rest) => {
        if (rest.startsWith(`${recordPrefix}-`)) return _m;
        return `${attr}="${hash}${kind}-${recordPrefix}-${rest}"`;
      },
    );
    // Also handle colon-style markdown-it-footnote IDs (`fn1`, `fnref1`) and section id="footnotes"
    out = out.replace(
      /\b(id|href)="(#?)(fnref|fn)(\d+)"/g,
      (_m, attr, hash, kind, num) => `${attr}="${hash}${kind}-${recordPrefix}-${num}"`,
    );
    out = out.replace(/\bid="footnotes"/g, `id="footnotes-${recordPrefix}"`);
  }

  // Attribute allow-list sanitizer on opening HTML tags
  out = out.replace(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi, (full, tag, rawAttrs) => {
    if (!rawAttrs || !rawAttrs.trim()) return full;
    const isSelfClosing = /\/\s*$/.test(rawAttrs);
    const cleaned = [];
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = attrRe.exec(rawAttrs))) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      if (name === '/' && !m[2] && !m[3] && !m[4]) continue;
      if (name.startsWith('on') || name.startsWith('data-on')) continue; // strip event handlers (including markdown-it-fwmd data-on* prefixed ones)
      if (name === 'style' || name === 'data-style') continue; // strip author-injected inline styles
      if (name === 'url' || name === 'data-url') continue; // strip silfw:// desktop links
      if (name === 'href' || name === 'src') {
        if (!isSafeHref(val)) continue;
        cleaned.push(`${name}="${val}"`);
        continue;
      }
      if (name === 'class') {
        // Merge duplicate class attrs (e.g. from /objects/ rewrite + {.nostyle})
        const existingIdx = cleaned.findIndex((c) => c.startsWith('class="'));
        if (existingIdx >= 0) {
          const prev = cleaned[existingIdx].slice(7, -1);
          const merged = [...new Set(`${prev} ${val}`.split(/\s+/).filter(Boolean))].join(' ');
          cleaned[existingIdx] = `class="${merged}"`;
        } else {
          cleaned.push(`class="${val}"`);
        }
        continue;
      }
      if (SAFE_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('aria-')) {
        cleaned.push(val === '' && m[2] === undefined && m[3] === undefined && m[4] === undefined ? name : `${name}="${val}"`);
      }
    }
    return `<${tag}${cleaned.length ? ' ' + cleaned.join(' ') : ''}${isSelfClosing ? ' /' : ''}>`;
  });

  // A path such as `eval/notes.tsv` names a file of the grammar project that the site does not
  // publish, so its words stay and the dead link goes.
  out = out.replace(/<a\b[^>]*\bhref="(?!#|https?:|mailto:)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, '$1');

  // A link with no words cannot be seen, and the keyboard stops on it: keep only its space.
  out = out.replace(/<a\b[^>]*>(\s*)<\/a>/gi, '$1');

  // Add rel="noopener noreferrer" to external links
  out = out.replace(/<a\b([^>]*\bhref="https?:\/\/[^"]*"[^>]*)>/gi, (m, attrs) => {
    if (/\btarget=/i.test(attrs)) return m;
    return `<a${attrs} target="_blank" rel="noopener noreferrer">`;
  });

  return out;
}

function buildRecordPrefix(guid, index) {
  const clean = (guid || '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  return clean || `r${index}`;
}

function stripSingleParagraph(html) {
  const t = html.trim();
  const m = /^<p>([\s\S]*)<\/p>$/.exec(t);
  return m && !m[1].includes('</p>') ? m[1] : t;
}

function makeSlug(recordId, titleText, index) {
  const base = (recordId || titleText || `section-${index + 1}`)
    .replace(/^\/lists\/[^/]+\//i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `section-${index + 1}`;
}

/**
 * Parse and render a multi-record `guide-*.fwmd` file into a hierarchical tree.
 */
export function parseAndRenderGuide(source, options = {}) {
  const { vernacular = '', analysis = '', hostWs = null } = options;
  const rawRecords = splitFwmdRecords(source);
  const md = createFwmdRenderer();
  const referencedGuids = new Set();

  const records = rawRecords.map((raw, index) => {
    const meta = raw.meta || {};
    const guid = normalizeGuid(meta.guid || '');
    const parent = normalizeGuid(meta.parent || '');
    const position = Number.isFinite(Number(meta.position)) ? Number(meta.position) : index;
    const recordPath = typeof meta.record === 'string' ? meta.record : '';
    const shortId = recordPath.split('/').filter(Boolean).pop() || `S-${index + 1}`;
    const fields = extractRecordFields(raw.body);
    const prefix = buildRecordPrefix(guid, index);

    // Per-record front matter injection so markdown-it-fwmd always resolves WS tags cleanly
    const env = {
      fwmd: hostWs ? { hostWs } : undefined,
    };
    const renderPart = (text) => {
      if (!text) return '';
      const hasWs = vernacular || analysis;
      const fm = hasWs
        ? `---\nfwmd: 1\n${vernacular ? `vernacular: ${JSON.stringify(vernacular)}\n` : ''}${analysis ? `analysis: ${JSON.stringify(analysis)}\n` : ''}---\n\n`
        : '';
      const rendered = md.render(fm + text, env);
      return postProcessRecordHtml(rendered, prefix, referencedGuids);
    };

    // Fallback: if a record had no `::: {field=...}` wrappers at all, treat the body as discussion
    const hasAnyField = Boolean(fields.title || fields.description || fields.discussion);
    const titleRaw = fields.title || shortId;
    const titleHtml = stripSingleParagraph(renderPart(titleRaw));
    const titleText = titleHtml.replace(/<[^>]+>/g, '').trim() || shortId;
    const descriptionHtml = renderPart(fields.description);
    const discussionHtml = renderPart(hasAnyField ? fields.discussion : raw.body);
    const plainText = [titleText, descriptionHtml, discussionHtml]
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      guid: guid || `synthetic-${index}`,
      parent,
      position,
      recordPath,
      shortId,
      slug: makeSlug(shortId, titleText, index),
      title: titleText,
      titleHtml,
      descriptionHtml,
      discussionHtml,
      plainText,
      children: [],
    };
  });

  // Deduplicate slugs deterministically
  const usedSlugs = new Map();
  for (const r of records) {
    const count = usedSlugs.get(r.slug) || 0;
    usedSlugs.set(r.slug, count + 1);
    if (count > 0) r.slug = `${r.slug}-${count + 1}`;
  }

  // Build hierarchical tree using parent GUID + ascending position
  const byGuid = new Map();
  for (const r of records) {
    if (r.guid) byGuid.set(r.guid, r);
  }

  const roots = [];
  for (const r of records) {
    if (r.parent && r.parent !== r.guid && byGuid.has(r.parent)) {
      byGuid.get(r.parent).children.push(r);
    } else {
      roots.push(r);
    }
  }

  const sortNodes = (nodes) => {
    nodes.sort((a, b) => a.position - b.position || a.shortId.localeCompare(b.shortId));
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(roots);

  // Flatten in reading order for next/prev & search
  const ordered = [];
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      ordered.push({ ...n, depth, children: undefined });
      walk(n.children, depth + 1);
    }
  };
  walk(roots, 0);

  return {
    records: ordered,
    tree: roots,
    referencedGuids: [...referencedGuids].sort(),
    stats: {
      totalRecords: ordered.length,
      rootSections: roots.length,
      objectLinks: referencedGuids.size,
    },
  };
}

/**
 * Convenience helper to parse a `guide-*.fwmd` file from disk.
 */
export function loadGuideFile(filePath, options = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  return parseAndRenderGuide(source, options);
}
