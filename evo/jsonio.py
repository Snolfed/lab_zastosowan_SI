"""Bezpieczny zapis plików JSON i odczyt plików cache."""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path


def write_json(path: Path, data, indent: int | None = None) -> None:
    """Zapisuje do pliku tymczasowego i podmienia nim stary, więc przerwany zapis nie zostawia uciętego pliku."""
    text = json.dumps(data, ensure_ascii=False, indent=indent)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def read_cache(path: Path) -> dict:
    """Cache da się pobrać od nowa, więc brak pliku lub uszkodzony plik oznacza pusty cache."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}
