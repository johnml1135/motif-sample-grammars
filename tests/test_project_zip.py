"""tools/project_zip.py on an invented grammar."""
import os
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import project_zip  # noqa: E402


def invented(root):
    gdir = root / "xx"
    for name in ("project/xx.fwdata", "project/WritingSystemStore/xx.ldml", "project/WritingSystemStore/3/xx.ldml",
                 "project/SharedSettings/a.plsx", "project/xx.fwdata.lock", "guide/guide-xx.fwmd",
                 "LICENSE", "README.md", "SOURCES.yaml"):
        (gdir / name).parent.mkdir(parents=True, exist_ok=True)
        (gdir / name).write_text(name)
    return gdir


def test_the_zip_is_a_project_folder_and_the_same_every_time(tmp_path):
    gdir = invented(tmp_path)
    project_zip.build(gdir, tmp_path / "a.zip")
    os.utime(gdir / "project" / "xx.fwdata", (0, 0))
    project_zip.build(gdir, tmp_path / "b.zip")
    assert (tmp_path / "a.zip").read_bytes() == (tmp_path / "b.zip").read_bytes()
    with zipfile.ZipFile(tmp_path / "a.zip") as z:
        assert z.namelist() == [
            "xx/LICENSE", "xx/README.md", "xx/SOURCES.yaml", "xx/SharedSettings/a.plsx",
            "xx/WritingSystemStore/3/xx.ldml", "xx/WritingSystemStore/xx.ldml", "xx/xx.fwdata"]
        assert z.read("xx/xx.fwdata") == b"project/xx.fwdata"
