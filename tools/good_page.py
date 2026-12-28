#!/usr/bin/env python3
"""Measure grammars against docs/good-page.md. Standard library only; reads the repository, writes nothing there.

  good_page.py [--snapshots DIR | --pangloss BIN] [--quality DIR] [--json OUT] [--check NAME] [LANG...]

--repo      the grammars repository (default: the one holding this script)
--snapshots <lang>.json files from `pangloss import` (default: site/snapshots)
--pangloss  a pangloss program: it imports the snapshots when --snapshots is not given,
            and parses the site's example words and clean sentences (site/examples.json)
--quality   <lang>.json results of tools/quality.py, for the two Quality criteria
--check     exit 1 unless every LANG passes this one criterion; without it the exit code is 0

It only reports. CI must not run it on the grammars: they reach the standard over time.
"""
import argparse, collections, json, os, re, subprocess, tempfile, unicodedata

AFFIX = {'prefix', 'suffix', 'infix', 'circumfix', 'simulfix', 'suprafix',
         'prefixingInterfix', 'infixingInterfix', 'suffixingInterfix'}
MACHINE_ID = re.compile(r'[0-9a-f]{16}|[A-Za-z0-9_-]{8}pe[A-Za-z0-9_-]{6,}|saved and imported')
CODE_NAME = re.compile(r'[0-9a-f]{16}|^[A-Z]{1,4}\d*-|^R\d+\b|^change-')
JARGON = {
    'job or build id': r'\bjob/[\w+-]+|\bmotif-[0-9a-f]{7,}\b',
    'working file': r'[\w-]+\.(?:tsv|toml)\b',
    'process word': r'\b(?:lane|oracle|Trial|Draft|Proposal|gate)s?\b',
    'batch or issue code': r'\b(?!GDR-)(?:q\d\d[a-z]?|BI-\d+|[A-Z]{3}\d?-[A-Z]*\d+)\b',
}
# [word]{.v} or [word](address){.v tool=x}: text marked with the grammar's vernacular writing system. The
# address may hold brackets two deep, and .v may stand anywhere among the other keys.
ADDRESS = r'\((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*\)'
MARKED = r'\](?:' + ADDRESS + r')?\{(?:[^}\n]*\s)?\.v(?=[\s}])'
FALSE_REVIEW = r'\b(?:applied|approved|checked|reviewed|judged|confirmed) by (?:a |the )?(?:person|human|native speaker|speaker|linguist|owner)\b'
TOPICS = {
    'sounds/spelling': r'sound|phonolog|letter|orthograph|spelling',
    'word classes/inflection': r'word class|noun|verb|inflect',
    'derivation/voice': r'deriv|words made|voice|extension|compound|productive',
    'exceptions': r'exception|irregular',
    'sources': r'\bsources?\b',
}


def forms(xs):
    """A gloss or form list is [{ws, form}]."""
    for x in xs or []:
        if x.get('form', '').strip():
            return x['form'].strip()
    return ''


def gloss_fault(g):
    if not g:
        return 'empty'
    if g.startswith('=') or re.match(r'(?:[Ss]ee|cf\.) [A-ZÀ-Þ]{2,}', g):
        return 'cross-reference'
    if g.startswith('[no gloss]') or re.match(r'\[see [^\]]*\]$', g) or g in ('?', 'TODO', 'unknown location'):
        return 'placeholder'
    if not any(unicodedata.category(c)[0] in 'LN' for c in g):
        return 'punctuation only'
    return ''


def pct(a, b):
    return round(100.0 * a / b, 1) if b else None


def walk_pos(nodes):
    for p in nodes or []:
        yield p
        yield from walk_pos(p.get('children'))


def plain(xml):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', xml)).strip()


def read_fwdata(path):
    text = open(path, encoding='utf-8').read()
    guids, issues = set(), []
    for m in re.finditer(r'<rt class="(\w+)" guid="([^"]+)"[^>]*?(?:/>|>(.*?)</rt>)', text, re.S):
        cls, guid, body = m.group(1), m.group(2).lower(), m.group(3) or ''
        guids.add(guid)
        if cls == 'RnGenericRec':
            num = re.search(r'<Custom name="MotifIssueNumber"[^>]*?(?:/>|>(.*?)</Custom>)', body, re.S)
            if num:
                status = re.search(r'<Custom name="MotifIssueStatus"[^>]*?>(.*?)</Custom>', body, re.S)
                status = plain(status.group(1)).lower() if status else 'open'
                issues.append(status or 'open')
    texts = len(re.findall(r'<rt class="Text" ', text))
    return guids, issues, texts


def guide_records(path):
    src = open(path, encoding='utf-8').read().replace('\r\n', '\n')
    starts = [m.start() for m in re.finditer(r'^---\n(?:fwmd|record|guid):', src, re.M)]
    out = []
    for i, s in enumerate(starts):
        body = src[s:starts[i + 1] if i + 1 < len(starts) else len(src)]
        title = re.search(r'\{field=title\}\n(.*?)\n:::', body, re.S)
        out.append((title.group(1).strip() if title else '?', body))
    return src, out


def has_glossed_example(body):
    if '{.interlinear}' in body and re.search(r'^(gloss|translation):', body, re.M):
        return True
    vern = r'(?:\*[^*\n]+\*|\]\{[^}\n]*\})'
    if re.search(vern + r',? ?(?:["“][^"”\n]{1,60}["”]|\([a-z][^)\n]{1,40}\))', body):
        return True
    if re.search(r'\b\w+ \([a-z][^)\n]{0,30}\) gives |\bfrom \w+ \([a-z][^)\n]{0,30}\)', body):
        return True
    for block in re.findall(r'^#{2,4} Examples?\b(.*?)(?=^#|^:::|\Z)', body, re.M | re.S):
        if re.search(r'^[-|].*?(?:["“][^"”\n]+["”]|\([a-z][^)\n]+\))', block, re.M):
            return True
    return False


def measure(lang, a):
    base = os.path.join(a.repo, 'grammars', lang)
    snap = json.load(open(os.path.join(a.snapshots, lang + '.json'), encoding='utf-8'))
    morph, phon = snap['morphology'], snap['phonology']
    entries = snap['lexicon']['entries']
    fwpath = os.path.join(base, 'project', lang + '.fwdata')
    guids, issues, texts = read_fwdata(fwpath)
    R = {}

    def put(key, ok, value, examples=(), **more):
        R[key] = dict(ok=ok, value=value, examples=list(examples)[:3], **more)

    # Lexicon
    faults, ex = collections.Counter(), collections.defaultdict(list)
    judged = variants_bare = nopos = 0
    nopos_ex, affix_bad, affix_ex, affixes = [], collections.Counter(), collections.defaultdict(list), 0
    for e in entries:
        head = forms(e['allomorphs'][-1].get('forms')) if e.get('allomorphs') else ''
        senses, msas = e.get('senses', []), e.get('msas', [])
        variant = any(r.get('kind') == 'variant' for r in e.get('entryRefs', []))
        if variant and not senses:
            variants_bare += 1
            continue
        judged += 1
        glosses = [forms(s.get('gloss')) for s in senses] or ['']
        found = [gloss_fault(g) for g in glosses]
        if any(found):  # at least one sense shows a gloss that says nothing
            g, why = next((g, w) for g, w in zip(glosses, found) if w)
            faults[why] += 1
            faults['no usable sense at all'] += all(found)
            ex[why].append(f'{head} "{g[:50]}"')
        if not any(m.get('part_of_speech') or m.get('to_part_of_speech') for m in msas):
            nopos += 1
            nopos_ex.append(f'{head} "{glosses[0][:40]}"')
        if e.get('lexemeMorphType') in AFFIX:
            affixes += 1
            why = set()
            if all(found):
                why.add('no usable gloss')
            if not msas:
                why.add('no analysis (MSA)')
            for m in msas:
                k = m.get('kind')
                if k == 'inflectional' and not m.get('slots'):
                    why.add('inflectional without slot')
                elif k == 'inflectional' and not m.get('part_of_speech'):
                    why.add('no part of speech')
                elif k == 'derivational' and not (m.get('from_part_of_speech') or m.get('from_parts_of_speech')) :
                    why.add('derivation without source category')
                elif k == 'derivational' and not m.get('to_part_of_speech'):
                    why.add('derivation without result category')
                elif k == 'unclassified':
                    why.add('unclassified affix')
            for w in why:
                affix_bad[w] += 1
                affix_ex[w].append(f'{head or "(process)"} "{glosses[0][:30]}"')
            if why:
                affix_bad['total'] += 1
    none = faults.pop('no usable sense at all', 0)
    bad = sum(faults.values())
    put('gloss', bad == 0, {'bad': bad, 'of': judged, 'no_usable_sense': none, **faults},
        [f'{k}: {ex[k][0]}' for k, _ in faults.most_common()] + [x for k, _ in faults.most_common() for x in ex[k][1:3]],
        variants_without_sense=variants_bare)
    put('pos', nopos == 0, {'missing': nopos, 'of': judged}, nopos_ex)
    put('affix', affix_bad['total'] == 0, {'bad': affix_bad.pop('total', 0), 'of': affixes, **affix_bad},
        [f'{k}: {v[0]}' for k, v in affix_ex.items()])

    # Phonology and names
    feats = snap['featureSystems']['phonological'].get('closedFeatures', [])
    junk = []
    for f in feats:
        names = [f.get('name', '')] + [v.get('name', '') for v in f.get('values', [])]
        if len(f.get('values', [])) > 12 or any(MACHINE_ID.search(n) for n in names):
            junk.append(f"{f.get('name')} ({len(f['values'])} values)")
    put('features_linguistic', not junk, {'not_linguistic': len(junk), 'of': len(feats)}, junk)
    pn = phon['phonemes']
    withf = sum(1 for p in pn if (p.get('features') or {}).get('values'))
    gsrc, records = guide_records(os.path.join(base, 'guide', f'guide-{lang}.fwmd'))
    explained = bool(re.search(r'(?:no|without|not use\w*) (?:phonological |distinctive )?features?|feature system', gsrc, re.I))
    put('features_or_reason', withf == len(pn) or explained,
        {'phonemes_with_features': withf, 'of': len(pn), 'guide_explains': explained})

    pos = list(walk_pos(morph.get('partsOfSpeech')))
    templates = [t for p in pos for t in p.get('affixTemplates', [])]
    slots = [s for p in pos for s in p.get('affixSlots', [])]
    named = {'rule': phon['rules'], 'natural class': phon['naturalClasses'], 'template': templates, 'slot': slots}
    codes, cex, total = collections.Counter(), [], 0
    for kind, objs in named.items():
        for o in objs:
            total += 1
            name, long = o.get('name', ''), o.get('display_name', '')
            if kind == 'natural class':
                long = long or name
                code = bool(CODE_NAME.search(long)) or (long == name and len(name) <= 4)
                name = long
            else:
                code = bool(CODE_NAME.search(name)) or len(name) < 3
            if code:
                codes[kind] += 1
                if codes[kind] == 1:
                    cex.append(f'{kind}: {name}')
    put('names', not codes, {'codes': sum(codes.values()), 'of': total, **codes}, cex)

    # Guide
    links = {x.lower() for x in re.findall(r'/objects/([0-9a-fA-F-]{36})', gsrc)}
    want = [('rule', o) for o in phon['rules']] + [('template', o) for o in templates]
    unl = [(k, o.get('name')) for k, o in want if o['guid'].lower() not in links]
    put('guide_links_rules', not unl, {'unlinked': len(unl), 'of': len(want), **collections.Counter(k for k, _ in unl)},
        [f'{k}: {n}' for k, n in unl])
    heads = ' '.join([t for t, _ in records] + re.findall(r'^#{2,4} (.*)$', gsrc, re.M)).lower()
    missing = [k for k, rx in TOPICS.items()
               if not re.search(rx, heads) and not (k == 'sources' and re.search(r'^Source:', gsrc, re.M))]
    put('guide_topics', not missing, {'missing': len(missing), 'of': len(TOPICS)}, missing)
    noex = [t for t, b in records if not has_glossed_example(b)]
    put('guide_examples', not noex, {'sections_without': len(noex), 'of': len(records)}, noex)
    marked = len(re.findall(MARKED, gsrc))
    unmarked = [t for t, b in records if not re.search(MARKED, b)]
    put('guide_words_marked', marked > 0,
        {'marked': marked, 'sections_without': len(unmarked), 'of': len(records)}, unmarked)
    jar, jex = collections.Counter(), []
    for k, rx in JARGON.items():
        hits = re.findall(rx, gsrc)
        if hits:
            jar[k] = len(hits)
            jex.append(f'{k}: {hits[0]}')
    put('guide_plain', not jar, {'hits': sum(jar.values()), 'sections': sum(
        any(re.search(rx, b) for rx in JARGON.values()) for _, b in records), 'of_sections': len(records), **jar}, jex)
    claims = [m.group(0) for m in re.finditer(r'[^.\n]{0,50}' + FALSE_REVIEW, gsrc)]
    src_yaml = open(os.path.join(base, 'SOURCES.yaml'), encoding='utf-8').read()
    reviewed = bool(re.search(r'^status:\s*(Reviewed|Maintained)', src_yaml, re.M))
    put('guide_review_claims', reviewed or not claims, {'claims': len(claims)}, claims)
    dead = sorted(links - guids)
    put('guide_links_resolve', not dead, {'dead': len(dead), 'of': len(links)}, dead)

    # Project
    opened = [s for s in issues if s not in ('done', 'answered', 'dropped')]
    open_q = len(re.findall(r'^#{2,4} Open questions', gsrc, re.M))
    put('issues', bool(opened), {'open': len(opened), 'all': len(issues), 'guide_open_question_blocks': open_q})
    parser = morph.get('parserParameters', {}).get('activeParser', '')
    ws = snap['project']['vernacularWritingSystems'] + snap['project']['analysisWritingSystems']
    nold = [w for w in ws if not os.path.exists(os.path.join(base, 'project', 'WritingSystemStore', w + '.ldml'))]
    put('opens', parser.lower() == 'hc' and not nold, {'active_parser': parser, 'missing_ldml': nold})
    put('texts', texts > 0, {'texts': texts})

    # Demo words and measured quality
    ex_path = os.path.join(a.repo, 'site', 'examples.json')
    words = []
    if os.path.exists(ex_path):
        d = json.load(open(ex_path, encoding='utf-8'))
        words = [x['word'] for x in d.get(lang, [])]
        for s in d.get('sentences', {}).get(lang, []):
            if s['label'] in ('Clean', 'Sample'):
                words += [t.strip('.,;?!') for t in s['text'].split()]
        words = list(dict.fromkeys(words))
    if a.pangloss and words:
        with tempfile.TemporaryDirectory() as t:
            open(t + '/w', 'w', encoding='utf-8').write('\n'.join(words))
            subprocess.run([a.pangloss, 'batch', os.path.join(a.snapshots, lang + '.json'), t + '/w', '--out', t + '/o',
                            '--word-timeout-ms', '5000', '--threads', '2'], check=True, capture_output=True, timeout=600)
            res = {}
            for line in open(t + '/o', encoding='utf-8'):
                c = line.rstrip('\n').split('\t')
                res[c[1]] = c[3] == 'ok' and c[4] not in ('', '-')
        # As the site does: a capitalised word may pass in lower case.
        fail = [w for w in words if not res.get(w) and not (w.lower() != w and res.get(w.lower()))]
        fail = [w for w in fail if w.lower() == w or w.lower() not in words]
        put('demo_words', bool(words) and not fail, {'unparsed': len(fail), 'of': len(words)}, fail)
    else:
        put('demo_words', None, {'words': len(words)})
    urls = re.findall(r'url:\s*(\S+)', src_yaml)
    corpora = [c for c in json.load(open(os.path.join(a.repo, 'quality', 'corpora.json'), encoding='utf-8'))['corpora']
               if c['lang'] == lang]
    unlisted = [c['id'] for c in corpora if not any(m in u for m in c.get('sourceMatch', []) for u in urls)]
    put('texts_related', bool(corpora) and not unlisted, {'unknown': len(unlisted), 'of': len(corpora)}, unlisted)
    qp = os.path.join(a.quality or '', lang + '.json')
    if a.quality and os.path.exists(qp):
        q = json.load(open(qp, encoding='utf-8'))
        other = q['groups'].get('other', {}).get('tokens', {})
        cov = pct(other.get('covered', 0), other.get('total', 0))
        put('coverage', cov is not None and cov >= 80, {'other_text_running_words_pct': cov})
        nw = q['nonWords']
        put('nonwords', pct(nw['accepted'], nw['total']) <= 5, {'accepted_pct': pct(nw['accepted'], nw['total'])})
    else:
        put('coverage', None, {})
        put('nonwords', None, {})
    return R


# (key, tab, level, criterion)
CRITERIA = [
    ('demo_words', 'Try / Scratchpad', 'must', 'every example word and clean sentence parses'),
    ('coverage', 'Quality', 'better', 'text the grammar was not built from: 80% of running words'),
    ('nonwords', 'Quality', 'better', 'at most 5% of made-up non-words accepted'),
    ('texts_related', 'Quality', 'must', 'every measured text is named in SOURCES'),
    ('guide_links_rules', 'Guide / Rules', 'must', 'Guide links every sound rule and template'),
    ('guide_topics', 'Guide', 'better', 'Guide headings cover the main topics'),
    ('guide_examples', 'Guide', 'better', 'every Guide section has a glossed example'),
    ('guide_words_marked', 'Guide', 'must', 'words of the language are marked with its writing system'),
    ('guide_plain', 'Guide', 'must', 'no working notes in the Guide'),
    ('guide_review_claims', 'Guide', 'must', 'no claim of human review that did not happen'),
    ('guide_links_resolve', 'Guide', 'must', 'every Guide link resolves'),
    ('names', 'Rules', 'better', 'rules, classes, templates, slots have readable names'),
    ('features_linguistic', 'Phonology', 'must', 'every phonological feature is a linguistic one'),
    ('features_or_reason', 'Phonology', 'better', 'phonemes have features, or the Guide says why not'),
    ('gloss', 'Lexicon', 'must', 'every entry has a meaningful gloss'),
    ('pos', 'Lexicon', 'better', 'every entry has a part of speech'),
    ('affix', 'Lexicon / Rules', 'must', 'every affix has gloss, category and slot'),
    ('issues', 'Issues', 'must', 'open issues are recorded in the project'),
    ('opens', 'Project', 'must', 'HermitCrab selected, writing systems present'),
    ('texts', 'Project', 'better', 'the project holds a text'),
]


def short(r):
    v = r['value']
    head = {True: 'ok', False: 'NO', None: 'n/m'}[r['ok']]
    if 'marked' in v:
        return f"{head} {v['marked']} marked, {v['sections_without']}/{v['of']} sections none"
    for a, b in (('bad', 'of'), ('missing', 'of'), ('not_linguistic', 'of'), ('codes', 'of'), ('unlinked', 'of'),
                 ('sections_without', 'of'), ('dead', 'of'), ('unparsed', 'of'), ('unknown', 'of'),
                 ('phonemes_with_features', 'of'), ('sections', 'of_sections')):
        if a in v and b in v:
            return f'{head} {v[a]}/{v[b]}'
    if v:
        x = next(iter(v.values()))
        return f'{head} {x if x != "" else "none"}'
    return head


def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('--repo', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    p.add_argument('--snapshots')
    p.add_argument('--quality')
    p.add_argument('--pangloss')
    p.add_argument('--json')
    p.add_argument('--check', metavar='NAME', help='exit 1 unless every LANG passes this criterion')
    p.add_argument('langs', nargs='*')
    a = p.parse_args()
    langs = a.langs or sorted(d for d in os.listdir(os.path.join(a.repo, 'grammars'))
                              if os.path.exists(os.path.join(a.repo, 'grammars', d, 'project', d + '.fwdata')))
    if a.check and a.check not in [c[0] for c in CRITERIA]:
        p.error('unknown criterion: ' + a.check)
    with tempfile.TemporaryDirectory() as tmp:
        if not a.snapshots:
            if a.pangloss:
                a.snapshots = tmp
                for l in langs:
                    project = os.path.join(a.repo, 'grammars', l, 'project', l + '.fwdata')
                    subprocess.run([a.pangloss, 'import', project, '--out', os.path.join(tmp, l + '.json')],
                                   check=True, capture_output=True)
            else:
                a.snapshots = os.path.join(a.repo, 'site', 'snapshots')
        missing = [l for l in langs if not os.path.exists(os.path.join(a.snapshots, l + '.json'))]
        if missing:
            p.error(f"no snapshot for {' '.join(missing)} in {a.snapshots}: pass --pangloss or --snapshots")
        res = {l: measure(l, a) for l in langs}
    print('| criterion | tab | level | ' + ' | '.join(langs) + ' |')
    print('|' + '---|' * (len(langs) + 3))
    for key, tab, level, text in CRITERIA:
        print(f'| {text} | {tab} | {level} | ' + ' | '.join(short(res[l][key]) for l in langs) + ' |')
    if a.json:
        with open(a.json, 'w', encoding='utf-8') as f:
            json.dump({'criteria': [dict(zip(('key', 'tab', 'level', 'text'), c)) for c in CRITERIA], 'grammars': res},
                      f, ensure_ascii=False, indent=1)
    if a.check:
        failed = [l for l in langs if res[l][a.check]['ok'] is not True]
        print(f"check {a.check}: {'FAIL ' + ' '.join(failed) if failed else 'pass'}")
        raise SystemExit(1 if failed else 0)


if __name__ == '__main__':
    main()
