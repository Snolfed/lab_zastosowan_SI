"""Aktualny zbiór danych (data/sites.json) i logi rozmów z AI (logs/*.json)."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITES_PATH = ROOT / "data" / "sites.json"
LOGS_DIR = ROOT / "logs"


def load_sites() -> dict:
    return json.loads(SITES_PATH.read_text(encoding="utf-8"))


def save_sites(dataset: dict) -> None:
    SITES_PATH.parent.mkdir(parents=True, exist_ok=True)
    SITES_PATH.write_text(json.dumps(dataset, ensure_ascii=False, indent=2), encoding="utf-8")


def write_log(entry: dict) -> str:
    """Zapisuje pełny zapis rozmowy (prompt, odpowiedź, walidacja). Zwraca nazwę pliku."""
    LOGS_DIR.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    model = re.sub(r"[^A-Za-z0-9.-]", "_", entry.get("model", "ai"))
    name = f"{stamp}_{model}.json"
    (LOGS_DIR / name).write_text(json.dumps(entry, ensure_ascii=False, indent=2), encoding="utf-8")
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
        })
    return items


def read_log(name: str) -> dict:
    path = (LOGS_DIR / name).resolve()
    if path.parent != LOGS_DIR.resolve() or not path.exists():
        raise FileNotFoundError(name)
    return json.loads(path.read_text(encoding="utf-8"))
