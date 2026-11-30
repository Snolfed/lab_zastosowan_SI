"""Fragmenty kodu na plansze pokazu, czytane z plików projektu, więc zawsze aktualne."""
from __future__ import annotations

import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# Fragment to linie od `start` do `end` (początki linii bez wcięcia); `mark` to początki linii do podświetlenia.
SNIPPETS = [
    {"title": "Parametry algorytmu", "note": "Wartości domyślne. Każdą można zmienić w ustawieniach przebiegu.",
     "file": "evo/ga.py", "start": "@dataclass(frozen=True)", "end": "seed: int",
     "mark": ["population:", "crossover_rate:", "mutation_rate:", "tournament:"]},
    {"title": "Funkcja celu", "note": "Suma odległości na trasie od startu przez wszystkie obiekty i z powrotem. Im krócej, tym lepiej.",
     "file": "evo/ga.py", "start": "def route_length", "end": "return sum(", "mark": ["return sum("]},
    {"title": "Krzyżowanie OX", "note": "Odcinek od rodzica A, reszta w kolejności z B, więc żaden obiekt się nie powtarza.",
     "file": "evo/ga.py", "start": "def order_crossover", "end": "return tuple(child)",
     "mark": ["segment = a[", "child[i : j + 1] = segment", "fill = iter("]},
    {"title": "Mutacja przez inwersję", "note": "Odwraca fragment trasy, tak jak ruch 2-opt.",
     "file": "evo/ga.py", "start": "def inversion_mutation", "end": "return out", "mark": ["out = genes[:i]"]},
    {"title": "Nowe pokolenie: elita, turniej, krzyżowanie", "note": "Elita przechodzi bez zmian. Rodziców pozostałych tras wybiera turniej.",
     "file": "evo/ga.py", "start": "ranked = sorted(pop", "end": "detail.update(tournament_b",
     "mark": ["nxt = ranked[", "pa, ta = tournament(", "genes, cx = CROSSOVER_FN"]},
    {"title": "Nowe pokolenie: mutacja bez kopii", "note": "Kopia trasy z nowego pokolenia musi zostać zmutowana. Próbuje do 10 razy.",
     "file": "evo/ga.py", "start": "mutate = rng.random()", "end": "pop = nxt",
     "mark": ["forced = ", "genes, mx = MUTATION_FN"]},
    {"title": "Przegląd zupełny", "note": "Sprawdza wszystkie trasy, więc dowodzi, że wynik jest najkrótszy.",
     "file": "evo/analysis.py", "start": "def exhaustive", "end": "}",
     "mark": ["({\"genes\"", "\"optimum\": tours[0]"]},
    {"title": "Rozmowa z Gemini", "note": "Schemat wymusza odpowiedź w formacie JSON, a podsumowanie rozumowania trafia do logu.",
     "file": "ai/gemini.py", "start": "body = {", "end": "resp = client.post(",
     "mark": ["\"responseMimeType\"", "\"responseSchema\"", "\"thinkingConfig\""]},
]


def load_snippets() -> list[dict]:
    out = []
    for s in SNIPPETS:
        source = (ROOT / s["file"]).read_text(encoding="utf-8").splitlines()
        first = next(i for i, line in enumerate(source) if line.lstrip().startswith(s["start"]))
        last = next(i for i in range(first, len(source)) if source[i].lstrip().startswith(s["end"]))
        code = textwrap.dedent("\n".join(source[first : last + 1])).split("\n")
        out.append({
            "title": s["title"], "note": s["note"], "file": s["file"], "line": first + 1,
            "code": [{"text": line, "mark": line.lstrip().startswith(tuple(s["mark"]))} for line in code],
        })
    return out
