"""Pulls whole categories from Wikidata (one query a minute) into the cache.

  python scripts/audit/fetch_classes.py cheeses instruments ...
"""
import json
import sys

from wm import sparql

LABELS = """
  ?item wikibase:sitelinks ?links .
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item rdfs:label ?label FILTER(lang(?label) = "en") }
  OPTIONAL { ?item skos:altLabel ?alt FILTER(lang(?alt) = "en") }
"""


def q(where):
    return f"SELECT ?item ?label ?article ?links (GROUP_CONCAT(DISTINCT ?alt; separator='|') AS ?alts) WHERE {{ {where} {LABELS} }} GROUP BY ?item ?label ?article ?links"


CLASSES = {
    "cheeses": q("{ ?item wdt:P31/wdt:P279* wd:Q10943 . } UNION { ?item wdt:P279+ wd:Q10943 . }"),
    "instruments": q("?item wdt:P279+ wd:Q34379 ."),
    "fruits": q("{ ?item wdt:P279+ wd:Q1364 . } UNION { ?item wdt:P31 wd:Q1364 . } UNION { ?item wdt:P279+ wd:Q3314483 . } UNION { ?item wdt:P31 wd:Q3314483 . }"),
    "vegetables": q("{ ?item wdt:P279+ wd:Q11004 . } UNION { ?item wdt:P31 wd:Q11004 . }"),
    "herbs-spices": q("{ ?item wdt:P279+ wd:Q207123 . } UNION { ?item wdt:P31 wd:Q207123 . } UNION { ?item wdt:P279+ wd:Q42527 . } UNION { ?item wdt:P31 wd:Q42527 . } UNION { ?item wdt:P366 wd:Q42527 . } UNION { ?item wdt:P366 wd:Q207123 . }"),
    "norse-myth": q("{ ?item wdt:P31/wdt:P279* wd:Q16513881 . } UNION { ?item wdt:P31 wd:Q24334685 . } UNION { ?item wdt:P1080 wd:Q128285 . } UNION { ?item wdt:P361 wd:Q128285 . }"),
    "mlb-teams": q("?item wdt:P118 wd:Q1163715; wdt:P31 wd:Q13393265 ."),
}

if __name__ == "__main__":
    for slug in sys.argv[1:] or CLASSES:
        rows = sparql(CLASSES[slug])
        print(slug, len(rows), flush=True)
