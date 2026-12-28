"""Every FieldWorks Text in a published project is listed in SOURCES.yaml."""
import json

import pytest
import yaml

from test_tools import check, make_grammar

STORY = "0f000000-0000-0000-0000-000000000001"
NOTES = "0f000000-0000-0000-0000-000000000002"
ABSENT = "0f000000-0000-0000-0000-000000000003"
HELD = {"id": "heldout-xx-news", "group": "heldout", "title": "Xx news: two articles", "url": "https://news.example/",
        "texts": [{"title": "An article", "url": "https://news.example/an-article"}]}


def record(guid, title, cls="Text"):
    return (f'<rt class="{cls}" guid="{guid}">\n<Contents>\n<objsur guid="{ABSENT}" t="o" />\n</Contents>\n'
            f'<Name>\n<AUni ws="xx">{title}</AUni>\n</Name>\n</rt>\n')


def row(guid=STORY, title="Story &amp; song", purpose="read", source="s0"):
    r = {"guid": guid, "title": title.replace("&amp;", "&"), "purpose": purpose}
    return r if source is None else {**r, "source": source}


NOTES_ROW = row(NOTES, "Notes", "evidence", None)


def errors(tmp_path, monkeypatch, texts, records=None, url="https://x.org"):
    """The errors of a grammar whose project holds `records` and whose SOURCES.yaml lists `texts`."""
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied"), ("CC-BY-4.0", "consulted")], "CC-BY-4.0")
    data = yaml.safe_load((g / "SOURCES.yaml").read_text())
    data["sources"][0]["url"] = url
    if texts is not None:
        data["texts"] = texts
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    (tmp_path / "quality").mkdir()
    (tmp_path / "quality/corpora.json").write_text(json.dumps({"corpora": [HELD]}))
    if records is None:
        records = record(STORY, "Story &amp; song") + record(NOTES, "Notes")
    (g / "project/xx.fwdata").write_text(
        "<languageproject>\n<Uni>&lt;x&gt;</Uni>\n<ParserParameters>\n<Uni>&lt;ActiveParser&gt;HC&lt;/ActiveParser&gt;"
        "</Uni>\n</ParserParameters>\n" + records + "</languageproject>\n", encoding="utf-8")
    return check.check_grammar(g, write=True)


def test_listed_texts_pass(tmp_path, monkeypatch):
    assert errors(tmp_path, monkeypatch, [row(), NOTES_ROW]) == []


def test_no_texts_and_no_field_pass(tmp_path, monkeypatch):
    assert errors(tmp_path, monkeypatch, None, record(ABSENT, "Guide section", cls="StText")) == []


@pytest.mark.parametrize("texts, wanted", [
    ([NOTES_ROW], "is in the project and not listed"),
    ([row(), NOTES_ROW, row(ABSENT, "Gone", "evidence", None)], "is not in the project"),
    ([row(source=None), NOTES_ROW], "has purpose read"),
    ([row(source="s1"), NOTES_ROW], "has purpose read"),
    ([row(), {**NOTES_ROW, "source": "nobody"}], "names no entry"),
    ([row(), NOTES_ROW, NOTES_ROW], "is listed twice"),
    ([row(title="Another name"), NOTES_ROW], "the project calls it 'Story & song'"),
])
def test_one_wrong_row_is_one_error(tmp_path, monkeypatch, texts, wanted):
    [error] = errors(tmp_path, monkeypatch, texts)
    assert wanted in error and ABSENT not in error.replace(f"({ABSENT}) is not", "")


def test_unknown_purpose_fails_the_schema(tmp_path, monkeypatch):
    [error] = errors(tmp_path, monkeypatch, [row(purpose="show"), NOTES_ROW])
    assert "schema" in error


@pytest.mark.parametrize("title, url", [
    ("HELDOUT-XX-NEWS", "https://x.org"),
    ("xx News: Two Articles", "https://x.org"),
    ("Story", "http://news.example"),
    ("Story", "https://news.example/an-article/"),
])
def test_a_held_out_set_cannot_be_read(tmp_path, monkeypatch, title, url):
    [error] = errors(tmp_path, monkeypatch, [row(title=title)], record(STORY, title), url)
    assert "held-out set heldout-xx-news" in error and "unseen" in error
