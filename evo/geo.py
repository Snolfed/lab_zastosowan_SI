"""Odległości między obiektami.

* haversine — długość łuku koła wielkiego na kuli o średnim promieniu Ziemi,
* OSRM      — realne odległości i czasy przejazdu samochodem (sieć dróg OpenStreetMap).

Odpowiedzi OSRM są zapisywane w data/osrm_cache.json, żeby aplikacja działała
offline i żeby nie obciążać publicznego serwera demonstracyjnego.
"""
from __future__ import annotations

import json
import math
import time
from pathlib import Path

import httpx

EARTH_RADIUS_KM = 6371.0088  # średni promień Ziemi wg IUGG
OSRM_URL = "https://router.project-osrm.org"
USER_AGENT = "UnescoEvoRoute/1.0 (projekt studencki, Laboratorium zastosowan SI)"
CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "osrm_cache.json"
# ≈ 5 m — mniej niż szerokość jezdni, więc niewidoczne nawet przy dużym zbliżeniu,
# a przeglądarka rysuje ~5× mniej punktów
DETAIL_TOLERANCE = 0.00005

Point = tuple[float, float]  # (lat, lon)


def haversine_km(a: Point, b: Point) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def haversine_matrix(points: list[Point]) -> list[list[float]]:
    return [[haversine_km(a, b) for b in points] for a in points]


def _signature(points: list[Point]) -> str:
    return ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in points)


def _load_cache() -> dict:
    if CACHE_PATH.exists():
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    return {}


def _save_cache(cache: dict) -> None:
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")


def _get(client: httpx.Client, url: str, params: dict) -> dict:
    resp = client.get(url, params=params)
    resp.raise_for_status()
    data = resp.json()
    if data.get("code") != "Ok":
        raise RuntimeError(f"OSRM: {data.get('code')} {data.get('message', '')}")
    return data


def simplify(points: list[list[float]], tolerance: float) -> list[list[float]]:
    """Upraszczanie linii algorytmem Douglasa–Peuckera (tolerancja w stopniach)."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (y1, x1), (y2, x2) = points[a], points[b]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy) or 1e-12
        best, idx = 0.0, -1
        for k in range(a + 1, b):
            y, x = points[k]
            d = abs(dy * (x - x1) - dx * (y - y1)) / norm
            if d > best:
                best, idx = d, k
        if best > tolerance:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(points, keep) if k]


_drawable: dict[str, dict] = {}


def osrm_data(points: list[Point]) -> dict:
    """Macierz odległości drogowych [km], czasów [min] i geometrie odcinków.

    Macierz jest kierunkowa (A→B może różnić się od B→A przez ulice
    jednokierunkowe). Geometria jest pobierana raz dla każdej pary i<j —
    służy tylko do rysowania, długości zawsze pochodzą z macierzy:
    szczegółowa (geometry_full) dla najlepszej trasy i uproszczona (geometry)
    dla tras całej populacji.
    """
    sig = _signature(points)
    if sig not in _drawable:
        raw = _fetch(points, sig)
        _drawable[sig] = raw | {"geometry_full": {k: simplify(v, DETAIL_TOLERANCE) for k, v in raw["geometry_full"].items()}}
    return _drawable[sig]


def _fetch(points: list[Point], sig: str) -> dict:
    """Dane z cache albo z serwera OSRM (w cache zostaje pełna geometria)."""
    cache = _load_cache()
    cached = cache.get(sig)
    if cached and "geometry_full" in cached:
        return cached

    n = len(points)
    with httpx.Client(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        if cached:  # macierz już jest, brakuje tylko pełnej geometrii
            result = cached
        else:
            table = _get(client, f"{OSRM_URL}/table/v1/driving/{sig}", {"annotations": "distance,duration"})
            result = {
                "distance_km": [[d / 1000 for d in row] for row in table["distances"]],
                "duration_min": [[t / 60 for t in row] for row in table["durations"]],
                # jak daleko (m) OSRM musiał przesunąć punkt, żeby trafić na drogę
                "snap_m": [round(s["distance"], 1) for s in table["sources"]],
                "snapped_to": [s.get("name", "") for s in table["sources"]],
            }
        full: dict[str, list[list[float]]] = {}
        for i in range(n):
            for j in range(i + 1, n):
                pair = _signature([points[i], points[j]])
                route = _get(client, f"{OSRM_URL}/route/v1/driving/{pair}", {"overview": "full", "geometries": "geojson"})
                # 5 miejsc po przecinku ≈ 1 m dokładności
                full[f"{i}-{j}"] = [[round(lat, 5), round(lon, 5)] for lon, lat in route["routes"][0]["geometry"]["coordinates"]]
                time.sleep(1.0)  # zasady serwera demo OSRM: max 1 zapytanie/s

    result["geometry_full"] = full
    result["geometry"] = {k: simplify(v, 0.002) for k, v in full.items()}
    result["fetched_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    cache[sig] = result
    _save_cache(cache)
    return result
