"""Weryfikacja wyników AE: przegląd zupełny i wielokrotne uruchomienia."""
from __future__ import annotations

import itertools
import statistics
from dataclasses import replace

from .ga import Params, evolve, route_length

TOLERANCE_KM = 1e-6


def exhaustive(dist: list[list[float]], start: int) -> dict:
    """Wszystkie (n-1)! tras z ustalonym startem, posortowane od najkrótszej."""
    if start not in range(len(dist)):
        raise ValueError("Niepoprawny obiekt startowy.")
    others = [k for k in range(len(dist)) if k != start]
    tours = sorted(
        ({"genes": list(p), "length": route_length(start, p, dist)} for p in itertools.permutations(others)),
        key=lambda t: t["length"],
    )
    return {
        "count": len(tours),
        "optimum": tours[0],
        "worst": tours[-1],
        "top": tours[:10],
        "lengths": [t["length"] for t in tours],
    }


def rank_of(length: float, lengths: list[float]) -> int:
    """Miejsce trasy o danej długości w rankingu wszystkich tras (1 = optimum)."""
    return 1 + sum(1 for x in lengths if x < length - TOLERANCE_KM)


def benchmark(dist: list[list[float]], start: int, params: Params, runs: int, optimum: float) -> dict:
    """Uruchamia AE `runs` razy z kolejnymi ziarnami i liczy skuteczność."""
    base = params.seed if params.seed is not None else 1
    results = [evolve(dist, start, replace(params, seed=base + r), record=False) for r in range(runs)]
    hits = [r for r in results if r["best"]["length"] <= optimum + TOLERANCE_KM]
    gaps = [100 * (r["best"]["length"] - optimum) / optimum for r in results]
    return {
        "runs": runs,
        "seeds": [base, base + runs - 1],
        "success": len(hits),
        "success_rate": len(hits) / runs,
        "mean_gap_pct": statistics.fmean(gaps),
        "max_gap_pct": max(gaps),
        "mean_found_at": statistics.fmean(r["best_found_at"] for r in hits) if hits else None,
        "mean_evals_to_best": statistics.fmean(r["evaluations_to_best"] for r in hits) if hits else None,
        "mean_explored": statistics.fmean(r["explored"] for r in results),
        "mean_evaluations": statistics.fmean(r["evaluations"] for r in results),
    }
