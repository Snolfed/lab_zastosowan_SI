"""Zamienia przebieg ewolucji na „tok myśli” algorytmu — zdania po polsku."""
from __future__ import annotations

STAGNATION_STEP = 15  # co ile pokoleń bez poprawy zgłaszać stagnację

OP_NAMES = {
    "OX": "krzyżowanie porządkowe OX",
    "PMX": "krzyżowanie PMX",
    "inversion": "mutację przez inwersję",
    "swap": "mutację przez zamianę",
}


def km(x: float) -> str:
    return f"{x:,.1f}".replace(",", " ").replace(".", ",") + " km"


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
    def __init__(self, run: dict, names: list[str], optimum: float | None, total: int):
        self.run = run
        self.names = names
        self.optimum = optimum
        self.ind = run["individuals"]
        self.start = run["start"]
        self.total = total  # liczba wszystkich możliwych tras

    def route(self, genes: list[int]) -> str:
        return " → ".join(self.names[k] for k in (self.start, *genes, self.start))

    def seq(self, genes: list[int]) -> str:
        return "[" + " → ".join(self.names[k] for k in genes) + "]"

    def origin(self, ind: dict) -> str:
        """Opis, skąd wziął się osobnik — operator po operatorze."""
        if ind["op"] == "init":
            return f"#{ind['id']} został wylosowany w populacji początkowej."
        d, parts = ind["detail"], []
        a = self.ind[str(ind["parents"][0])] if str(ind["parents"][0]) in self.ind else None
        a_len = f" ({km(a['length'])})" if a else ""
        parts.append(f"Turniej wybrał rodzica #{ind['parents'][0]}{a_len} spośród {', '.join('#' + str(i) for i in d['tournament_a'])}.")
        if "crossover" in d:
            cx = d["crossover"]
            b_id = ind["parents"][1]
            b = self.ind.get(str(b_id))
            i, j = cx["cut"]
            how = (
                "resztę obiektów dopisałem w kolejności, w jakiej występują u drugiego rodzica"
                if "OX" in ind["op"]
                else "pozostałe geny przeniosłem z drugiego rodzica z odwzorowaniem PMX, żeby nie powtórzyć żadnego obiektu"
            )
            parts.append(
                f"Zastosowałem {OP_NAMES['OX' if 'OX' in ind['op'] else 'PMX']} z rodzicem #{b_id}"
                f"{' (' + km(b['length']) + ')' if b else ''}: odcinek {self.seq(cx['segment'])} (geny {i + 1}–{j + 1}) "
                f"wziąłem od #{ind['parents'][0]}, {how}."
            )
        if "mutation" in d:
            mx = d["mutation"]
            i, j = mx["positions"]
            if mx.get("forced"):
                parts.append("Wynik był kopią trasy już obecnej w pokoleniu, więc wymusiłem mutację.")
            if "reversed" in mx:
                parts.append(f"Potem mutacja przez inwersję odwróciła odcinek {self.seq(mx['reversed'])} (geny {i + 1}–{j + 1}).")
            else:
                s1, s2 = (self.names[k] for k in mx["swapped"])
                parts.append(f"Potem mutacja przez zamianę zamieniła miejscami {s1} i {s2} (geny {i + 1} i {j + 1}).")
        return " ".join(parts)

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
                out.append({"gen": 0, "kind": "init", "text": (
                    f"Losuję {p['population']} tras startowych (ziarno {self.run['seed']}). "
                    f"Najlepsza na start: #{best['id']}, {km(g['best'])}; najgorsza: {km(g['worst'])}. "
                    f"Unikalnych tras: {g['unique']}/{p['population']}."
                )})
                record = g["best"]
            elif g["improved"]:
                gain = record - g["best"]
                out.append({"gen": n, "kind": "record", "id": best["id"], "text": (
                    f"Nowy rekord! #{best['id']}: {km(g['best'])} (−{km(gain)}, −{pct(100 * gain / record)}). "
                    + self.origin(best)
                    + f" Trasa: {self.route(best['genes'])}."
                )})
                record, last_improvement = g["best"], n
            elif not optimum_reported and (n - last_improvement) % STAGNATION_STEP == 0:
                out.append({"gen": n, "kind": "stagnation", "text": (
                    f"Od {n - last_improvement} pokoleń nie znalazłem lepszej trasy. "
                    f"Różnorodność: {g['unique']}/{p['population']} unikalnych tras, odchylenie {km(g['std'])}."
                )})

            if self.optimum is not None and not optimum_reported and g["best"] <= self.optimum + 1e-6:
                optimum_reported = True
                out.append({"gen": n, "kind": "optimum", "text": (
                    f"To optimum globalne — przegląd zupełny wszystkich tras potwierdza, że krótszej nie ma "
                    f"({km(self.optimum)}). Odwiedziłem dotąd {plural(g['explored'], 'trasę', 'różne trasy', 'różnych tras')}. "
                    "Kolejne pokolenia mogą już tylko to potwierdzić."
                )})
            if not collapse_reported and n > 0 and g["unique"] <= max(2, p["population"] // 5):
                collapse_reported = True
                out.append({"gen": n, "kind": "warn", "text": (
                    f"Populacja zbiegła: liczba unikalnych tras spadła do {g['unique']}. "
                    "Dalsze zmiany wnosi głównie mutacja."
                )})
            out.append({"gen": n, "kind": "gen", "text": (
                f"Pokolenie {n}: najlepsza {km(g['best'])} · średnia {km(g['mean'])} · "
                f"unikalnych {g['unique']}/{p['population']}" + (f" · nowych {g['born']}" if n else "")
            )})

        last = gens[-1]
        final = self.run["best"]
        verdict = ""
        if self.optimum is not None:
            gap = final["length"] - self.optimum
            verdict = " To optimum globalne." if gap <= 1e-6 else f" Do optimum brakuje {km(gap)} ({pct(100 * gap / self.optimum)})."
        out.append({"gen": last["gen"], "kind": "summary", "text": (
            f"Koniec po {last['gen']} pokoleniach. Najlepsza trasa (#{final['id']}, znaleziona w pokoleniu "
            f"{self.run['best_found_at']}): {self.route(final['genes'])} = {km(final['length'])}.{verdict} "
            f"Oceniłem {plural(self.run['evaluations'], 'osobnika', 'osobniki', 'osobników')}, "
            f"odwiedzając {plural(self.run['explored'], 'trasę', 'różne trasy', 'różnych tras')} z {self.total} możliwych."
        )})
        return out
