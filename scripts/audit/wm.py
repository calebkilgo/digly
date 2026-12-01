"""Polite Wikidata and Wikipedia client for the answer audit, with a disk cache.

Wikimedia asks for a descriptive User-Agent and slow requests. The query
service (SPARQL) is limited to about one query a minute, so those wait and
retry; the APIs get one request a second. Every response is cached in
data/audit/cache, so a rerun costs nothing.
"""

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "data" / "audit" / "cache"
UA = "DiglyAnswerAudit/1.0 (https://digly.io; answer list audit) python-urllib"
_last = {"sparql": 0.0, "api": 0.0}


def _cached(kind, key, fetch):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{kind}-{hashlib.sha1(key.encode()).hexdigest()[:16]}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf8"))
    data = fetch()
    path.write_text(json.dumps(data), encoding="utf8")
    return data


def _get(url, kind, gap, accept="application/json"):
    for attempt in range(8):
        wait = gap - (time.time() - _last[kind])
        if wait > 0:
            time.sleep(wait)
        _last[kind] = time.time()
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            print(f"  {kind} {e.code}, retrying", flush=True)
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(65 if kind == "sparql" else 5 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as e:
            print(f"  {kind} {e}, retrying", flush=True)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"gave up on {url[:120]}")


def sparql(query):
    def fetch():
        url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query, "format": "json"})
        return _get(url, "sparql", 62, "application/sparql-results+json")["results"]["bindings"]

    return _cached("sparql", query, fetch)


def wp_api(params):
    params = {**params, "format": "json", "formatversion": "2"}
    key = urllib.parse.urlencode(sorted(params.items()))

    def fetch():
        return _get("https://en.wikipedia.org/w/api.php?" + key, "api", 1.1)

    return _cached("wp", key, fetch)


def wp_intros(titles):
    """Title -> {"title": final title after redirects, "intro": first paragraph text, "desc": short description} or None if no article."""
    out = {}
    titles = list(dict.fromkeys(t for t in titles if t))
    for i in range(0, len(titles), 20):
        chunk = titles[i : i + 20]
        d = wp_api({"action": "query", "prop": "extracts|description", "exintro": "1", "explaintext": "1", "exlimit": "20", "redirects": "1", "titles": "|".join(chunk)})
        q = d.get("query", {})
        moved = {r["from"]: r["to"] for r in q.get("redirects", [])}
        normal = {n["from"]: n["to"] for n in q.get("normalized", [])}
        pages = {p["title"]: p for p in q.get("pages", [])}
        for t in chunk:
            final = moved.get(normal.get(t, t), normal.get(t, t))
            p = pages.get(final)
            if not p or p.get("missing") or p.get("invalid"):
                out[t] = None
            else:
                out[t] = {"title": final, "intro": (p.get("extract") or "")[:1200], "desc": p.get("description") or ""}
    return out


def wp_links(page):
    """Every article linked from a Wikipedia page (for list articles)."""
    links, cont = [], {}
    while True:
        d = wp_api({"action": "query", "prop": "links", "titles": page, "plnamespace": "0", "pllimit": "max", "redirects": "1", **cont})
        for p in d.get("query", {}).get("pages", []):
            links += [l["title"] for l in p.get("links", [])]
        if "continue" not in d:
            return links
        cont = {"plcontinue": d["continue"]["plcontinue"], "continue": d["continue"]["continue"]}


def wp_search(text):
    """Top article titles for a search, for spelling suggestions."""
    d = wp_api({"action": "query", "list": "search", "srsearch": text, "srlimit": "3", "srprop": ""})
    return [r["title"] for r in d.get("query", {}).get("search", [])]
