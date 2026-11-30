"""Algorytm ewolucyjny (genetyczny) dla zamkniętej trasy objazdowej (TSP).

Reprezentacja
    Obiekt startowy jest ustalony. Chromosom to permutacja pozostałych
    obiektów, a trasa to: start → chromosom → start. Dla 6 obiektów
    przestrzeń rozwiązań ma 5! = 120 tras.

Funkcja przystosowania
    Długość trasy liczona z macierzy odległości z zachowaniem kierunku
    (minimalizacja; macierz drogowa może być niesymetryczna).

Operatory
    selekcja turniejowa, krzyżowanie OX lub PMX, mutacja przez inwersję
    lub zamianę, elitaryzm oraz eliminacja duplikatów (potomek identyczny
    z osobnikiem już obecnym w nowym pokoleniu jest dodatkowo mutowany),
    która chroni małą populację przed przedwczesną zbieżnością.

Każdy osobnik dostaje numer i zapis pochodzenia (rodzice, operator, punkty
cięcia), dzięki czemu interfejs może narysować drzewo genealogiczne.
"""
from __future__ import annotations

import math
import random
import statistics
from dataclasses import asdict, dataclass, field

CROSSOVERS = ("OX", "PMX")
MUTATIONS = ("inversion", "swap")
MAX_INDIVIDUALS = 20_000  # przebieg trzyma w pamięci każdego osobnika (ok. 2 KB), a laptop ma 4 GB RAM


@dataclass(frozen=True)
class Params:
    population: int = 14
    generations: int = 100
    crossover_rate: float = 0.85
    mutation_rate: float = 0.35
    tournament: int = 3
    elite: int = 1
    crossover: str = "OX"
    mutation: str = "inversion"
    unique: bool = True
    seed: int | None = None

    def check(self) -> None:
        if not 2 <= self.population <= 500:
            raise ValueError("Populacja musi mieć od 2 do 500 osobników.")
        if not 1 <= self.generations <= 2000:
            raise ValueError("Liczba pokoleń musi być z zakresu 1–2000.")
        if self.population * self.generations > MAX_INDIVIDUALS:
            raise ValueError(f"Populacja × pokolenia to najwyżej {MAX_INDIVIDUALS}. Zmniejsz jedną z tych wartości.")
        if not (0 <= self.crossover_rate <= 1 and 0 <= self.mutation_rate <= 1):
            raise ValueError("Prawdopodobieństwa muszą być z zakresu 0–1.")
        if not 1 <= self.tournament <= self.population:
            raise ValueError("Rozmiar turnieju musi być z zakresu 1–populacja.")
        if not 0 <= self.elite < self.population:
            raise ValueError("Elita musi być mniejsza niż populacja.")
        if self.crossover not in CROSSOVERS or self.mutation not in MUTATIONS:
            raise ValueError("Nieznany operator krzyżowania lub mutacji.")


@dataclass
class Individual:
    id: int
    genes: tuple[int, ...]
    length: float
    born: int
    op: str  # init | OX | PMX | inversion | swap | OX+inversion ...
    parents: tuple[int, ...] = ()
    detail: dict = field(default_factory=dict)


def route_length(start: int, genes: tuple[int, ...], dist: list[list[float]]) -> float:
    route = (start, *genes, start)
    return sum(dist[a][b] for a, b in zip(route, route[1:]))


# --- operatory -----------------------------------------------------------------

def _cut(n: int, rng: random.Random) -> tuple[int, int]:
    i, j = sorted(rng.sample(range(n), 2))
    return i, j


def order_crossover(a: tuple[int, ...], b: tuple[int, ...], rng: random.Random) -> tuple[tuple[int, ...], dict]:
    """OX (Davis): odcinek [i..j] z rodzica A, reszta w kolejności z B, zaczynając za odcinkiem."""
    n = len(a)
    i, j = _cut(n, rng)
    segment = a[i : j + 1]
    child: list[int | None] = [None] * n
    child[i : j + 1] = segment
    order = [b[(j + 1 + k) % n] for k in range(n)]
    fill = iter(g for g in order if g not in segment)
    for k in range(n):
        pos = (j + 1 + k) % n
        if child[pos] is None:
            child[pos] = next(fill)
    return tuple(child), {"cut": [i, j], "segment": list(segment)}  # type: ignore[arg-type]


def pmx_crossover(a: tuple[int, ...], b: tuple[int, ...], rng: random.Random) -> tuple[tuple[int, ...], dict]:
    """PMX: odcinek [i..j] z A; geny B z odcinka trafiają na miejsca wg odwzorowania A↔B."""
    n = len(a)
    i, j = _cut(n, rng)
    child: list[int | None] = [None] * n
    child[i : j + 1] = a[i : j + 1]
    segment = set(a[i : j + 1])
    for k in range(i, j + 1):
        gene = b[k]
        if gene in segment:
            continue
        pos = k
        while i <= pos <= j:
            pos = b.index(a[pos])
        child[pos] = gene
    for k in range(n):
        if child[k] is None:
            child[k] = b[k]
    return tuple(child), {"cut": [i, j], "segment": list(a[i : j + 1])}  # type: ignore[arg-type]


def inversion_mutation(genes: tuple[int, ...], rng: random.Random) -> tuple[tuple[int, ...], dict]:
    i, j = _cut(len(genes), rng)
    out = genes[:i] + genes[i : j + 1][::-1] + genes[j + 1 :]
    return out, {"positions": [i, j], "reversed": list(genes[i : j + 1])}


def swap_mutation(genes: tuple[int, ...], rng: random.Random) -> tuple[tuple[int, ...], dict]:
    i, j = _cut(len(genes), rng)
    out = list(genes)
    out[i], out[j] = out[j], out[i]
    return tuple(out), {"positions": [i, j], "swapped": [genes[i], genes[j]]}


CROSSOVER_FN = {"OX": order_crossover, "PMX": pmx_crossover}
MUTATION_FN = {"inversion": inversion_mutation, "swap": swap_mutation}


# --- pętla ewolucyjna ----------------------------------------------------------------

def evolve(dist: list[list[float]], start: int, params: Params, *, record: bool = True, stop_at: float | None = None) -> dict:
    """Uruchamia AE. `stop_at` (np. znane optimum) kończy przebieg po pokoleniu, w którym
    trasa o tej długości się pojawiła — tak liczone są eksperymenty z wieloma ziarnami."""
    params.check()
    n = len(dist)
    if not 0 <= start < n:
        raise ValueError("Niepoprawny obiekt startowy.")
    seed = params.seed if params.seed is not None else random.randrange(1, 2**31)
    rng = random.Random(seed)
    others = [k for k in range(n) if k != start]

    registry: dict[int, Individual] = {}
    counter = 0
    explored: set[tuple[int, ...]] = set()
    best_len, evals_to_best = math.inf, 0  # ile ocen tras było potrzebnych do znalezienia najlepszej

    def make(genes: tuple[int, ...], born: int, op: str, parents: tuple[int, ...] = (), detail: dict | None = None) -> Individual:
        nonlocal counter, best_len, evals_to_best
        counter += 1
        ind = Individual(counter, genes, route_length(start, genes, dist), born, op, parents, detail or {})
        if ind.length < best_len - 1e-9:
            best_len, evals_to_best = ind.length, counter
        explored.add(genes)
        if record:
            registry[ind.id] = ind
        return ind

    def tournament(pop: list[Individual]) -> tuple[Individual, list[int]]:
        contestants = rng.sample(pop, params.tournament)
        return min(contestants, key=lambda ind: ind.length), [c.id for c in contestants]

    pop: list[Individual] = []
    distinct_possible = math.factorial(len(others))
    while len(pop) < params.population:
        genes = tuple(rng.sample(others, len(others)))
        if params.unique and genes in explored and len(explored) < distinct_possible:
            continue
        pop.append(make(genes, 0, "init"))
    generations: list[dict] = []
    best_so_far = min(pop, key=lambda ind: ind.length)
    first_best_gen = 0

    for gen in range(params.generations + 1):
        lengths = [ind.length for ind in pop]
        gen_best = min(pop, key=lambda ind: ind.length)
        improved = gen_best.length < best_so_far.length - 1e-9
        if improved:
            best_so_far, first_best_gen = gen_best, gen
        if record:
            generations.append({
                "gen": gen,
                "population": [ind.id for ind in pop],
                "best_id": gen_best.id,
                "best_so_far_id": best_so_far.id,  # bez elity może go już nie być w populacji
                "best": gen_best.length,
                "mean": statistics.fmean(lengths),
                "worst": max(lengths),
                "std": statistics.pstdev(lengths),
                "unique": len({ind.genes for ind in pop}),
                "explored": len(explored),
                "improved": improved,
                "born": sum(1 for ind in pop if ind.born == gen and gen > 0),
            })
        if gen == params.generations or (stop_at is not None and best_so_far.length <= stop_at + 1e-6):
            break

        ranked = sorted(pop, key=lambda ind: ind.length)
        nxt = ranked[: params.elite]
        taken = {ind.genes for ind in nxt}
        while len(nxt) < params.population:
            pa, ta = tournament(pop)
            pb, tb = tournament(pop)
            for _ in range(3):  # spróbuj wylosować dwóch różnych rodziców
                if pb.id != pa.id:
                    break
                pb, tb = tournament(pop)

            genes, op, parents, detail = pa.genes, [], [pa.id], {"tournament_a": ta}
            if rng.random() < params.crossover_rate:
                genes, cx = CROSSOVER_FN[params.crossover](pa.genes, pb.genes, rng)
                op.append(params.crossover)
                parents.append(pb.id)
                detail.update(tournament_b=tb, crossover=cx)
            mutate = rng.random() < params.mutation_rate
            # eliminacja duplikatów: kopia trasy już obecnej w nowym pokoleniu musi zostać zmutowana
            forced = params.unique and not mutate and genes in taken
            if mutate or forced:
                before = genes
                for _ in range(10):
                    genes, mx = MUTATION_FN[params.mutation](before, rng)
                    if not params.unique or genes not in taken:
                        break
                op.append(params.mutation)
                detail.update(mutation={**mx, "before": list(before), "forced": forced})

            # bez krzyżowania i mutacji osobnik przechodzi dalej bez zmian (ten sam numer)
            child = make(genes, gen + 1, "+".join(op), tuple(parents), detail) if op else pa
            nxt.append(child)
            taken.add(child.genes)
        pop = nxt

    result = {
        "seed": seed,
        "start": start,
        "params": asdict(params) | {"seed": seed},
        "best": _public(best_so_far),
        "best_found_at": first_best_gen,
        "evaluations": counter,
        "evaluations_to_best": evals_to_best,
        "explored": len(explored),
    }
    if record:
        result["generations"] = generations
        result["individuals"] = {str(ind.id): _public(ind) for ind in registry.values()}
    return result


def _public(ind: Individual) -> dict:
    return {
        "id": ind.id,
        "genes": list(ind.genes),
        "length": ind.length,
        "born": ind.born,
        "op": ind.op,
        "parents": list(ind.parents),
        "detail": ind.detail,
    }
