"""Automated answer-list checks for every prompt (audit stage A).

  DIGLY_EXPORT=1 npx vitest run tests/export-prompts.test.ts
  python scripts/audit/checks.py

Reads data/audit/prompts.json and the answer files, writes
data/audit/report.json (per prompt) and data/audit/findings.csv (one row per
finding). Nothing here changes a list: findings feed the review proposals.
"""

import csv
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

from wordfreq import zipf_frequency

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "audit"

MIN_CORE = {1: 60, 2: 80, 3: 100}

# Old or outdated names that should be aliases, never the main answer. Old
# names still count (they're aliases); this only flags them as the main name.
RENAMED = {
    "swaziland": "Eswatini", "burma": "Myanmar", "ceylon": "Sri Lanka", "zaire": "Democratic Republic of the Congo",
    "east pakistan": "Bangladesh", "siam": "Thailand", "persia": "Iran", "rhodesia": "Zimbabwe", "kampuchea": "Cambodia",
    "dahomey": "Benin", "upper volta": "Burkina Faso", "bechuanaland": "Botswana", "basutoland": "Lesotho",
    "macedonia": "North Macedonia", "turkey": "Türkiye", "bombay": "Mumbai", "calcutta": "Kolkata", "madras": "Chennai",
    "peking": "Beijing", "canton": "Guangzhou", "saigon": "Ho Chi Minh City", "rangoon": "Yangon", "kiev": "Kyiv",
    "cleveland indians": "Cleveland Guardians", "indians": "Guardians", "washington redskins": "Washington Commanders",
    "redskins": "Commanders", "washington football team": "Washington Commanders", "oakland athletics": "Athletics",
    "los angeles angels of anaheim": "Los Angeles Angels", "anaheim angels": "Los Angeles Angels",
    "tampa bay devil rays": "Tampa Bay Rays", "florida marlins": "Miami Marlins", "new jersey nets": "Brooklyn Nets",
    "seattle supersonics": "Oklahoma City Thunder", "phoenix coyotes": "Utah Mammoth", "arizona coyotes": "Utah Mammoth",
    "utah hockey club": "Utah Mammoth", "brontosaurus excelsus": "Brontosaurus",
}
# Terms widely considered slurs or outdated for peoples and groups. Flagged for
# a look; the policy is still to accept them as aliases of the current name.
OUTDATED_TERMS = ["eskimo", "gypsy", "gypsies", "red indian", "bushmen", "hottentot", "lapp", "oriental", "negro", "redskin", "squaw", "mongoloid"]

FOLD = str.maketrans({"ð": "d", "þ": "th", "æ": "ae", "ø": "o", "ß": "ss", "œ": "oe", "ł": "l", "đ": "d", "ı": "i"})


def fold(text):
    t = text.lower().translate(FOLD)
    t = unicodedata.normalize("NFKD", t)
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    t = re.sub(r"^(the|a|an) ", "", t.strip())
    t = re.sub(r"\s+", " ", t).strip()
    return " ".join(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in t.split())


def key(text):
    return fold(text).replace(" ", "")


def lev1(a, b):
    """True when a and b differ by exactly one edit."""
    if a == b or abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        return len(diff) == 1 or (len(diff) == 2 and diff[1] == diff[0] + 1 and a[diff[0]] == b[diff[1]] and a[diff[1]] == b[diff[0]])
    if len(a) > len(b):
        a, b = b, a
    i = 0
    while i < len(a) and a[i] == b[i]:
        i += 1
    return a[i:] == b[i + 1 :]


def word_typos(name):
    """Words that look like a misspelling of a common English word."""
    out = []
    for w in re.findall(r"[A-Za-z]{6,}", name):
        lw = w.lower()
        if zipf_frequency(lw, "en") >= 2.2:
            continue
        # try one-letter changes for a much more common word
        letters = "abcdefghijklmnopqrstuvwxyz"
        best = None
        cands = set()
        for i in range(len(lw) + 1):
            for c in letters:
                cands.add(lw[:i] + c + lw[i:])
            if i < len(lw):
                cands.add(lw[:i] + lw[i + 1 :])
                for c in letters:
                    cands.add(lw[:i] + c + lw[i + 1 :])
        for c in cands:
            z = zipf_frequency(c, "en")
            if z >= 3.3 and (best is None or z > best[1]):
                best = (c, z)
        if best:
            out.append((w, best[0]))
    return out


def raw_alias_issues(slug):
    """Aliases in the source file that aren't lowercase and punctuation-free."""
    paths = [ROOT / "data" / "answers" / f"{slug}.txt", ROOT / "data" / "vault" / f"{slug}.txt", ROOT / "data" / "sources" / f"{slug}.list.txt"]
    bad = []
    for p in paths:
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf8").splitlines():
            if line.startswith("#") or "|" not in line:
                continue
            aliases = line.split("|", 1)[1].split("=", 1)[0]
            for a in aliases.split(","):
                a = a.strip()
                if a and (a != a.lower() or re.search(r"[^\w\s\-]", a)):
                    bad.append(a)
    return bad


def check(p):
    f = []

    def add(check, severity, item, note, fix=""):
        f.append({"slug": p["slug"], "check": check, "severity": severity, "item": item, "note": note, "fix": fix})

    answers = p["answers"]
    core = [a for a in answers if not a["deep"]]

    # duplicates: the same thing under two spellings
    by = defaultdict(list)
    for a in answers:
        by[key(a["name"])].append(a["name"])
    for k, names in by.items():
        if len(names) > 1:
            add("duplicate", "high", " / ".join(names), "Same name after accents, case and plurals are ignored", "merge")
    owner = {}
    for a in answers:
        for form in [a["name"], *a["aliases"]]:
            k = key(form)
            if k in owner and owner[k] != a["name"]:
                add("alias collision", "high", f"{form} ({a['name']} and {owner[k]})", "One spelling counts for two answers", "merge or drop the alias")
            owner.setdefault(k, a["name"])
    keys = sorted({key(a["name"]): a["name"] for a in answers}.items())
    near = 0
    for i in range(len(keys)):
        for j in range(i + 1, min(i + 40, len(keys))):
            a, b = keys[i][0], keys[j][0]
            if len(a) >= 7 and lev1(a, b) and not (a.rstrip("0123456789") != a or b.rstrip("0123456789") != b):
                near += 1
                if near <= 25:
                    add("possible duplicate", "low", f"{keys[i][1]} / {keys[j][1]}", "One letter apart: a typo or a real pair?", "check")

    # spelling
    for a in answers:
        for w, better in word_typos(a["name"]):
            add("spelling", "medium", a["name"], f"\"{w}\" looks like \"{better}\"", "check spelling")
    bad = raw_alias_issues(p["slug"])
    if bad:
        add("alias format", "low", ", ".join(bad[:8]) + (" ..." if len(bad) > 8 else ""), f"{len(bad)} aliases have capitals or punctuation in the file", "lowercase, no punctuation")

    # old names as the main answer, outdated terms
    for a in answers:
        k = fold(a["name"])
        if k in RENAMED:
            add("outdated name", "high", a["name"], f"Now {RENAMED[k]}: make that the main answer, keep this as an alias", "rename")
        for t in OUTDATED_TERMS:
            if re.search(rf"\b{t}\b", " ".join([a["name"], *a["aliases"]]).lower()):
                add("outdated term", "medium", a["name"], f"Contains \"{t}\"", "current name as main answer, old one as alias")

    # tiers
    for a in core:
        if a["tier"] == "copper" and zipf_frequency(a["name"].lower(), "en") < 1.5 and len(a["name"]) > 4:
            add("tier", "medium", a["name"], "Bronze, but the name is rare in English text", "check it's a first-thought answer")
    plat = [a for a in answers if a["tier"] == "platinum"]
    if plat and zipf_frequency(plat[0]["name"].lower(), "en") > 4.0:
        add("platinum", "medium", plat[0]["name"], "Platinum is a common word; is it really the hardest?", "hand-pick a Platinum")
    if not any(a["curated"] >= 99.99 and not a["deep"] for a in answers):
        add("platinum", "low", plat[0]["name"] if plat else "", "No hand-picked Platinum yet", "hand-pick a Platinum")

    # size and level
    need = MIN_CORE[p["level"]]
    if len(core) < need:
        add("size", "medium", f"{len(core)} core answers", f"Level {p['level']} wants at least {need}", "widen or merge")
    if len(core) > 400:
        add("size", "medium", f"{len(core)} core answers", "Core this long puts obscure answers in Bronze and Gold", "cap the core, move the rest to the deep tail")

    # rules that name things which then appear in the list
    for rule in p["rules"]:
        m = re.search(r"([A-Z]?[a-z][\w ,'-]+?) (?:don't|do not|doesn't|does not) count", rule)
        if not m:
            continue
        for word in re.split(r",| or | and ", m.group(1)):
            word = word.strip().lower()
            word = re.sub(r"^(like|the|a|an|such as|other)\s+", "", word)
            if len(word) < 4:
                continue
            hits = [a["name"] for a in answers if fold(word) and re.search(rf"\b{re.escape(fold(word))}\b", fold(a["name"]))]
            if hits:
                add("rule conflict", "high", ", ".join(hits[:6]), f"Rule says: {rule}", "remove, or change the rule")
    return f


def main():
    prompts = json.loads((OUT / "prompts.json").read_text(encoding="utf8"))
    findings = []
    for p in prompts:
        findings += check(p)

    # overlap between prompts (the guide's 25% warning)
    sets = {p["slug"]: {key(a["name"]) for a in p["answers"]} for p in prompts}
    names = {p["slug"]: p["title"] for p in prompts}
    slugs = list(sets)
    for i, a in enumerate(slugs):
        for b in slugs[i + 1 :]:
            shared = sets[a] & sets[b]
            if not shared:
                continue
            share = len(shared) / min(len(sets[a]), len(sets[b]))
            if share > 0.25:
                small = a if len(sets[a]) <= len(sets[b]) else b
                findings.append({"slug": small, "check": "overlap", "severity": "low", "item": f"{names[a]} / {names[b]}", "note": f"{len(shared)} shared answers ({share:.0%} of the smaller list)", "fix": "fine on different days; check rules"})
    # fruits and vegetables can't both claim one answer
    exclusive = [("fruits", "vegetables")]
    for a, b in exclusive:
        both = sets.get(a, set()) & sets.get(b, set())
        if both:
            findings.append({"slug": a, "check": "rule conflict", "severity": "high", "item": ", ".join(sorted(both)[:12]), "note": f"Counted as both {names[a]} and {names[b]}", "fix": "decide one home per answer"})

    per = defaultdict(lambda: defaultdict(int))
    for f in findings:
        per[f["slug"]][f["check"]] += 1
    report = [{"slug": p["slug"], "title": p["title"], "level": p["level"], "where": p["where"], "answers": len(p["answers"]), "core": sum(1 for a in p["answers"] if not a["deep"]), "counts": dict(per[p["slug"]]), "high": sum(1 for f in findings if f["slug"] == p["slug"] and f["severity"] == "high")} for p in prompts]
    (OUT / "report.json").write_text(json.dumps({"prompts": report, "findings": findings}, indent=1), encoding="utf8")
    with open(OUT / "findings.csv", "w", newline="", encoding="utf8") as fh:
        w = csv.DictWriter(fh, fieldnames=["slug", "check", "severity", "item", "note", "fix"])
        w.writeheader()
        w.writerows(findings)
    by_check = defaultdict(int)
    for f in findings:
        by_check[f["check"]] += 1
    print(f"{len(prompts)} prompts, {len(findings)} findings:", dict(by_check))


if __name__ == "__main__":
    sys.exit(main())
