"""Niezależna weryfikacja danych zwróconych przez AI.

* Wikidata  — czy numer UNESCO istnieje, czy zgadza się rok wpisu i położenie,
* Nominatim — czy podany punkt reprezentatywny (landmark) naprawdę leży pod
              współrzędnymi podanymi przez AI.
"""
from __future__ import annotations

import re
import time
from pathlib import Path

import httpx

from evo.geo import USER_AGENT, haversine_km
from evo.jsonio import read_cache, write_json

CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "verify_cache.json"
WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"

# Wszystkie polskie wpisy UNESCO: numer (P757), etykieta, współrzędne, rok wpisu.
_WIKIDATA_QUERY = """
SELECT ?item ?itemLabel ?whs ?coord ?year WHERE {
  ?item wdt:P757 ?whs; wdt:P17 wd:Q36.
  OPTIONAL { ?item wdt:P625 ?coord }
  OPTIONAL { ?item p:P1435 ?st. ?st ps:P1435 wd:Q9259; pq:P580 ?d. BIND(YEAR(?d) AS ?year) }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "pl,en". }
}"""

# Progi odchylenia [km]: (ok, ostrzeżenie). Powyżej drugiego progu — błąd.
WIKIDATA_KM = (2.0, 5.0)
NOMINATIM_KM = (1.0, 3.0)

# Serwis nie odpowiada albo zwraca coś innego niż oczekiwany JSON (np. stronę HTML z błędem).
UNAVAILABLE = (httpx.HTTPError, ValueError, KeyError)


def _level(distance: float | None, limits: tuple[float, float]) -> str:
    if distance is None:
        return "n/a"
    return "ok" if distance <= limits[0] else "warn" if distance <= limits[1] else "fail"


def _wikidata_sites(client: httpx.Client, cache: dict) -> list[dict]:
    if "wikidata" not in cache:
        resp = client.get(WIKIDATA_SPARQL, params={"query": _WIKIDATA_QUERY}, headers={"Accept": "application/sparql-results+json"})
        resp.raise_for_status()
        rows = []
        for b in resp.json()["results"]["bindings"]:
            m = re.match(r"Point\(([-\d.]+) ([-\d.]+)\)", b.get("coord", {}).get("value", ""))
            rows.append({
                "qid": b["item"]["value"].rsplit("/", 1)[-1],
                "label": b["itemLabel"]["value"],
                "whs": b["whs"]["value"],
                "year": int(b["year"]["value"]) if "year" in b else None,
                "lat": float(m.group(2)) if m else None,
                "lon": float(m.group(1)) if m else None,
            })
        cache["wikidata"] = rows
    return cache["wikidata"]


def _match_wikidata(rows: list[dict], unesco_id: int) -> dict | None:
    """Dokładny numer ma pierwszeństwo przed rozszerzeniami typu '32bis'."""
    exact = [r for r in rows if r["whs"] == str(unesco_id)]
    extended = [r for r in rows if re.fullmatch(rf"{unesco_id}(bis|ter|quater|rev)", r["whs"])]
    for group in (exact, extended):
        with_year = [r for r in group if r["year"]]
        if with_year or group:
            return (with_year or group)[0]
    return None


def _nominatim(client: httpx.Client, cache: dict, query: str) -> dict | None:
    key = f"nominatim:{query}"
    if key not in cache:
        resp = client.get(NOMINATIM_URL, params={"q": query, "format": "json", "limit": 1, "countrycodes": "pl"})
        resp.raise_for_status()
        hits = resp.json()
        time.sleep(1.1)  # zasady Nominatim: max 1 zapytanie/s
        if not hits:
            return None  # braku wyniku nie zapamiętujemy, bo mapa OSM może zostać uzupełniona
        cache[key] = {"name": hits[0]["display_name"], "lat": float(hits[0]["lat"]), "lon": float(hits[0]["lon"])}
    return cache[key]


def verify_sites(sites: list[dict]) -> list[dict]:
    cache = read_cache(CACHE_PATH)
    report = []
    with httpx.Client(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        try:
            rows = _wikidata_sites(client, cache)
        except UNAVAILABLE:
            rows = None
        for site in sites:
            point = (site["lat"], site["lon"])
            entry: dict = {"id": site["id"]}

            if rows is None:
                entry["wikidata"] = {"status": "n/a", "note": "Wikidata niedostępne"}
            elif (match := _match_wikidata(rows, site["unesco_id"])) is None:
                entry["wikidata"] = {"status": "fail", "note": f"Brak wpisu UNESCO nr {site['unesco_id']} w Polsce"}
            else:
                dist = haversine_km(point, (match["lat"], match["lon"])) if match["lat"] is not None else None
                year_ok = match["year"] is None or match["year"] == site["year"]
                status = _level(dist, WIKIDATA_KM)
                if not year_ok:
                    status = "fail"
                entry["wikidata"] = {
                    "status": status, "qid": match["qid"], "label": match["label"], "whs": match["whs"],
                    "year": match["year"], "year_ok": year_ok,
                    "distance_km": None if dist is None else round(dist, 3),
                }

            query = f"{site['landmark']}, {site['city']}"
            try:
                hit = _nominatim(client, cache, query)
            except UNAVAILABLE:
                hit, entry["nominatim"] = None, {"status": "n/a", "query": query, "note": "Nominatim niedostępny"}
            if "nominatim" not in entry:
                if hit is None:
                    entry["nominatim"] = {"status": "warn", "query": query, "note": "Nie znaleziono punktu"}
                else:
                    dist = haversine_km(point, (hit["lat"], hit["lon"]))
                    entry["nominatim"] = {
                        "status": _level(dist, NOMINATIM_KM), "query": query, "found": hit["name"],
                        "lat": hit["lat"], "lon": hit["lon"], "distance_km": round(dist, 3),
                    }

            levels = [entry["wikidata"]["status"], entry["nominatim"]["status"]]
            entry["status"] = next((s for s in ("fail", "warn", "ok") if s in levels), "n/a")
            report.append(entry)
    write_json(CACHE_PATH, cache, indent=1)
    return report


def verification_errors(report: list[dict]) -> list[str]:
    """Obiekty ze statusem „fail” — takich danych nie wolno użyć (niedostępny serwis nie jest błędem)."""
    sources = {"wikidata": "Wikidata", "nominatim": "OpenStreetMap"}
    return [
        f"{v['id']}: dane niezgodne z {' i '.join(label for key, label in sources.items() if v[key]['status'] == 'fail')}."
        for v in report
        if v["status"] == "fail"
    ]
