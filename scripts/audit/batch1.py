"""Batch 1 of the answer audit: writes data/review/<slug>.json for the Review tab.

  DIGLY_EXPORT=1 npx vitest run tests/export-prompts.test.ts
  python scripts/audit/batch1.py && python scripts/audit/build_review.py

Every change here is a proposal: nothing reaches players until an admin
approves and publishes it. Sources are links for the reviewer to check; the
summary of each set says which checks are finished and which still need a
second source.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from checks import key  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
P = {p["slug"]: p for p in json.loads((ROOT / "data" / "audit" / "prompts.json").read_text(encoding="utf8"))}
REPORT = json.loads((ROOT / "data" / "audit" / "report.json").read_text(encoding="utf8"))
DATE = "2026-11-19"
WP = "https://en.wikipedia.org/wiki/"


def wp(title):
    return {"label": f"Wikipedia: {title.replace('_', ' ')}", "url": WP + title.replace(" ", "_")}


def find(slug, name):
    k = key(name)
    answers = P[slug]["answers"]
    # a main name wins over another answer's alias (Iðunn vs Idun's alias "idunn")
    return next((a for a in answers if a["name"] == name), None) or next((a for a in answers if key(a["name"]) == k), None) or next((a for a in answers if any(key(x) == k for x in a["aliases"])), None)


def has(slug, name):
    return find(slug, name) is not None


def alias_form(text):
    return text.lower().replace("'", "").replace(".", "").replace("’", "").strip()


class Set:
    def __init__(self, slug, summary):
        self.slug = slug
        self.p = P[slug]
        self.summary = summary
        self.changes = []
        self.findings = []
        self.accept = []
        self.reject = []
        self.n = 0
        self.removed = set()
        self.renamed = {}  # key of an old main name -> the name it ends up as
        self.added = {}
        self.merged = {}  # dropped name -> the answer it now counts as

    def change(self, kind, title, why, check, edits=(), sources=(), safe=False, rule=None, retier=None, reject=None):
        self.n += 1
        c = {"id": f"{self.slug}-{self.n:03d}", "kind": kind, "title": title, "why": why, "check": check, "sources": list(sources), "edits": list(edits)}
        if reject:
            c["reject"] = list(reject)
        if safe:
            c["safe"] = True
        if rule:
            c["rule"] = rule
        if retier:
            c["retier"] = retier
        self.changes.append(c)
        return c

    def finding(self, check, result, note):
        self.findings.append({"check": check, "result": result, "note": note})

    # ---- edit helpers: all names must exist in the current list ----
    def a(self, name):
        hit = find(self.slug, name)
        assert hit, f"{self.slug}: no answer {name!r}"
        return hit

    def remove(self, name, why, check="category", sources=(), safe=False, title=None):
        hit = self.a(name)
        self.removed.add(hit["name"])
        return self.change("remove", title or f"Remove {hit['name']}", why, check, [{"action": "remove", "name": hit["name"]}], sources, safe)

    def merge(self, keep, drop, why, extra=(), check="duplicate", sources=(), safe=True, new_name=None):
        k, d = self.a(keep), self.a(drop)
        assert k is not d, f"{self.slug}: {keep} and {drop} are already one answer"
        name = new_name or k["name"]
        aliases = list(dict.fromkeys([*k["aliases"], *(alias_form(x) for x in [d["name"], *d["aliases"]]), *(alias_form(x) for x in extra), *([alias_form(k["name"])] if new_name else [])]))
        aliases = [x for x in aliases if key(x) != key(name)]
        self.removed.add(d["name"])
        self.merged[d["name"]] = name
        edits = [{"action": "remove", "name": d["name"]}]
        if new_name:
            edits.append({"action": "remove", "name": k["name"]})
            self.renamed[key(k["name"])] = new_name
        edits.append(self._add(name, aliases, k))
        return self.change("merge", f"{d['name']} counts as {name}", why, check, edits, sources, safe)

    def rename(self, old, new, why, extra=(), check="name", sources=(), safe=False):
        o = self.a(old)
        aliases = list(dict.fromkeys([*o["aliases"], alias_form(o["name"]), *(alias_form(x) for x in extra)]))
        aliases = [x for x in aliases if key(x) != key(new)]
        edits = [{"action": "remove", "name": o["name"]}, self._add(new, aliases, o)]
        self.renamed[key(o["name"])] = new
        return self.change("rename", f"{o['name']} becomes {new}", why, check, edits, sources, safe)

    def aliases(self, name, add=(), drop=(), why="", check="aliases", safe=True):
        o = self.a(name)
        keep = [x for x in o["aliases"] if x not in drop]
        al = list(dict.fromkeys([*keep, *(alias_form(x) for x in add)]))
        title = f"{o['name']}: " + "; ".join(([f"also accept {', '.join(add)}"] if add else []) + ([f"drop {', '.join(drop)}"] if drop else []))
        return self.change("alias", title, why, check, [self._add(o["name"], al, o)], [], safe)

    def add(self, name, why, aliases=(), rating=75, deep=False, check="missing answer", sources=()):
        assert not has(self.slug, name), f"{self.slug}: {name} already there"
        e = {"action": "add", "name": name, "aliases": [alias_form(x) for x in aliases]}
        if deep:
            e["deep"] = True
        else:
            e["rating"] = rating
        self.added[key(name)] = name
        return self.change("add", f"Add {name}", why, check, [e], sources)

    def never(self, words, why, rule=None):
        for w in words:
            assert not any(key(a["name"]) == key(w) for a in self.p["answers"] if a["name"] not in self.removed), f"{self.slug}: {w} is an answer"
        return self.change("rule", f"Close misses never count: {', '.join(words)}", why, "close misses", rule={"before": [], "after": [rule]} if rule else None, reject=words)

    def add_many(self, names, title, why, check="missing answer", sources=()):
        edits = []
        for n in names:
            assert not has(self.slug, n), f"{self.slug}: {n} already there"
            edits.append({"action": "add", "name": n, "aliases": [], "deep": True})
            self.added[key(n)] = n
        return self.change("add", title, why, check, edits, sources)

    def _add(self, name, aliases, like):
        e = {"action": "add", "name": name, "aliases": aliases}
        if like.get("deep"):
            e["deep"] = True
        else:
            e["rating"] = max(1, min(100, round(like["curated"])))
        return e

    def retier(self, core, platinum, why, check="tiers"):
        names, missing = [], []
        def final(n):
            if key(n) in self.added:
                return self.added[key(n)]
            for v in self.renamed.values():
                if key(v) == key(n):
                    return v
            hit = find(self.slug, n)
            if hit and hit["name"] in self.merged:
                return self.merged[hit["name"]]
            if not hit or hit["name"] in self.removed:
                return None
            return self.renamed.get(key(hit["name"]), hit["name"])

        for n in core:
            f = final(n)
            if f is None:
                missing.append(n)
            elif f not in names:
                names.append(f)
        plat = final(platinum)
        assert plat, f"{self.slug}: no platinum {platinum!r}"
        if missing:
            print(f"  {self.slug}: core names not in the list, skipped: {missing}")
        names = [n for n in names if key(n) != key(plat)]
        total = len(self.p["answers"]) - len(self.removed) + len(self.added)
        return self.change(
            "tier",
            f"New core of {len(names)} answers sets the tiers; the other {total - len(names) - 1} become deep cuts",
            why,
            check,
            [],
            [],
            False,
            None,
            {"core": names, "platinum": plat},
        )

    def write(self):
        out = {
            "slug": self.slug,
            "title": self.p["title"],
            "audited": DATE,
            "summary": self.summary,
            "findings": self.findings,
            "tests": {"accept": self.accept, "reject": self.reject},
            "changes": self.changes,
        }
        dst = ROOT / "data" / "review" / f"{self.slug}.json"
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf8")
        print(f"{self.slug}: {len(self.changes)} changes")


def mlb():
    s = Set("mlb-teams", "Checked against MLB's own team list. Three teams were listed under old names, one short spelling counted for two teams, and the tiers had the Diamondbacks as Platinum. This prompt leaves the rotation on day 34, when the merged teams prompt starts.")
    src = [{"label": "MLB.com: Teams", "url": "https://www.mlb.com/team"}]
    s.rename("Cleveland Indians", "Cleveland Guardians", "The team has been the Guardians since the 2022 season. Indians still counts, as the old name.", extra=["guardians", "indians"], sources=src + [wp("Cleveland_Guardians")])
    s.rename("Oakland Athletics", "Athletics", "The club left Oakland after 2024 and now goes by Athletics. Oakland Athletics and A's still count.", extra=["oakland athletics", "oakland as", "as", "sacramento athletics", "las vegas athletics"], sources=src + [wp("Athletics_(baseball)")])
    s.rename("Los Angeles Angels of Anaheim", "Los Angeles Angels", "The club dropped \"of Anaheim\" in 2016 (MLB.com's team page still shows the long name). Every old form still counts.", extra=["angels", "la angels", "anaheim angels", "california angels"], sources=src + [wp("Los_Angeles_Angels")])
    s.aliases("Boston Red Sox", add=["red sox"], drop=["sox"], why="\"Sox\" alone matched only Boston, so a player meaning the White Sox got the Red Sox.", check="alias collision")
    s.aliases("Chicago White Sox", add=["white sox"], why="White Sox had no short form, unlike every other team.", check="missing answer")
    s.aliases("Toronto Blue Jays", add=["blue jays"], why="Only \"jays\" was there.", check="missing answer")
    for team, old in [
        ("Washington Nationals", ["expos", "montreal expos"]),
        ("Milwaukee Brewers", ["seattle pilots"]),
        ("Los Angeles Dodgers", ["brooklyn dodgers"]),
        ("San Francisco Giants", ["new york giants"]),
        ("Baltimore Orioles", ["st louis browns"]),
        ("Houston Astros", ["houston colt 45s", "colt 45s"]),
        ("Tampa Bay Rays", ["devil rays", "tampa bay devil rays"]),
        ("Miami Marlins", ["florida marlins"]),
        ("Atlanta Braves", ["milwaukee braves", "boston braves"]),
    ]:
        s.aliases(team, add=old, why="Old name of the same club. Old names count, like Indians for the Guardians.", check="old names")
    s.change("rule", "Say old names count", "Old club names are now accepted, so the rule should say so.", "rules", rule={"before": ["Current MLB teams. The nickname alone is enough."], "after": ["Current MLB teams. The nickname alone is enough.", "Old names like Indians or Expos count for the team they became."]})
    s.never(["sox"], "\"Sox\" could be either Sox team, so it doesn't count and isn't guessed.")
    s.retier(
        ["Yankees", "Boston Red Sox", "Dodgers", "Cubs", "Giants", "Cardinals", "Mets", "Braves", "Chicago White Sox", "Phillies", "Tigers", "Astros", "Rangers", "Mariners", "Cleveland Indians", "Los Angeles Angels of Anaheim", "Oakland Athletics", "Pirates", "Reds", "Orioles", "Twins", "Royals", "Padres", "Brewers", "Toronto Blue Jays", "Nationals", "Marlins", "Rockies", "Diamondbacks"],
        "Rays",
        "Most-named teams first. With 30 fixed answers there's no truly obscure team, so the Platinum is the team people forget most often in lists like this. Diamondbacks were Platinum before, which made no sense.",
    )
    s.finding("Sourced", "fixed", "All 30 teams match MLB.com's team list, after the three renames.")
    s.finding("Up to date", "fixed", "Guardians, Athletics and Los Angeles Angels are now the main names; old names are aliases.")
    s.finding("Duplicates", "pass", "None.")
    s.finding("Aliases", "fixed", "\"sox\" no longer counts for one team only. Old club names (Expos, Brooklyn Dodgers, Devil Rays) now count, the same way Indians does.")
    s.finding("Size and level", "flag", "30 answers is under the Level 2 minimum of 80. The merged MLB, NBA, NHL or NFL teams prompt replaces this one from day 34.")
    s.accept = ["Yankees", "Red Sox", "Dodgers", "Cubs", "Mets", "Giants", "Braves", "Astros", "Phillies", "Cardinals", "Guardians", "Indians", "Cleveland Indians", "A's", "Oakland Athletics", "Angels", "White Sox", "Blue Jays", "Rays", "Diamondbacks"]
    s.accept += ["Montreal Expos", "Brooklyn Dodgers", "Devil Rays"]
    s.reject = ["Sox", "Raptors", "Patriots", "Lakers", "Maple Leafs"]
    s.write()


def norse():
    s = Set("norse-myth", "Eight gods were in the list twice, once in English and once in Old Norse spelling, so a player could score both. Several continental Germanic and Anglo-Saxon goddesses aren't Norse. Some obscure names sat in Bronze.")
    src = [wp("List_of_Germanic_deities"), wp("Norse_mythology")]
    for keep, drop in [("Hermod", "Hermóðr"), ("Hodr", "Höðr"), ("Hoenir", "Hœnir"), ("Njord", "Njörðr"), ("Vidar", "Viðarr"), ("Gerd", "Gerðr"), ("Idun", "Iðunn"), ("Skadi", "Skaði"), ("Thrud", "Þrúðr")]:
        s.merge(keep, drop, f"Same god: {drop} is the Old Norse spelling of {keep}. One answer, both spellings count.", sources=src)
    for name, who in [("Saxnōt", "an Old Saxon god"), ("Baduhenna", "a Frisian goddess"), ("Hariasa", "a continental Germanic goddess"), ("Sandraudiga", "a continental Germanic goddess"), ("Tanfana", "a continental Germanic goddess"), ("Zisa", "a Swabian goddess"), ("Ēostre", "an Anglo-Saxon goddess"), ("Hretha", "an Anglo-Saxon goddess"), ("Sinthgunt", "a goddess from the Old High German Merseburg charms")]:
        s.remove(name, f"{name} is {who}, known from outside Norse sources. Not Norse mythology.", check="rules", sources=[wp("List_of_Germanic_deities")])
    s.change(
        "rule",
        "Say heroes count",
        "Sigurd and Brunhilde are in the list but the rule only names gods, giants, creatures, realms and treasures.",
        "rules",
        rule={"before": ["Gods, giants, creatures, realms and treasures."], "after": ["Gods, giants, heroes, creatures, realms and treasures from Norse myth.", "Both English and Old Norse spellings count, once."]},
    )
    s.retier(
        ["Odin", "Thor", "Loki", "Valhalla", "Freya", "Asgard", "Ragnarok", "Valkyrie", "Mjolnir", "Yggdrasil", "Frigg", "Fenrir", "Baldr", "Heimdallr", "Tyr", "Hel", "Midgard", "Jormungandr", "Bifrost", "Sleipnir", "Freyr", "Jotunheim", "Ymir", "Niflheim", "Muspelheim", "Helheim", "Alfheim", "Vanaheim", "Svartalfheim", "Jotun", "Aesir", "Vanir", "Norns", "Sif", "Bragi", "Idun", "Njord", "Vidar", "Vali", "Hodr", "Hermod", "Ullr", "Forseti", "Skadi", "Surtr", "Hugin", "Munin", "Gungnir", "Gjallarhorn", "Fafnir", "Sigurd", "Brunhilde", "Mimir", "Kvasir", "Aegir", "Ran", "Nidhogg", "Ratatoskr", "Audhumla", "Urd", "Verdandi", "Skuld", "Einherjar", "Berserker", "Draugr", "Dwarves", "Elves", "Magni", "Modi", "Thrud", "Nanna", "Sigyn", "Angrboda", "Gerd", "Skirnir", "Sol", "Mani", "Nott", "Dagr", "Hati", "Skoll", "Garmr", "Draupnir", "Tanngrisnir", "Utgard-Loki", "Thrym", "Hrungnir", "Ginnungagap", "Andvari", "Brokkr", "Eitri", "Sindri", "Hoenir", "Vili", "Vé", "Eir", "Fulla", "Gefjun", "Nerthus", "Gullveig"],
        "Tanngnjostr",
        "Bronze now holds what people say first (Odin, Thor, Loki, Valhalla). Obscure names like Sága, Vár and Óðr were Bronze before. Minor goddesses known from one line of the Prose Edda become deep cuts. Platinum is Tanngnjóstr, one of Thor's two goats: real and easy to check, but only experts name it.",
    )
    s.finding("Duplicates", "fixed", "9 gods listed twice under English and Old Norse spellings are merged.")
    s.finding("Rules", "fixed", "Continental and Anglo-Saxon deities removed; heroes added to the rule.")
    s.finding("Tiers", "fixed", "Bronze held obscure names; new core below.")
    s.finding("Sourced", "flag", "Names checked against Wikipedia's list of Germanic deities and Norse mythology articles. A second, non-Wikipedia source (the Prose Edda index) is still to do.")
    s.accept = ["Odin", "Thor", "Loki", "Freya", "Frigg", "Baldur", "Heimdall", "Tyr", "Fenrir", "Valhalla", "Asgard", "Midgard", "Yggdrasil", "Ragnarok", "Mjolnir", "Valkyries", "Hel", "Bifrost", "Sleipnir", "Jormungandr"]
    s.reject = ["Zeus", "Anubis", "Beowulf", "Grendel", "Eostre"]
    s.write()


def fruits():
    s = Set("fruits", "The rule allowed botanical fruits but also said vegetables don't count, so tomato and cucumber broke one rule or the other. Several entries were duplicates, a typo or not fruit at all.")
    src = [wp("List_of_culinary_fruits"), wp("Fruit")]
    s.change(
        "rule",
        "One clear rule for fruit that's eaten as a vegetable",
        "Botanically, tomato, cucumber, peppers, eggplant, olive and avocado are fruits. The more trusted source (botany) wins, so they stay, and the rule now says so instead of contradicting itself.",
        "rules",
        sources=src,
        rule={"before": ["Culinary or botanical fruits.", "Nuts and vegetables don't count."], "after": ["Culinary or botanical fruits, so tomato and cucumber count.", "Nuts, grains and plain vegetables like carrot or lettuce don't count."]},
    )
    s.rename("Mandarine", "Mandarin", "Misspelled. Mandarin is the English name; mandarine still counts.", extra=["mandarin orange"], check="spelling", sources=[wp("Mandarin_orange")], safe=True)
    s.merge("Mangosteen", "Purple Mangosteen", "Same fruit.", sources=[wp("Mangosteen")])
    s.remove("Nut", "Not a fruit for this prompt, and the rule says nuts don't count.", check="rules", safe=True)
    s.aliases("Raisin", add=["raisins"], why="Kept: a dried grape is a fruit.", check="rules")
    s.never(["potato"], "The spelling fixer was turning \"potato\" into pitaya, so it counted as Dragon Fruit.")
    s.retier(
        ["Apple", "Banana", "Orange", "Strawberry", "Grape", "Watermelon", "Pineapple", "Mango", "Peach", "Pear", "Cherry", "Blueberry", "Lemon", "Kiwi", "Raspberry", "Lime", "Plum", "Coconut", "Blackberry", "Cantaloupe", "Grapefruit", "Papaya", "Pomegranate", "Apricot", "Avocado", "Tangerine", "Honeydew", "Nectarine", "Cranberry", "Fig", "Clementine", "Tomato", "Dragon Fruit", "Passion Fruit", "Lychee", "Guava", "Date", "Mandarine", "Jackfruit", "Blood Orange", "Persimmon", "Starfruit", "Durian", "Kumquat", "Plantain", "Mulberry", "Currant", "Olive", "Acai", "Rambutan", "Gooseberry", "Mangosteen", "Elderberry", "Pomelo", "Goji Berry", "Quince", "Cucumber", "Bell Pepper", "Satsuma", "Raisin", "Boysenberry", "Huckleberry", "Tamarind", "Prickly Pear", "Yuzu", "Damson", "Eggplant", "Chili Pepper", "Loquat", "Soursop", "Breadfruit", "Longan", "Lingonberry", "Pawpaw", "Bilberry", "Cherimoya", "Jujube", "Calamansi", "Feijoa", "Ackee", "Physalis", "Ugli Fruit", "Buddhas Hand", "Sapodilla", "Marionberry", "Miracle Fruit", "Cloudberry", "Finger Lime", "Kiwano", "Canary Melon", "Tamarillo"],
        "Cupuacu",
        "Bronze is what nearly everyone says first; the rare tropical fruits become deep cuts. Platinum is cupuaçu, a real Amazonian fruit that's easy to check.",
    )
    s.finding("Rules", "fixed", "Rule no longer contradicts itself; botanical fruits like tomato count, and that's written down.")
    s.finding("Spelling", "fixed", "Mandarine renamed Mandarin.")
    s.finding("Duplicates", "fixed", "Purple Mangosteen merged into Mangosteen.")
    s.finding("Missing answers", "pass", "All 20 typical answers count.")
    s.finding("Sourced", "flag", "Fruit names checked against Wikipedia's list of culinary fruits; a second source still to do.")
    s.accept = ["apple", "banana", "orange", "strawberry", "grapes", "watermelon", "pineapple", "mango", "peach", "pear", "cherry", "blueberries", "lemon", "kiwi", "raspberry", "tomato", "avocado", "coconut", "mandarin", "dragonfruit"]
    s.reject = ["carrot", "lettuce", "almond", "peanut", "potato"]
    s.write()


def vegetables():
    s = Set("vegetables", "A bulk import added herbs, spices, general words and repeats. Several obscure entries sat in Bronze.")
    for herb in ["Basil", "Rosemary", "Thyme", "Sage", "Oregano", "Dill", "Parsley", "Cilantro", "Marjoram", "Chives", "Lavender", "Chamomile", "Anise", "Caraway", "Paprika", "Lemon Grass"]:
        s.remove(herb, f"{herb} is a herb or spice, not a vegetable (it's in Herbs & spices).", check="category", sources=[wp("List_of_culinary_herbs_and_spices")], safe=True)
    for word in ["Herbs and Spice", "Legume", "Tubers"]:
        s.remove(word, "A general word, not a vegetable.", check="category", safe=True)
    s.remove("Mamey", "Mamey is a fruit (mamey sapote), not a vegetable.", check="category", safe=True)
    for keep, drop in [("Collard Greens", "Collard Green"), ("Mustard Greens", "Mustard Green"), ("Delicata Squash", "Delicata"), ("Daikon", "Mooli"), ("Daikon", "White Radish"), ("Sunchoke", "Topinambur"), ("Broccoli", "Calabrese"), ("Bell Pepper", "Green Pepper")]:
        s.merge(keep, drop, f"{drop} is another name for {keep}.")
    s.never(["banana"], "\"Banana\" was being read as Banana Squash and counted as a vegetable.")
    s.rename("Nopale", "Nopales", "Spelled as people say it; nopal and nopale still count.", extra=["nopal", "nopale", "cactus paddle"], check="spelling", safe=True)
    s.retier(
        ["Carrot", "Potato", "Broccoli", "Tomato", "Lettuce", "Onion", "Cucumber", "Corn", "Spinach", "Pea", "Celery", "Green Bean", "Cabbage", "Cauliflower", "Bell Pepper", "Garlic", "Sweet Potato", "Pumpkin", "Squash", "Mushroom", "Kale", "Asparagus", "Zucchini", "Eggplant", "Brussels Sprout", "Beet", "Radish", "Artichoke", "Leek", "Turnip", "Chili Pepper", "Jalapeno", "Avocado", "Olive", "Okra", "Parsnip", "Arugula", "Bok Choy", "Scallion", "Shallot", "Black Bean", "Kidney Bean", "Chickpea", "Lentil", "Lima Bean", "Snow Pea", "Sugar Snap Pea", "Edamame", "Fava Bean", "Pinto Bean", "Navy Bean", "Ginger", "Swiss Chard", "Collard Greens", "Mustard Greens", "Fennel", "Watercress", "Endive", "Radicchio", "Kohlrabi", "Rutabaga", "Daikon", "Jicama", "Taro", "Cassava", "Bamboo Shoot", "Bean Sprout", "Water Chestnut", "Lotus Root", "Horseradish", "Celeriac", "Napa Cabbage", "Red Cabbage", "Iceberg Lettuce", "Romaine", "Spaghetti Squash", "Acorn Squash", "Plantain", "Rhubarb", "Seaweed", "Bitter Melon", "Wasabi", "Tomatillo", "Habanero", "Soy Bean", "Black-eyed Pea", "Mung Bean", "Runner Bean", "Broccolini", "Rapini", "Romanesco", "Sunchoke", "Salsify", "Chayote", "Kabocha", "Delicata Squash", "Hubbard Squash", "Patty Pan", "Sorrel", "Dandelion Greens", "Fiddlehead", "Ramps", "Nettle", "Purslane", "Burdock"],
        "Skirret",
        "Bronze is what people say first. Corn salad, navy bean and lemongrass were Bronze before. Platinum is skirret, an old European root vegetable that's real and easy to check.",
    )
    s.finding("Category", "fixed", "16 herbs and spices, 3 general words and a fruit removed.")
    s.finding("Duplicates", "fixed", "8 other names for the same vegetable merged.")
    s.finding("Overlap", "pass", "Tomato, cucumber, pepper, eggplant, olive and avocado also count as Fruits; both rules now say so.")
    s.finding("Sourced", "flag", "Checked against Wikipedia's list of vegetables; a second source still to do.")
    s.accept = ["carrot", "potato", "broccoli", "tomato", "lettuce", "onion", "cucumber", "corn", "spinach", "peas", "celery", "green beans", "cabbage", "cauliflower", "bell pepper", "garlic", "sweet potato", "pumpkin", "mushroom", "zucchini"]
    s.reject = ["apple", "basil", "oregano", "banana", "rice"]
    s.write()


def herbs():
    s = Set("herbs-spices", "Repeats under a second name, Latin names as the main answer, a few things that aren't herbs or spices, and obscure entries in Bronze.")
    src = [wp("List_of_culinary_herbs_and_spices")]
    for keep, drop in [("Black Pepper", "Black Peppercorn"), ("White Pepper", "White Peppercorn"), ("Coriander", "Coriander seed"), ("Nigella", "Nigella sativa"), ("Galangal", "Greater Galangal"), ("Black Lime", "Dried Lime")]:
        s.merge(keep, drop, f"{drop} is the same spice as {keep}.", sources=src)
    s.rename("Limnophila aromatica", "Rice Paddy Herb", "Latin name as the main answer; the common name is what people type. The Latin name still counts.", extra=["ngo om"], sources=[wp("Limnophila_aromatica")], safe=True)
    s.rename("Houttuynia cordata", "Fish Mint", "Same: common name first, Latin name still counts.", extra=["houttuynia", "chameleon plant"], sources=[wp("Houttuynia_cordata")], safe=True)
    s.rename("Litsea cubeba", "May Chang", "Same: common name first, Latin name still counts.", extra=["litsea"], sources=[wp("Litsea_cubeba")], safe=True)
    s.rename("Rose", "Rose Petals", "Rose petals and rosewater are a real spice in Persian, Indian and Middle Eastern cooking, but \"Rose\" alone was rated Bronze, as if everyone says it first.", extra=["rose", "rosebuds", "rose buds"], check="tiers", sources=[wp("Rose_water")])
    s.remove("East Asian Pepper", "Not a spice name anyone uses; Sichuan pepper is already in the list.", check="category", safe=True)
    s.remove("Chimichurri", "A sauce, not a herb, spice or dry blend.", check="rules")
    s.remove("Msg", "MSG is a flavour enhancer, not a herb, spice or blend.", check="rules")
    s.remove("Cocoa", "Not a herb or spice.", check="rules")
    s.remove("Salt", "Salt is a mineral, not a herb or spice. People will type it, so this one is your call.", check="rules")
    s.remove("Smoked Salt", "Salt, not a herb or spice.", check="rules")
    s.never(["salt", "msg", "sugar"], "Goes with removing salt and MSG: they stop counting and aren't guessed as something close.", rule="Salt, sugar and MSG don't count.")
    s.retier(
        ["Basil", "Oregano", "Cinnamon", "Black Pepper", "Paprika", "Thyme", "Rosemary", "Parsley", "Garlic Powder", "Cumin", "Ginger", "Nutmeg", "Mint", "Turmeric", "Bay Leaf", "Cilantro", "Coriander", "Dill", "Sage", "Vanilla", "Clove", "Chili Powder", "Cayenne", "Chili Flakes", "Saffron", "Cardamom", "Chives", "Tarragon", "Curry Powder", "Onion Powder", "Allspice", "Star Anise", "Anise", "Fennel Seed", "Mustard Seed", "Sesame", "Poppy Seed", "Caraway", "Fenugreek", "Sumac", "Lemongrass", "Marjoram", "Lavender", "Garam Masala", "Five Spice", "Italian Seasoning", "Za'atar", "Herbes de Provence", "Old Bay", "Cajun Seasoning", "Jerk Seasoning", "Lemon Pepper", "White Pepper", "Juniper", "Mace", "Sichuan Pepper", "Pink Peppercorn", "Celery Seed", "Dill Seed", "Horseradish", "Wasabi", "Tamarind", "Licorice Root", "Savory", "Chervil", "Lovage", "Borage", "Sorrel", "Shiso", "Kaffir Lime Leaf", "Curry Leaf", "Asafoetida", "Ajwain", "Nigella", "Galangal", "Annatto", "Amchur", "Black Lime", "Mahlab", "Ras el Hanout", "Berbere", "Harissa", "Dukkah", "Baharat", "Chaat Masala", "Tandoori Masala", "Togarashi", "Panch Phoron", "Epazote", "Grains of Paradise", "Long Pepper", "Thai Basil", "Holy Basil", "Lemon Balm", "Lemon Verbena", "Stevia", "Vanilla Bean", "Black Cardamom", "Cassia", "Rose Petals"],
        "Voatsiperifery",
        "Bronze is now the everyday spice rack. Long pepper, black lime and smoked salt were Bronze before. Platinum is voatsiperifery, a wild Madagascan pepper: real, checkable, expert-only.",
    )
    s.finding("Duplicates", "fixed", "6 spices listed twice under two names merged.")
    s.finding("Names", "fixed", "Three Latin names replaced by common names; Latin still counts.")
    s.finding("Rules", "fixed", "Salt, MSG, cocoa and a sauce proposed for removal; salt is flagged as your call.")
    s.finding("Tiers", "fixed", "Rose and other obscure entries out of Bronze.")
    s.finding("Sourced", "flag", "Checked against Wikipedia's list of culinary herbs and spices; a second source still to do.")
    s.accept = ["basil", "oregano", "cinnamon", "pepper", "paprika", "thyme", "rosemary", "parsley", "cumin", "ginger", "nutmeg", "mint", "turmeric", "bay leaf", "cilantro", "dill", "sage", "garlic powder", "cloves", "chili powder"]
    s.reject = ["sugar", "flour", "ketchup", "vinegar", "msg"]
    s.write()


def instruments():
    s = Set("instruments", "A typo and a singular/plural pair were counted as separate answers, one brand name broke the rules, piano types were separate answers, and a few everyday instruments were missing.")
    src = [wp("List_of_musical_instruments")]
    s.merge("Saxophone", "Saxaphone", "Misspelling of saxophone counted as a separate answer.", check="spelling", sources=[wp("Saxophone")])
    s.merge("Bagpipes", "Bagpipe", "Same instrument, singular and plural.")
    s.merge("Piano", "Grand Piano", "A grand piano is a piano; it shouldn't score twice.", safe=False)
    s.merge("Piano", "Baby Grand Piano", "A baby grand is a piano; it shouldn't score twice.", safe=False)
    s.rename("Mellotran", "Mellotron", "Misspelled.", check="spelling", sources=[wp("Mellotron")], safe=True)
    s.rename("Dobro", "Resonator Guitar", "Dobro is a brand, and the rule says brands don't count. The instrument is the resonator guitar; dobro still counts.", check="rules", sources=[wp("Resonator_guitar")])
    s.rename("Kick Drum", "Bass Drum", "The instrument is the bass drum; kick drum still counts.", sources=[wp("Bass_drum")])
    s.never(["brass", "strings", "percussion", "woodwind", "woodwinds"], "The rule already says families don't count, but \"brass\" was being read as bass and counted as Bass Guitar.")
    s.remove("Air Horn", "A signalling device, not a musical instrument.", check="category")
    s.add("Bells", "Players type it; handbells and church bells are instruments.", aliases=["bell", "handbells", "handbell"], rating=30, sources=[wp("Handbell")])
    s.add("Tubular Bells", "A standard orchestral instrument that was missing.", aliases=["chimes"], rating=60, sources=[wp("Tubular_bells")])
    s.add("Harmonium", "A common instrument that was missing.", aliases=["pump organ", "reed organ"], rating=62, sources=[wp("Harmonium")])
    s.add("Steel Guitar", "A common instrument that was missing.", aliases=["pedal steel", "pedal steel guitar", "lap steel"], rating=64, sources=[wp("Steel_guitar")])
    s.add("Electric Piano", "Players type it.", aliases=["rhodes", "keytar"], rating=55, sources=[wp("Electric_piano")])
    s.retier(
        ["Piano", "Guitar", "Drums", "Violin", "Flute", "Trumpet", "Saxophone", "Bass Guitar", "Cello", "Electric Guitar", "Clarinet", "Harp", "Trombone", "Ukulele", "Harmonica", "Tuba", "Xylophone", "Keyboard", "Banjo", "Accordion", "Tambourine", "French Horn", "Viola", "Oboe", "Triangle", "Double Bass", "Organ", "Bagpipes", "Maracas", "Recorder", "Cymbal", "Bongos", "Bassoon", "Mandolin", "Harpsichord", "Glockenspiel", "Piccolo", "Kazoo", "Cowbell", "Marimba", "Sitar", "Bugle", "Didgeridoo", "Snare Drum", "Steel Drum", "Timpani", "Conga", "Vibraphone", "Lute", "Castanets", "Djembe", "Euphonium", "Cornet", "Pan Flute", "Ocarina", "Lyre", "Gong", "Tabla", "Theremin", "Melodica", "Kalimba", "Flugelhorn", "Celesta", "Dulcimer", "Zither", "Shamisen", "Koto", "Erhu", "Bodhran", "Balalaika", "Tin Whistle", "Sousaphone", "English Horn", "Hurdy Gurdy", "Guiro", "Contrabassoon", "Oud", "Cajon", "Clavichord", "Shakuhachi", "Hang", "Pipa", "Guzheng", "Duduk", "Bouzouki", "Charango", "Kora", "Concertina", "Fife", "Calliope", "Vuvuzela", "Washtub Bass", "Mellotran", "Kick Drum", "Dobro", "Cimbalom", "Sarangi", "Mridangam", "Ondes Martenot", "Nyckelharpa", "Serpent"],
        "Crwth",
        "Bronze stays the instruments everyone knows. Platinum stays the crwth, a Welsh bowed lyre that's real and checkable.",
    )
    s.finding("Spelling", "fixed", "Saxaphone and Mellotran fixed; Saxaphone was scoring as a second saxophone.")
    s.finding("Duplicates", "fixed", "Bagpipe/Bagpipes and piano types merged.")
    s.finding("Rules", "fixed", "Dobro (a brand) becomes resonator guitar; air horn removed.")
    s.finding("Missing answers", "fixed", "Bells, tubular bells, harmonium, steel guitar and electric piano added.")
    s.finding("Sourced", "flag", "Checked against Wikipedia's list of musical instruments; a second source still to do.")
    s.accept = ["piano", "guitar", "drums", "violin", "flute", "trumpet", "saxophone", "bass", "cello", "clarinet", "harp", "trombone", "ukulele", "harmonica", "tuba", "xylophone", "keyboard", "banjo", "bells", "synthesizer"]
    s.reject = ["brass", "strings", "percussion", "woodwind", "fender"]
    s.write()


def dinosaurs():
    s = Set("dinosaurs", "A bulk import added groups of animals (Theropoda, Carnosauria), other reptiles (phytosaurs, pliosaurs, nothosaurs), mammal relatives (therapsids), and even a whale, a fish and a mammal. Most real genera were rated as if anyone would know them, so Bronze was full of obscure names.")
    src = [{"label": "Wikipedia: List of dinosaur genera", "url": WP + "List_of_dinosaur_genera"}]
    not_dinos = {
        "Coelurosauria": "a group of dinosaurs, not a genus", "Coelurosaur": "a group, not a genus", "Thyreophora": "a group, not a genus",
        "Theropoda": "a group, not a genus", "Carnosauria": "a group, not a genus", "Carnosaur": "a group, not a genus",
        "Ankylosauria": "a group, not a genus", "Tyrannosaurid": "a family, not a genus", "Spinosaurid": "a family, not a genus",
        "Dromaeosaur": "a family, not a genus", "Enantiornithine": "a group of early birds", "Avicephala": "a proposed group, not a genus",
        "Rhynchosaur": "a different group of reptiles", "Sphenodontia": "the tuatara's group of reptiles", "Pelycosaur": "a group of early synapsids",
        "Sphenosuchus": "an early crocodile relative", "Sphenosuchia": "early crocodile relatives", "Crocodilia": "crocodiles", "Crocodylomorph": "crocodiles and relatives",
        "Pseudosuchia": "the crocodile line of reptiles", "Rauisuchia": "crocodile-line reptiles", "Metriorhynchid": "marine crocodiles", "Machimosaurus": "a marine crocodile",
        "Nothosaur": "a sea reptile", "Pliosaur": "a sea reptile", "Lariosaurus": "a sea reptile", "Phytosaur": "a crocodile-like reptile",
        "Proterosuchid": "an early archosaur group", "Prolacertiform": "a reptile group", "Archosaur": "the larger group dinosaurs belong to",
        "Archosauriform": "a larger reptile group", "Archosauromorph": "a larger reptile group", "Avemetatarsalia": "a larger reptile group",
        "Dinosauromorph": "dinosaur relatives, not dinosaurs", "Dinosauriform": "dinosaur relatives, not dinosaurs", "Silesaurid": "dinosaur relatives, not dinosaurs",
        "Ctenosauriscid": "a sail-backed archosaur", "Diapsid": "a huge reptile group", "Synapsid": "the mammal-line group", "Therapsid": "a mammal relative",
        "Therapsida": "mammal relatives", "Pareiasaur": "a different reptile group", "Procolophonid": "a different reptile group",
        "Anthracothere": "an extinct mammal", "Chondrosteus": "a fish", "Squalodon": "an extinct whale", "Dinosaurus": "a therapsid, despite the name",
        "Galesaurus": "a cynodont, a mammal relative", "Tanystropheus": "a long-necked reptile, not a dinosaur",
    }
    for name, what in not_dinos.items():
        if has("dinosaurs", name):
            s.remove(name, f"Not a dinosaur genus: {name} is {what}.", sources=src + [wp(name)], safe=True)
    s.never(
        ["Pterodactyl", "Pterodactylus", "Pteranodon", "Quetzalcoatlus", "Mosasaurus", "Mosasaur", "Plesiosaurus", "Plesiosaur", "Ichthyosaurus", "Ichthyosaur", "Elasmosaurus", "Dimetrodon", "Megalodon", "Smilodon", "Mammoth", "Woolly Mammoth"],
        "The usual not-a-dinosaur answers. Some were being spell-corrected into real genera (Plesiosaurus into Paleosaurus, Megalodon into Magulodon).",
        rule="Dimetrodon, mammoths and Megalodon don't count either.",
    )
    for keep, drop in [("Futalognkosaurus", "Futalongkosaurus"), ("Richardoestesia", "Ricardoestesia"), ("Erlikosaurus", "Erlicosaurus"), ("Gryposaurus", "Gripposaurus"), ("Nanotyrannus", "Nanotyrannosaurus"), ("Vitakridrinda", "Vitaridrinda"), ("Sulaimanisaurus", "Sulaimansaurus"), ("Jaxartosaurus", "Yaxartosaurus"), ("Lancanjiangosaurus", "Lancangjiangosaurus"), ("Khetranisaurus", "Khateranisaurus"), ("Dachongosaurus", "Dachungosaurus"), ("Changdusaurus", "Changtusaurus"), ("Epanterias", "Empaterias"), ("Nuoerosaurus", "Nuoersaurus"), ("Nuoerosaurus", "Nouerosaurus")]:
        if has("dinosaurs", keep) and has("dinosaurs", drop):
            s.merge(keep, drop, f"{drop} is a misspelling of {keep}.", check="spelling", sources=src)
    for name, rating, why, extra in [
        ("Dreadnoughtus", 45, "A giant titanosaur named in 2014, widely covered.", []),
        ("Patagotitan", 40, "One of the largest known dinosaurs (2017), on display in several museums.", []),
        ("Minmi", 55, "Australia's best-known ankylosaur.", []),
        ("Borealopelta", 50, "The famous mummified nodosaur (2017).", []),
        ("Zuul", 45, "Ankylosaur named after the Ghostbusters monster (2017).", []),
        ("Miragaia", 55, "A long-necked stegosaur.", []),
        ("Dakotaraptor", 50, "A large raptor from Hell Creek (2015).", []),
        ("Halszkaraptor", 55, "A swimming raptor relative (2017).", []),
        ("Balaur", 55, "A raptor with two sickle claws on each foot (2010).", []),
        ("Anzu", 50, "The \"chicken from hell\" oviraptorosaur (2014).", []),
        ("Qianzhousaurus", 55, "\"Pinocchio rex\", a long-snouted tyrannosaur (2014).", ["pinocchio rex"]),
    ]:
        s.add(name, f"Missing. {why}", aliases=extra, rating=rating, check="up to date", sources=[wp(name)])
    wiki = [w.strip() for line in (ROOT / "data" / "audit" / "sources" / "wikipedia-list-of-dinosaur-genera.txt").read_text(encoding="utf8").splitlines() if not line.startswith("#") for w in line.split(",") if w.strip()]
    # on the page but not dinosaurs (or a stray from the page reader); left out
    skip = {"Smilodon", "Taniwhasaurus", "Anthodon", "Asilisaurus", "Kwanasaurus", "Lutungutali", "Diodorus", "Trachelosaurus", "Epicampodon", "Tromerosaurus", "Dasygnathus", "Itaguyra", "Ignotosaurus", "Teleocrater"}
    recent = [w for w in wiki if w not in skip and not has("dinosaurs", w) and key(w) not in s.added]
    s.add_many(
        recent,
        f"Add {len(recent)} genera named in the last 15 years or so, as deep cuts",
        "The list stops around 2012, so genera named since then (and a few older ones it missed) never counted. They're added as deep cuts, so they can't land in Bronze. A few names on the page that aren't dinosaurs (silesaurids, a mosasaur, Smilodon) are left out.",
        check="up to date",
        sources=src,
    )
    core = ["Tyrannosaurus", "Triceratops", "Velociraptor", "Stegosaurus", "Brachiosaurus", "Spinosaurus", "Diplodocus", "Allosaurus", "Ankylosaurus", "Parasaurolophus", "Brontosaurus", "Apatosaurus", "Iguanodon", "Pachycephalosaurus", "Dilophosaurus", "Gallimimus", "Compsognathus", "Archaeopteryx", "Giganotosaurus", "Carnotaurus", "Deinonychus", "Argentinosaurus", "Utahraptor", "Baryonyx", "Oviraptor", "Protoceratops", "Styracosaurus", "Edmontosaurus", "Microraptor", "Therizinosaurus", "Maiasaura", "Albertosaurus", "Carcharodontosaurus", "Coelophysis", "Megalosaurus", "Ceratosaurus", "Corythosaurus", "Lambeosaurus", "Hadrosaurus", "Plateosaurus", "Psittacosaurus", "Troodon", "Kentrosaurus", "Amargasaurus", "Suchomimus", "Mamenchisaurus", "Camarasaurus", "Supersaurus", "Dreadnoughtus", "Patagotitan", "Titanosaurus", "Saltasaurus", "Sauroposeidon", "Giraffatitan", "Herrerasaurus", "Eoraptor", "Ornithomimus", "Struthiomimus", "Deinocheirus", "Dracorex", "Stygimoloch", "Nodosaurus", "Euoplocephalus", "Edmontonia", "Minmi", "Ouranosaurus", "Tenontosaurus", "Hypsilophodon", "Leaellynasaura", "Majungasaurus", "Abelisaurus", "Cryolophosaurus", "Monolophosaurus", "Guanlong", "Yutyrannus", "Tarbosaurus", "Gorgosaurus", "Daspletosaurus", "Nanotyrannus", "Acrocanthosaurus", "Mapusaurus", "Torvosaurus", "Sinraptor", "Concavenator", "Sinosauropteryx", "Caudipteryx", "Citipati", "Mononykus", "Pachyrhinosaurus", "Centrosaurus", "Chasmosaurus", "Pentaceratops", "Kosmoceratops", "Torosaurus", "Einiosaurus", "Saurolophus", "Shantungosaurus", "Hypacrosaurus", "Gryposaurus", "Brachylophosaurus", "Scelidosaurus", "Heterodontosaurus", "Massospondylus", "Mussaurus", "Barosaurus", "Shunosaurus", "Nigersaurus", "Europasaurus", "Alamosaurus", "Futalognkosaurus", "Paralititan", "Polacanthus", "Sauropelta", "Borealopelta", "Zuul", "Miragaia", "Dromaeosaurus", "Bambiraptor", "Sinornithosaurus", "Austroraptor", "Rahonavis", "Dakotaraptor", "Halszkaraptor", "Balaur", "Anzu", "Gigantoraptor", "Beipiaosaurus", "Falcarius", "Alvarezsaurus", "Masiakasaurus", "Limusaurus", "Ornitholestes", "Scipionyx", "Pelecanimimus", "Anchiornis", "Yinlong", "Qianzhousaurus", "Irritator", "Rapetosaurus", "Muttaburrasaurus", "Olorotitan"]
    core = [n for n in core if has("dinosaurs", n) or key(n) in s.added]
    s.retier(core, "Nqwebasaurus", "Bronze now holds the dinosaurs people actually name (T. rex, Triceratops, Velociraptor). The other 1,200 real genera become deep cuts: still accepted, worth Ruby plus the Deep cut bonus. Platinum is Nqwebasaurus, a real South African theropod.")
    s.finding("Category", "fixed", f"{sum(1 for c in s.changes if c['kind'] == 'remove')} entries that aren't dinosaur genera proposed for removal: groups, other reptiles, mammal relatives, a whale, a fish and a mammal.")
    s.finding("Spelling", "fixed", "Misspelled genera merged into the correct spelling.")
    s.finding("Up to date", "fixed", f"The list stopped around 2012. 11 well-known newer genera join the core and {len(recent)} more are added as deep cuts.")
    s.finding("Tiers", "fixed", "Bronze was full of obscure genera; new core below.")
    s.finding("Rules", "pass", "Pterosaurs and sea reptiles are rejected (tested below).")
    s.finding("Sourced", "flag", "Checked against Wikipedia's list of dinosaur genera, which also lists genera once wrongly called dinosaurs. About 130 names in our list aren't on it; the clear non-dinosaurs are removed here, and the rest (mostly informal names and old misspellings) still need a second source, such as the Paleobiology Database, before anything else is removed.")
    s.accept = ["T rex", "Tyrannosaurus", "Triceratops", "Velociraptor", "Stegosaurus", "Brachiosaurus", "Spinosaurus", "Diplodocus", "Allosaurus", "Ankylosaurus", "Parasaurolophus", "Brontosaurus", "Iguanodon", "Pachycephalosaurus", "Dilophosaurus", "Giganotosaurus", "Carnotaurus", "Raptor", "Archaeopteryx", "Argentinosaurus"]
    s.reject = ["Pterodactyl", "Mosasaurus", "Plesiosaurus", "Dimetrodon", "Theropoda", "Archosaur", "Megalodon", "Woolly Mammoth"]
    s.write()


def cheeses():
    s = Set("cheeses", "The list is 1,947 names from a bulk import, so tiers came from rank across all of them and obscure cheeses landed in Bronze next to Cheddar.")
    src = [wp("List_of_cheeses")]
    s.merge("Nøkkelost", "Nökkelost", "Same cheese, two spellings.", sources=src)
    not_cheese = [
        # fermented milks and yogurts
        "Airag", "Amasi", "Bainne Clábair", "Bonny Clabber", "Clabber", "Chal", "Dahi", "Dhahi", "Dohi", "Doi", "Dickmilch", "Filbunke", "Filmjolk", "Fil",
        "Greek Yogurt", "Joghurt", "Kamats Matzoon", "Katik", "Kefir", "Keefir", "Kephir", "Kermaviili", "Kimis", "Kimiz", "Koumis", "Kumis", "Qimiz", "Kiselo Mlyako",
        "Kuru Yoğurt", "Mâst Chekide", "Matsoni", "Matzoon", "Mursik", "Perugu", "Qatiq", "Rahmjoghurt", "Shubat", "Straggistó Giaoúrti", "Strained Yogurt", "Suzme",
        "Taş Yoğurt", "Thayir", "Thayiru", "Villi", "Ymer", "Zabadi", "Zabedi", "Xianniunai",
        # creams, butters and ghee
        "Butter", "Clotted Cream", "Crème fraîche", "Gräddfil", "Grietinė", "Kisela Pavlaka", "Kiselo Vrhnje", "Rømme", "Smântână", "Smetana", "Sour Cream", "Sýrður Rjómi", "Tejföl",
        "Kaimak", "Kajmak", "Kaymak", "Keimach", "Geymar", "Gaimar", "Qeymağ", "Skorup", "Malai", "Milk Skin", "Messmör",
        "Ghee", "Ghi", "Ghrta", "Ghyu", "Ney", "Neyy", "Neyyi", "Samna", "Minyak Samin", "Minyak Sapi", "Roghan-e Heiwâni", "Daigo", "Daigo-mi", "Khoa", "Bhuna Khoa",
        # desserts, dishes, and a music genre
        "Gelato", "Kulfi", "Junket", "Ras malai", "Rosh malai", "Shrikhand", "Fonduta", "Fonduta savoiarda", "Frico balacia - Friuli Venezia Giulia", "Kwaito",
    ]
    generic = ["Cheese", "Cheese Product", "Formaggio", "Ser", "Syr", "Tipo", "Pecora", "Smoked cheese", "Smear-ripened cheese", "Washed-rind cheese", "Pasta filata", "Stretched curd"]
    gone = [n for n in not_cheese + generic if has("cheeses", n)]
    print("  cheeses: not in list:", [n for n in not_cheese + generic if not has("cheeses", n)])
    edits = []
    for n in gone:
        edits.append({"action": "remove", "name": s.a(n)["name"]})
        s.removed.add(s.a(n)["name"])
    s.change(
        "remove",
        f"Remove {len(gone)} entries that aren't cheeses",
        "The bulk import pulled in yogurts, fermented milk drinks, sour creams, clotted creams, butter and ghee, a few desserts and dishes, plain words like Cheese and Formaggio, and Kwaito (a music genre). Butter and kefir were even Bronze.",
        "category",
        edits,
        [wp("List_of_dairy_products"), wp("List_of_cheeses")],
    )
    for keep, drop in [
        ("Swiss", "Swiss cheese"), ("Oaxaca", "Oaxaca cheese"), ("Cotija", "Cotija cheese"), ("Circassian", "Circassian Cheese"), ("Criollo", "Criollo cheese"),
        ("Beacon Fell Traditional Lancashire Cheese", "Beacon Fell traditional Lancashire"), ("Gotland Blue", "Gotland Blau"), ("Gotland Blue", "Blå Gotland"),
        ("Gouda", "Goudse kaas"), ("Gouda", "Guda"), ("Gouda", "Gauda"), ("Leyden", "Leidse kaas"), ("Gruyere", "Greyerzer"),
        ("Buffalo Mozzarella", "Mozzarella di bufala campana"), ("Epoisses", "Époisses de Bourgogne"), ("Chaource", "Chaorce"), ("Akkawi", "Ackawi"), ("Akkawi", "Akawi"),
        ("Akkawi", "Akawieh"), ("Kefalotyri", "Kefalotiri"), ("Mizithra", "Myzithra"), ("Kashkaval", "Kaşkaval"), ("Halloumi", "Hellim"), ("Halloumi", "Hâlûmi"),
        ("Labneh", "Labnah"), ("Labneh", "Labne"), ("Tvorog", "Tvarog"), ("Tvorog", "Tvoro"), ("Oscypek", "Oszczypek"), ("Mysost", "Myseost"), ("Gjetost", "Geitost"),
        ("Raviggiolo", "Raveggiolo"), ("Raviggiolo", "Raviggiolu"), ("Laguiole", "Languiole"), ("Maroilles", "Marolles"), ("Poina enfumegada", "Pojna enfumegada"),
        ("Xynotyri", "Xynotyro"), ("Quark", "Kvarg"), ("Quark", "Kvark"), ("Quark", "Kwark"), ("Casu marzu", "Maggot cheese"), ("Casu marzu", "Formaggio coi vermi"),
        ("Domiati", "Domyaṭi"), ("Processed Cheese", "Pasteurized Process Cheese"), ("Chabichou de Pitou", "Chabicou du Poitou"),
    ]:
        if has("cheeses", keep) and has("cheeses", drop) and find("cheeses", keep) is not find("cheeses", drop):
            s.merge(keep, drop, f"{drop} is the same cheese as {keep}.", sources=src)
        else:
            print("  cheeses: skipped merge", keep, drop)
    s.never(["butter", "yogurt", "yoghurt", "milk", "cream", "kefir", "ghee", "sour cream"], "Other dairy, not cheese. \"Butter\" was being spell-corrected into Butirro.", rule="Other dairy like butter, yogurt or kefir doesn't count.")
    s.rename("Chabichou de Pitou", "Chabichou du Poitou", "Misspelled.", check="spelling", safe=True)
    s.aliases("Sulguni", add=["suluguni"], why="Common spelling.", check="spelling")
    s.aliases("Leipäjuusto", add=["juustoleipä", "bread cheese"], why="Common names for it.", check="aliases")
    s.aliases("Añejo cheese", add=["queso anejo", "queso añejo"], why="How it's usually written.", check="aliases")
    s.aliases("Buffalo Mozzarella", add=["mozzarella di bufala", "bufala"], why="The Italian name.", check="aliases")
    for name, rating, why, extra in [
        ("Boursault", 70, "French triple-cream cheese.", []),
        ("Stracciatella", 55, "The creamy filling of burrata, sold on its own.", []),
        ("Nabulsi", 75, "Levantine white brined cheese.", ["nabulsi cheese", "jibneh nabulsieh"]),
        ("Provel", 70, "St. Louis processed cheese.", []),
        ("Dry Jack", 70, "Aged Monterey Jack.", []),
    ]:
        s.add(name, f"Missing. {why}", aliases=extra, rating=rating, sources=[wp(name.replace(" ", "_"))])
    core = ["Cheddar", "Mozzarella", "Parmesan", "Swiss", "Brie", "American", "Gouda", "Feta", "Cream Cheese", "Provolone", "Blue Cheese", "Monterey Jack", "Camembert", "Ricotta", "Cottage Cheese", "Colby", "Pepper Jack", "Goat Cheese", "String Cheese", "Gorgonzola", "Muenster", "Havarti", "Romano", "Asiago", "Swiss", "Gruyère", "Emmental", "Roquefort", "Stilton", "Manchego", "Halloumi", "Mascarpone", "Edam", "Burrata", "Velveeta", "Colby Jack", "Pecorino Romano", "Paneer", "Queso Fresco", "Fontina", "Jarlsberg", "Limburger", "Babybel", "Boursin", "Taleggio", "Comté", "Raclette", "Wensleydale", "Red Leicester", "Double Gloucester", "Cheshire", "Grana Padano", "Pecorino", "Cotija", "Oaxaca cheese", "Chihuahua cheese", "Queso Blanco", "Port Salut", "Reblochon", "Neufchâtel", "Cheese curds", "Leerdammer", "Maasdam", "Danish Blue", "Cambozola", "Caerphilly", "Lancashire", "Saint Agur", "Chèvre", "Mimolette", "Morbier", "Époisses", "Munster", "Pont-l'Évêque", "Tomme de Savoie", "Beaufort", "Saint-Nectaire", "Cantal", "Fourme d'Ambert", "Bleu d'Auvergne", "Brillat-Savarin", "Boursault", "Valençay", "Crottin de Chavignol", "Banon", "Ossau-Iraty", "Scamorza", "Stracchino", "Robiola", "Caciocavallo", "Montasio", "Bel Paese", "Stracciatella", "Castelmagno", "Ricotta salata", "Idiazabal", "Mahón", "Tetilla", "Cabrales", "Torta del Casar", "Zamorano cheese", "Graviera", "Kefalotyri", "Kasseri", "Mizithra", "Manouri", "Akkawi", "Nabulsi", "Kashkaval", "Sirene", "Bryndza", "Oscypek", "Quark", "Tilsit", "Butterkäse", "Appenzeller", "Tête de Moine", "Sbrinz", "Vacherin", "Brunost", "Gamalost", "Nøkkelost", "Västerbottensost", "Leipäjuusto", "Brick cheese", "Provel", "Teleme", "Dry Jack", "Shropshire Blue", "Stinking Bishop", "Cornish Yarg", "Lincolnshire Poacher", "Sage Derby", "Derby", "Cashel Blue", "Dubliner", "Gubbeen", "Sulguni", "Labneh", "Queso Panela", "Asadero cheese", "Añejo cheese", "Kaşar", "Lor", "Tulum", "Buffalo Mozzarella", "Fior di latte"]
    core = list(dict.fromkeys(core))
    plat = "Bitto" if has("cheeses", "Bitto") else core[-1]
    s.retier(core, plat, f"Bronze now holds what people say first (Cheddar, Mozzarella, Parmesan). The other {len(P['cheeses']['answers']) - len(core) - 1} cheeses become deep cuts: still accepted, worth Ruby plus the Deep cut bonus. Little Derby and the like leave Bronze. Platinum is {plat}, a protected Alpine cheese from Valtellina.")
    s.finding("Category", "fixed", f"{len(gone)} yogurts, creams, butters, ghee, desserts and plain words removed.")
    s.finding("Duplicates", "fixed", "Cheeses listed twice (Swiss and Swiss cheese, Gouda and Goudse kaas, Halloumi and Hellim) merged, so they can't score twice.")
    s.finding("Tiers", "fixed", "Core of the cheeses people name; everything else is a deep cut.")
    s.finding("Category", "flag", "The rest of the imported names haven't each been confirmed as a cheese by two sources yet. Until they are, they stay accepted as deep cuts. Skyr, kashk and qurut are cheese by some definitions and not others; they stay.")
    s.finding("Sourced", "flag", "Second-source pass still to do for the deep tail.")
    s.accept = ["cheddar", "mozzarella", "parmesan", "swiss", "brie", "american", "gouda", "feta", "cream cheese", "provolone", "blue cheese", "monterey jack", "camembert", "ricotta", "cottage cheese", "colby", "pepper jack", "goat cheese", "string cheese", "gorgonzola"]
    s.reject = ["butter", "yogurt", "milk", "tofu", "cheesecake", "kefir", "sour cream", "ghee"]
    s.write()


if __name__ == "__main__":
    for f in (mlb, norse, fruits, vegetables, herbs, instruments, dinosaurs, cheeses):
        f()
