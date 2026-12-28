#!/usr/bin/env python3
"""Zip one grammar's FieldWorks project so that unzipping it into the FieldWorks Projects folder
gives <lang>/<lang>.fwdata. The same files give the same bytes. Standard library only.

  project_zip.py <grammar directory> <out.zip>
"""
import sys
import zipfile
from pathlib import Path


def entries(gdir):
    """(name in the zip, file): the project's own files and what says where they came from."""
    project = gdir / "project"
    files = [(p.relative_to(project), p) for p in
             [project / f"{gdir.name}.fwdata",
              *(project / "WritingSystemStore").rglob("*"),
              *(project / "SharedSettings").rglob("*")] if p.is_file()]
    files += [(Path(n), gdir / n) for n in ("LICENSE", "README.md", "SOURCES.yaml") if (gdir / n).is_file()]
    return sorted((f"{gdir.name}/{name.as_posix()}", path) for name, path in files)


def build(gdir, zpath):
    gdir = Path(gdir).resolve()
    if not (gdir / "project" / f"{gdir.name}.fwdata").is_file():
        raise ValueError(f"no project/{gdir.name}.fwdata in {gdir}")
    with zipfile.ZipFile(zpath, "w") as z:
        for name, path in entries(gdir):
            # The same fixed time and mode as tools/release.py.
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o644 << 16
            z.writestr(info, path.read_bytes())


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
