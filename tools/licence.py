"""Licence rule for sample grammars.

Outgoing licence is decided only by sources with use: copied.
  permissive only          -> CC-BY-4.0
  any BY-SA copied         -> CC-BY-SA-4.0
  any GPL copied           -> GPL-3.0-only (wins over BY-SA)
  any NC, restricted,
  unknown or unrecognised  -> fail
Consulted sources never affect the outgoing licence.
"""
import re

PERMISSIVE = {
    "CC0-1.0", "CC-BY-4.0", "CC-BY-3.0", "MIT", "Apache-2.0", "BSD-2-Clause",
    "BSD-3-Clause", "ISC", "Unlicense", "NLOD-2.0", "LicenseRef-PublicDomain",
}
BY_SA = {"CC-BY-SA-4.0", "CC-BY-SA-3.0"}
GPL = {"GPL-3.0-only", "GPL-3.0-or-later", "AGPL-3.0-only", "AGPL-3.0-or-later"}

CC_BY_4 = "CC-BY-4.0"
CC_BY_SA_4 = "CC-BY-SA-4.0"
GPL_3 = "GPL-3.0-only"

DISPLAY = {CC_BY_4: "CC BY 4.0", CC_BY_SA_4: "CC BY-SA 4.0", GPL_3: "GPL-3.0"}


class LicenceError(Exception):
    pass


def classify(spdx):
    if spdx in PERMISSIVE:
        return "permissive"
    if spdx in BY_SA:
        return "by-sa"
    if spdx in GPL:
        return "gpl"
    if re.search(r"(^|-)NC(-|$)", spdx):
        return "nc"
    return "restricted"  # LicenseRef-Restricted, LicenseRef-Unknown, anything unrecognised


def outgoing_licence(sources):
    """Return the required outgoing SPDX id, or raise LicenceError naming each blocker."""
    kinds = set()
    bad = []
    for s in sources:
        if s["use"] != "copied":
            continue
        kind = classify(s["licence"])
        if kind in ("nc", "restricted"):
            bad.append(f"{s['name']} ({s['licence']}, {kind})")
        kinds.add(kind)
    if bad:
        raise LicenceError("copied sources that may not be copied: " + "; ".join(bad))
    if "gpl" in kinds:
        return GPL_3
    if "by-sa" in kinds:
        return CC_BY_SA_4
    return CC_BY_4
