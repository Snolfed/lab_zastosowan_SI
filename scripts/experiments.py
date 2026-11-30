"""Eksperymenty z parametrami algorytmu ewolucyjnego (dane do dokumentacji).

Uruchomienie:  .venv/bin/python scripts/experiments.py [--reuse]   →   docs/data/*.csv, docs/data/summary.json
               (--reuse: przeglądy i siatkę wczytuje z poprzednich plików CSV, liczy resztę)

Dla każdej konfiguracji AE jest uruchamiany wiele razy z kolejnymi ziarnami. Przebieg kończy
się w pokoleniu, w którym pojawiło się optimum (znane z przeglądu zupełnego), albo po limicie
pokoleń. Mierzymy:
  * skuteczność — odsetek przebiegów, które znalazły optimum w limicie pokoleń,
  * koszt — liczbę ocenionych tras (wywołań funkcji celu) do znalezienia optimum,
  * P(≤30), P(≤60) — szansę na optimum przy budżecie 30 / 60 ocen (¼ / ½ przestrzeni).
Punkt odniesienia to przeszukiwanie losowe tej samej przestrzeni 120 tras.
"""
from __future__ import annotations

import csv
import itertools
import json
import math
import random
import statistics
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, replace
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ai.store import load_sites  # noqa: E402
from evo.analysis import exhaustive  # noqa: E402
from evo.ga import Params, evolve, route_length  # noqa: E402
from evo.geo import haversine_matrix, osrm_data  # noqa: E402

OUT = ROOT / "docs" / "data"
START = next(i for i, s in enumerate(load_sites()["sites"]) if s["city"] == "Kraków")  # kolejność obiektów zależy od odpowiedzi AI
BASE = Params()  # parametry domyślne aplikacji
BUDGETS = (30, 60)
RUNS_SWEEP = 500
RUNS_GRID = 200
RUNS_CONFIRM = 2000


def matrices() -> dict[str, list[list[float]]]:
    sites = load_sites()["sites"]
    points = [(s["lat"], s["lon"]) for s in sites]
    return {"road": osrm_data(points)["distance_km"], "haversine": haversine_matrix(points)}


# --- pomiar jednej konfiguracji --------------------------------------------------------------

def _runs(args: tuple) -> list[tuple[bool, int, int]]:
    dist, params, seeds, optimum = args
    out = []
    for seed in seeds:
        r = evolve(dist, START, replace(params, seed=seed), record=False, stop_at=optimum)
        hit = r["best"]["length"] <= optimum + 1e-6
        out.append((hit, r["evaluations_to_best"] if hit else r["evaluations"], r["best_found_at"]))
    return out


def measure(pool, dist, params: Params, runs: int, optimum: float, first_seed: int = 1) -> dict:
    seeds = list(range(first_seed, first_seed + runs))
    chunks = [seeds[k::8] for k in range(8)]
    results = [x for part in pool.map(_runs, [(dist, params, c, optimum) for c in chunks]) for x in part]
    return summarize([r[0] for r in results], [r[1] for r in results], [r[2] for r in results if r[0]])


def raw_evals(pool, dist, params: Params, runs: int, optimum: float) -> list[int | None]:
    seeds = list(range(200_001, 200_001 + runs))
    parts = pool.map(_runs, [(dist, params, seeds[k::8], optimum) for k in range(8)])
    return [e if h else None for part in parts for h, e, _ in part]


def ecdf(evals: list[int | None], upto: int = 150) -> list[float]:
    """P(optimum znalezione po ≤ k ocenach) dla k = 1..upto."""
    return [sum(1 for e in evals if e is not None and e <= k) / len(evals) for k in range(1, upto + 1)]


def summarize(hits: list[bool], evals: list[int], gens: list[int] | None = None) -> dict:
    ok = [e for h, e in zip(hits, evals) if h]
    q = statistics.quantiles(ok, n=10) if len(ok) > 1 else [math.nan] * 9
    return {
        "runs": len(hits),
        "success": sum(hits) / len(hits),
        "evals_mean": statistics.fmean(ok) if ok else math.nan,
        "evals_median": statistics.median(ok) if ok else math.nan,
        "evals_p90": q[8],
        "gens_mean": statistics.fmean(gens) if gens else math.nan,
        **{f"p_le_{b}": sum(1 for h, e in zip(hits, evals) if h and e <= b) / len(hits) for b in BUDGETS},
    }


# --- przeszukiwanie losowe (punkt odniesienia) ----------------------------------------------------

def random_search(dist, optimum: float, runs: int, replacement: bool) -> dict:
    others = [k for k in range(len(dist)) if k != START]
    tours = list(itertools.permutations(others))
    evals = []
    for seed in range(1, runs + 1):
        rng = random.Random(seed)
        order = (rng.choice(tours) for _ in itertools.count()) if replacement else iter(rng.sample(tours, len(tours)))
        for k, t in enumerate(order, 1):
            if route_length(START, t, dist) <= optimum + 1e-6:
                evals.append(k)
                break
    return summarize([True] * runs, evals)


# --- przebiegi z zapisem pokoleń (krzywe zbieżności) -----------------------------------------------

def convergence(dist, params: Params, runs: int) -> list[dict]:
    rows = []
    per_gen: list[list[tuple[float, float]]] = [[] for _ in range(params.generations + 1)]
    for seed in range(1, runs + 1):
        r = evolve(dist, START, replace(params, seed=seed))
        best = math.inf
        for g in r["generations"]:
            best = min(best, g["best"])
            per_gen[g["gen"]].append((best, g["mean"]))
    for gen, vals in enumerate(per_gen):
        rows.append({"gen": gen, "best": statistics.fmean(v[0] for v in vals), "mean": statistics.fmean(v[1] for v in vals)})
    return rows


def read_csv(name: str) -> list[dict]:
    with open(OUT / name, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _typed(row: dict) -> dict:
    """Wiersz CSV siatki z powrotem z właściwymi typami."""
    out = dict(row)
    for k in ("population", "tournament", "elite", "runs"):
        out[k] = int(row[k])
    for k in ("crossover_rate", "mutation_rate", "success", "evals_mean", "evals_median", "evals_p90", "gens_mean", "p_le_30", "p_le_60"):
        out[k] = float(row[k])
    return out


def write_csv(name: str, rows: list[dict]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / name, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        for row in rows:
            w.writerow({k: (round(v, 4) if isinstance(v, float) else v) for k, v in row.items()})


SWEEPS = {
    "population": [4, 6, 8, 10, 14, 20, 30, 50],
    "crossover_rate": [0.0, 0.25, 0.5, 0.75, 0.85, 1.0],
    "mutation_rate": [0.0, 0.1, 0.2, 0.35, 0.5, 0.75, 1.0],
    "tournament": [1, 2, 3, 4, 5, 7],
    "elite": [0, 1, 2, 4],
}

GRID = {
    "population": [4, 6, 8, 10, 14, 20],
    "crossover_rate": [0.5, 0.7, 0.85, 1.0],
    "mutation_rate": [0.2, 0.35, 0.5, 0.75],
    "tournament": [2, 3, 4],
    "elite": [1, 2],
    "crossover": ["OX", "PMX"],
    "mutation": ["inversion", "swap"],
}


def main() -> None:
    t0 = time.time()
    M = matrices()
    dist = M["road"]
    ex = {m: exhaustive(d, START) for m, d in M.items()}
    optimum = ex["road"]["optimum"]["length"]
    summary: dict = {"start": START, "base": asdict(BASE), "budgets": BUDGETS}

    # optimum nie zależy od obiektu startowego (trasa jest zamknięta)
    summary["optimum_by_start"] = {
        m: [round(exhaustive(d, s)["optimum"]["length"], 4) for s in range(len(d))] for m, d in M.items()
    }
    summary["exhaustive"] = {
        m: {"optimum": e["optimum"], "worst": e["worst"], "mean": statistics.fmean(e["lengths"]),
            "optimal_count": sum(1 for x in e["lengths"] if x <= e["optimum"]["length"] + 1e-6)}
        for m, e in ex.items()
    }
    write_csv("lengths_road.csv", [{"rank": k + 1, "length": x} for k, x in enumerate(ex["road"]["lengths"])])

    summary["random"] = {
        "without_replacement": random_search(dist, optimum, 5000, replacement=False),
        "with_replacement": random_search(dist, optimum, 5000, replacement=True),
    }
    print("losowe:", summary["random"], flush=True)

    keys = list(GRID)
    reuse = "--reuse" in sys.argv and (OUT / "grid.csv").exists()
    with ProcessPoolExecutor() as pool:
        if reuse:  # przeglądy i siatka z poprzedniego uruchomienia (liczą się ~12 min)
            grid = [_typed(r) for r in read_csv("grid.csv")]
            print("siatka wczytana z grid.csv", flush=True)
        else:
            # 1. jeden parametr naraz, reszta domyślna
            rows = []
            for name, values in SWEEPS.items():
                for v in values:
                    params = replace(BASE, **{name: v})
                    if name == "tournament" and v > params.population:
                        continue
                    rows.append({"param": name, "value": v, **measure(pool, dist, params, RUNS_SWEEP, optimum)})
            for cx, mut in itertools.product(["OX", "PMX"], ["inversion", "swap"]):
                rows.append({"param": "operators", "value": f"{cx}+{mut}", **measure(pool, dist, replace(BASE, crossover=cx, mutation=mut), RUNS_SWEEP, optimum)})
            for unique in (True, False):
                rows.append({"param": "unique", "value": int(unique), **measure(pool, dist, replace(BASE, unique=unique), RUNS_SWEEP, optimum)})
            for metric in ("road", "haversine"):
                rows.append({"param": "metric", "value": metric, **measure(pool, M[metric], BASE, RUNS_SWEEP, ex[metric]["optimum"]["length"])})
            write_csv("sweeps.csv", rows)
            for name in SWEEPS:
                write_csv(f"sweep_{name}.csv", [{k: v for k, v in r.items() if k != "param"} for r in rows if r["param"] == name])
            print(f"przeglądy: {time.time() - t0:.0f} s", flush=True)

            # 2. siatka wszystkich kombinacji — szukamy najtańszej niezawodnej konfiguracji
            grid = []
            for combo in itertools.product(*GRID.values()):
                params = replace(BASE, **dict(zip(keys, combo)))
                if params.tournament > params.population or params.elite >= params.population:
                    continue
                grid.append({**dict(zip(keys, combo)), **measure(pool, dist, params, RUNS_GRID, optimum)})
            grid.sort(key=lambda r: (-r["success"], r["evals_mean"]))
            write_csv("grid.csv", grid)
            print(f"siatka ({len(grid)} konfiguracji): {time.time() - t0:.0f} s", flush=True)

        # 3. potwierdzenie na nowych ziarnach (bez efektu wyboru na tych samych ziarnach) —
        #    najlepsza konfiguracja każdego rodzaju, a nie 10 niemal identycznych wariantów jednej
        picks = {
            "best": grid[0],
            "best_ga": next(r for r in grid if r["tournament"] < r["population"]),
            "best_large": next(r for r in grid if r["population"] >= 10),
            "best_swap": next(r for r in grid if r["mutation"] == "swap"),
            "default": {k: getattr(BASE, k) for k in keys},
        }
        confirm = []
        for name, r in picks.items():
            params = replace(BASE, **{k: r[k] for k in keys})
            confirm.append({"kind": name, **{k: r[k] for k in keys}, **measure(pool, dist, params, RUNS_CONFIRM, optimum, first_seed=100_001)})
        write_csv("confirm.csv", confirm)
        conf = {c["kind"]: c for c in confirm}
        summary["best_config"] = conf["best"]
        summary["best_ga_config"] = conf["best_ga"]
        summary["default_config"] = conf["default"]
        cfg = {name: replace(BASE, **{k: c[k] for k in keys}) for name, c in conf.items()}

        # 4. rozkład kosztu: P(optimum po ≤ k ocenach)
        series = {name: raw_evals(pool, dist, cfg[name], RUNS_CONFIRM, optimum) for name in ("best", "best_ga", "default")}
    others = [k for k in range(len(dist)) if k != START]
    tours = list(itertools.permutations(others))
    rand = []
    for seed in range(1, RUNS_CONFIRM + 1):
        order = random.Random(seed).sample(tours, len(tours))
        rand.append(next(k for k, t in enumerate(order, 1) if route_length(START, t, dist) <= optimum + 1e-6))
    series["random"] = rand
    curves_ecdf = {k: ecdf(v) for k, v in series.items()}
    write_csv("ecdf.csv", [{"k": k + 1, **{name: c[k] for name, c in curves_ecdf.items()}} for k in range(150)])

    # 5. krzywe zbieżności (średnio ze 100 przebiegów)
    curves = {
        "default": BASE,
        "best": cfg["best"],
        "best_ga": cfg["best_ga"],
        "no_mutation": replace(BASE, mutation_rate=0.0, unique=False),
    }
    summary["curves"] = {k: asdict(v) for k, v in curves.items()}
    data = {k: convergence(dist, replace(v, generations=30), 100) for k, v in curves.items()}
    write_csv("convergence.csv", [
        {"gen": g, **{f"{k}_best": data[k][g]["best"] for k in curves}, **{f"{k}_mean": data[k][g]["mean"] for k in curves}}
        for g in range(31)
    ])
    summary["elapsed_s"] = round(time.time() - t0, 1)
    (OUT / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"gotowe w {summary['elapsed_s']} s", flush=True)


if __name__ == "__main__":
    main()
