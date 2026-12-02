"""Prompt dla konwersacyjnej AI, schemat odpowiedzi i walidacja danych."""
from __future__ import annotations

import json
import random
import re

SYSTEM_PROMPT = (
    "Jesteś ekspertem od światowego dziedzictwa UNESCO i geografii Polski. "
    "Odpowiadasz wyłącznie faktami, które potrafisz potwierdzić. Współrzędne podajesz "
    "w układzie WGS84 w stopniach dziesiętnych z dokładnością co najmniej 4 miejsc po przecinku "
    "i wskazują one konkretny, rozpoznawalny punkt obiektu (np. rynek, główny budynek)."
)

SITE_COUNT = 6  # temat projektu: trasa po sześciu obiektach

PROMPT_FIELDS = (
    "\n\nDla każdego obiektu podaj:\n"
    "- id: krótki identyfikator ASCII małymi literami (np. \"krakow\"),\n"
    "- name: oficjalna polska nazwa wpisu UNESCO,\n"
    "- name_en: oficjalna angielska nazwa wpisu UNESCO,\n"
    "- city: miejscowość,\n"
    "- landmark: punkt reprezentatywny, którego dotyczą współrzędne (np. \"Rynek Główny\"),\n"
    "- unesco_id: numer referencyjny wpisu na liście UNESCO (liczba całkowita),\n"
    "- year: rok wpisu na listę,\n"
    "- criteria: kryteria wpisu, np. \"(ii)(iv)\",\n"
    "- lat, lon: współrzędne punktu reprezentatywnego (WGS84, stopnie dziesiętne),\n"
    "- description: jedno zdanie opisu po polsku.\n"
    "Zwróć wyłącznie JSON zgodny ze schematem."
)


def unesco_entries(rows: list[dict]) -> list[dict]:
    """Polskie wpisy UNESCO z wierszy Wikidata, po jednym na numer (bez części '-001' i rozszerzeń 'bis')."""
    entries: dict[int, dict] = {}
    for r in sorted(rows, key=lambda r: (r["year"] is None, r["whs"])):  # najpierw wiersz całego wpisu, z rokiem
        number = int(re.match(r"\d+", r["whs"]).group())
        place = r.get("place")  # sama etykieta bywa niejasna, np. „Stare Miasto”
        label = f"{r['label']} ({place})" if place and place not in r["label"] else r["label"]
        entries.setdefault(number, {"unesco_id": number, "label": label})
    return [entries[k] for k in sorted(entries)]


def draw_sites(entries: list[dict], seed: int) -> list[dict]:
    """Losuje obiekty do trasy. To samo ziarno i ta sama lista dają ten sam wynik."""
    return random.Random(seed).sample(entries, SITE_COUNT)


def build_prompt(drawn: list[dict]) -> str:
    return (
        "Przygotowuję trasę objazdową po polskich obiektach z Listy światowego dziedzictwa UNESCO. "
        f"Podaj dane dokładnie tych {len(drawn)} wpisów, w tej kolejności (numer wpisu, nazwa i miejscowość z Wikidata):\n"
        + "\n".join(f"{i}. nr {e['unesco_id']}: {e['label']}" for i, e in enumerate(drawn, 1))
        + "\nJeśli wpis obejmuje kilka miejsc, wybierz jedno z nich w Polsce i podaj jego dane."
        + PROMPT_FIELDS
    )


def check_drawn(sites: list[dict], drawn: list[int]) -> tuple[list[dict], list[str]]:
    """Czy AI podała dane dokładnie wylosowanych wpisów. Ustawia je w kolejności losowania (pierwszy to start)."""
    got = sorted(s["unesco_id"] for s in sites)
    if got != sorted(drawn):
        return sites, [f"AI podała wpisy {got}, a wylosowano {sorted(drawn)}."]
    return sorted(sites, key=lambda s: drawn.index(s["unesco_id"])), []


_SITE_FIELDS = {
    "id": "STRING",
    "name": "STRING",
    "name_en": "STRING",
    "city": "STRING",
    "landmark": "STRING",
    "unesco_id": "INTEGER",
    "year": "INTEGER",
    "criteria": "STRING",
    "lat": "NUMBER",
    "lon": "NUMBER",
    "description": "STRING",
}

# Schemat w formacie OpenAPI używanym przez Gemini (generationConfig.responseSchema).
RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "sites": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {k: {"type": t} for k, t in _SITE_FIELDS.items()},
                "required": list(_SITE_FIELDS),
                "propertyOrdering": list(_SITE_FIELDS),
            },
        }
    },
    "required": ["sites"],
}

# Prostokąt obejmujący Polskę (z małym marginesem).
POLAND_BBOX = {"lat": (48.9, 54.9), "lon": (14.0, 24.2)}


def extract_json(text: str) -> dict:
    """Wyciąga obiekt JSON z odpowiedzi modelu (także gdy owinął go w ```json)."""
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fenced:
        text = fenced.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("Odpowiedź AI nie zawiera obiektu JSON.")
    return json.loads(text[start : end + 1])


def validate_sites(payload: dict, expected: int = SITE_COUNT) -> tuple[list[dict], list[str]]:
    """Sprawdza strukturę i sensowność danych. Zwraca (obiekty, lista błędów)."""
    errors: list[str] = []
    sites = payload.get("sites")
    if not isinstance(sites, list):
        return [], ["Brak listy 'sites' w odpowiedzi."]
    if len(sites) != expected:
        errors.append(f"Oczekiwano {expected} obiektów, otrzymano {len(sites)}.")

    clean: list[dict] = []
    seen_ids: set[str] = set()
    seen_unesco: set[int] = set()
    for n, site in enumerate(sites, 1):
        if not isinstance(site, dict):
            errors.append(f"Obiekt {n}: to nie jest obiekt JSON.")
            continue
        missing = [k for k in _SITE_FIELDS if k not in site]
        if missing:
            errors.append(f"Obiekt {n}: brak pól {', '.join(missing)}.")
            continue
        bad_text = [k for k, t in _SITE_FIELDS.items() if t == "STRING" and not (isinstance(site[k], str) and site[k].strip())]
        if bad_text:
            errors.append(f"Obiekt {n}: puste lub nietekstowe pola {', '.join(bad_text)}.")
            continue
        try:
            lat, lon = float(site["lat"]), float(site["lon"])
            unesco_id, year = int(site["unesco_id"]), int(site["year"])
        except (TypeError, ValueError, OverflowError):
            errors.append(f"Obiekt {n} ({site.get('name')}): współrzędne, numer lub rok nie są liczbami.")
            continue
        if not (POLAND_BBOX["lat"][0] <= lat <= POLAND_BBOX["lat"][1] and POLAND_BBOX["lon"][0] <= lon <= POLAND_BBOX["lon"][1]):
            errors.append(f"{site['name']}: punkt ({lat}, {lon}) leży poza Polską.")
        if not 1978 <= year <= 2100:
            errors.append(f"{site['name']}: rok wpisu {year} jest niemożliwy (pierwsze wpisy w 1978).")
        if unesco_id in seen_unesco:
            errors.append(f"{site['name']}: numer UNESCO {unesco_id} się powtarza.")
        seen_unesco.add(unesco_id)
        sid = re.sub(r"[^a-z0-9_-]", "", str(site["id"]).lower()) or f"site{n}"
        if sid in seen_ids:
            sid = f"{sid}{n}"
        seen_ids.add(sid)
        clean.append({**site, "id": sid, "lat": lat, "lon": lon, "unesco_id": unesco_id, "year": year})
    return clean, errors
