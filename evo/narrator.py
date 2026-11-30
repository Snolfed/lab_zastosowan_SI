"""Zamienia przebieg ewolucji na „tok myśli” algorytmu — krótkie wpisy po polsku."""
from __future__ import annotations

STAGNATION_STEP = 15  # co ile pokoleń bez poprawy zgłaszać stagnację

OP_NAMES = {"inversion": "inwersja", "swap": "zamiana"}


def km(x: float) -> str:
    return f"{x:.1f}".replace(".", ",") + " km"


def pct(x: float) -> str:
    return f"{x:.1f}".replace(".", ",") + "%"


def plural(n: int, one: str, few: str, many: str) -> str:
    """Polska odmiana: 1 trasa, 2 trasy, 5 tras, 22 trasy, 12 tras."""
    if n == 1:
        return f"{n} {one}"
    if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14):
        return f"{n} {few}"
    return f"{n} {many}"


class Narrator:
    def __init__(self, run: dict, optimum: float, total: int):
        self.run = run
        self.optimum = optimum
        self.ind = run["individuals"]
        self.total = total  # liczba wszystkich możliwych tras

    def origin(self, ind: dict) -> str:
        """Rodzice i operatory w jednej linii, np. „#24 × #10 → #35, OX + inwersja”."""
        parents = " × ".join(f"#{i}" for i in ind["parents"])
        ops = " + ".join(OP_NAMES.get(op, op) for op in ind["op"].split("+"))
        return f"{parents} → #{ind['id']}, {ops}"

    def messages(self) -> list[dict]:
        out: list[dict] = []
        gens = self.run["generations"]
        p = self.run["params"]
        record = None
        last_improvement = 0
        optimum_reported = collapse_reported = False

        for g in gens:
            n, best = g["gen"], self.ind[str(g["best_id"])]
            if n == 0:
                out.append({"gen": 0, "kind": "init",
                            "title": f"Start: {plural(p['population'], 'losowa trasa', 'losowe trasy', 'losowych tras')}",
                            "text": f"Najlepsza {km(g['best'])}, ziarno {self.run['seed']}"})
                record = g["best"]
            elif g["improved"]:
                out.append({"gen": n, "kind": "record", "id": best["id"], "gain": f"−{km(record - g['best'])}",
                            "title": f"Rekord: {km(g['best'])}", "text": self.origin(best)})
                record, last_improvement = g["best"], n
            elif not optimum_reported and (n - last_improvement) % STAGNATION_STEP == 0:
                out.append({"gen": n, "kind": "stagnation",
                            "title": f"Bez poprawy od {n - last_improvement} pokoleń",
                            "text": f"Unikalne trasy: {g['unique']}/{p['population']}"})

            if not optimum_reported and g["best"] <= self.optimum + 1e-6:
                optimum_reported = True
                out.append({"gen": n, "kind": "optimum",
                            "title": "Optimum globalne", "text": "Krótszej trasy nie ma"})
            if not collapse_reported and n > 0 and g["unique"] < p["population"] and g["unique"] <= max(2, p["population"] // 5):
                collapse_reported = True
                out.append({"gen": n, "kind": "warn",
                            "title": "Populacja zbiegła", "text": f"Unikalne trasy: {g['unique']}/{p['population']}"})
            out.append({"gen": n, "kind": "gen", "text": (
                f"Pokolenie {n}: najlepsza {km(g['best'])} · średnia {km(g['mean'])} · "
                f"unikalnych {g['unique']}/{p['population']}" + (f" · nowych {g['born']}" if n else "")
            )})

        last = gens[-1]
        final = self.run["best"]
        gap = final["length"] - self.optimum
        verdict = "optimum" if gap <= 1e-6 else f"{km(gap)} ({pct(100 * gap / self.optimum)}) do optimum"
        out.append({"gen": last["gen"], "kind": "summary", "title": f"Koniec: {km(final['length'])}, {verdict}",
                    "text": f"Odwiedzone trasy: {self.run['explored']} ze {self.total}"})
        return out
