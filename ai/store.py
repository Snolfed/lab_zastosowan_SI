"""Aktualny zbiór danych (data/sites.json) i logi rozmów z AI (logs/*.json)."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

from evo.jsonio import write_json

ROOT = Path(__file__).resolve().parent.parent
SITES_PATH = ROOT / "data" / "sites.json"
LOGS_DIR = ROOT / "logs"


def load_sites() -> dict:
    return json.loads(SITES_PATH.read_text(encoding="utf-8"))


def save_sites(dataset: dict) -> None:
    write_json(SITES_PATH, dataset, indent=2)


def write_log(entry: dict) -> str:
    """Zapisuje pełny zapis rozmowy (prompt, odpowiedź, walidacja). Zwraca nazwę pliku."""
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    model = re.sub(r"[^A-Za-z0-9.-]", "_", entry.get("model", "ai"))
    name = f"{stamp}_{model}.json"
    write_json(LOGS_DIR / name, entry, indent=2)
    return name


def list_logs() -> list[dict]:
    if not LOGS_DIR.exists():
        return []
    items = []
    for path in sorted(LOGS_DIR.glob("*.json"), reverse=True):
        data = json.loads(path.read_text(encoding="utf-8"))
        items.append({
            "file": path.name,
            "provider": data.get("provider"),
            "model": data.get("model"),
            "timestamp": data.get("timestamp"),
            "accepted": data.get("accepted", False),
            "selection": data.get("selection"),
        })
    return items


def read_log(name: str) -> dict:
    path = (LOGS_DIR / name).resolve()
    if path.parent != LOGS_DIR.resolve() or not path.exists():
        raise FileNotFoundError(name)
    return json.loads(path.read_text(encoding="utf-8"))


def compare_logs() -> list[dict]:
    """Odpowiedzi wszystkich rozmów z AI: które obiekty model wybrał i jak daleko od Wikidata i OpenStreetMap był każdy punkt."""
    answers = []
    for path in sorted(LOGS_DIR.glob("*.json")) if LOGS_DIR.exists() else []:
        log = json.loads(path.read_text(encoding="utf-8"))
        sites, report = log.get("sites") or [], {v["id"]: v for v in log.get("verification") or []}
        if not sites:
            continue
        rows = []
        for site in sites:
            v = report.get(site["id"], {})
            rows.append({
                "city": site["city"], "unesco_id": site["unesco_id"], "status": v.get("status", "n/a"),
                "wikidata": v.get("wikidata", {}).get("status", "n/a"), "wikidata_km": v.get("wikidata", {}).get("distance_km"),
                "nominatim": v.get("nominatim", {}).get("status", "n/a"), "nominatim_km": v.get("nominatim", {}).get("distance_km"),
            })
        answers.append({
            "file": path.name, "provider": log.get("provider"), "model": log.get("model"), "timestamp": log.get("timestamp"),
            "accepted": log.get("accepted", False), "selection": log.get("selection"), "sites": rows,
        })
    return answers
