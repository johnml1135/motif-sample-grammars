"""Build release assets for a tag <lang>-v<semver>.
Usage: release.py <tag> <outdir>
Writes <lang>-v<semver>.zip (grammars/<lang>/ with deterministic timestamps)
and <lang>-v<semver>.zip.sha256 (sha256sum format). Runs the checks first."""
import hashlib
import re
import sys
import zipfile
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).parent))
from check import EXAMPLE_MARKER, ROOT, check_grammar  # noqa: E402

TAG = re.compile(r"^(?P<lang>[a-z0-9_]+(?:-[a-z0-9_]+)*)-v(?P<ver>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$")


def parse_tag(tag):
    m = TAG.match(tag)
    if not m:
        raise ValueError(f"tag {tag!r} is not <lang>-v<semver>")
    return m["lang"], m["ver"]


def build(tag, outdir, allow_example=False):
    lang, _ = parse_tag(tag)
    gdir = ROOT / "grammars" / lang
    if not gdir.is_dir():
        raise ValueError(f"no grammars/{lang}/ for tag {tag}")
    if (gdir / EXAMPLE_MARKER).exists() and not allow_example:
        raise ValueError(f"grammars/{lang} is an example placeholder and cannot be released")
    sp = gdir / "SOURCES.yaml"
    if sp.is_file():
        data = yaml.safe_load(sp.read_text(encoding="utf-8")) or {}
        if data.get("published", True) is False:
            raise ValueError(f"grammars/{lang} has published: false and cannot be released")
        if data.get("outgoing_licence") == "unknown":
            raise ValueError(f"grammars/{lang} has outgoing_licence: unknown and cannot be released")
    errs = check_grammar(gdir)
    if errs:
        raise ValueError("; ".join(errs))
    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    zpath = outdir / f"{tag}.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(p for p in gdir.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(f"{lang}/{f.relative_to(gdir).as_posix()}", (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, f.read_bytes())
    digest = hashlib.sha256(zpath.read_bytes()).hexdigest()
    (outdir / f"{tag}.zip.sha256").write_text(f"{digest}  {zpath.name}\n")
    return zpath, digest


if __name__ == "__main__":
    try:
        # --allow-example is for the workflow's dry run only, never a real release
        z, d = build(sys.argv[1], sys.argv[2], "--allow-example" in sys.argv)
    except ValueError as e:
        print("FAIL", e)
        sys.exit(1)
    print(z, d)
