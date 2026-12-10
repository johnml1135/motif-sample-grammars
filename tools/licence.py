"""Licence rule for sample grammars.

Outgoing licence is decided only by sources with use: copied.
  permissive only          -> CC-BY-4.0
  any BY-SA copied         -> CC-BY-SA-4.0
  any GPL copied           -> GPL-3.0-only (wins over BY-SA)
  any NC, restricted,
  unknown or unrecognised  -> fail
Consulted sources never affect the outgoing licence.

Fail-closed: AGPL, GPL-2.0-only, LGPL, GFDL and any id not listed below fail
(no sound one-way path to the outgoing licences). CC-BY-SA-3.0 alone gives
CC-BY-SA-4.0, but CC-BY-SA-3.0 together with a GPL source fails: only
CC-BY-SA-4.0 is one-way compatible into GPL-3.0. GPL-2.0-or-later may be
relicensed to GPL-3.0. SPDX ids are matched exactly (case and whitespace).
"""
import re

PERMISSIVE = {
    "CC0-1.0", "CC-BY-4.0", "CC-BY-3.0", "MIT", "Apache-2.0", "BSD-2-Clause",
    "BSD-3-Clause", "ISC", "Unlicense", "LicenseRef-PublicDomain",
    "NLOD-2.0",  # pending owner confirmation (the sme lane uses it)
}
BY_SA_4 = {"CC-BY-SA-4.0"}
BY_SA_3 = {"CC-BY-SA-3.0"}
BY_SA = BY_SA_4 | BY_SA_3
GPL = {"GPL-3.0-only", "GPL-3.0-or-later", "GPL-2.0-or-later"}
UNSUPPORTED = {  # recognised but fail closed
    "GPL-2.0-only", "AGPL-3.0-only", "AGPL-3.0-or-later", "LGPL-2.1-only",
    "LGPL-2.1-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later", "GFDL-1.3-only",
    "GFDL-1.3-or-later",
}

CC_BY_4 = "CC-BY-4.0"
CC_BY_SA_4 = "CC-BY-SA-4.0"
GPL_3 = "GPL-3.0-only"

DISPLAY = {CC_BY_4: "CC BY 4.0", CC_BY_SA_4: "CC BY-SA 4.0", GPL_3: "GPL-3.0"}


class LicenceError(Exception):
    pass


def classify(spdx):
    if spdx in PERMISSIVE:
        return "permissive"
    if spdx in BY_SA_4:
        return "by-sa"
    if spdx in BY_SA_3:
        return "by-sa-3"
    if spdx in GPL:
        return "gpl"
    if spdx in UNSUPPORTED or re.match(r"(A|L)?GPL|GFDL", spdx):
        return "unsupported"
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
        if kind in ("nc", "restricted", "unsupported"):
            bad.append(f"{s['name']} ({s['licence']}, {kind})")
        kinds.add(kind)
    if bad:
        raise LicenceError("copied sources that may not be copied: " + "; ".join(bad))
    if "gpl" in kinds:
        if "by-sa-3" in kinds:
            raise LicenceError("CC-BY-SA-3.0 copied together with GPL: no one-way path to GPL-3.0")
        return GPL_3
    if kinds & {"by-sa", "by-sa-3"}:
        return CC_BY_SA_4
    return CC_BY_4
