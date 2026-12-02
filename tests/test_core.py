"""Testy jednostkowe: operatory genetyczne, funkcja celu, AE, odległości, walidacja danych AI.

Uruchomienie:  .venv/bin/python -m unittest -v
"""
import itertools
import random
import unittest
from dataclasses import replace

from ai.prompt import build_prompt, check_drawn, draw_sites, extract_json, unesco_entries, validate_sites
from ai.verify import _match_wikidata
from evo.analysis import benchmark, exhaustive, rank_of
from evo.ga import Params, evolve, inversion_mutation, order_crossover, pmx_crossover, route_length, swap_mutation
from evo.geo import haversine_km
from evo.narrator import Narrator, plural


class FixedCut:
    """Atrapa generatora: rng.sample zwraca z góry zadane punkty cięcia."""

    def __init__(self, i, j):
        self.cut = [i, j]

    def sample(self, population, k):
        return list(self.cut)


def is_permutation(child, parent):
    return sorted(child) == sorted(parent)


class TestOperators(unittest.TestCase):
    # Przykłady podręcznikowe (Goldberg / Eiben & Smith), cięcie po 3. i 7. genie.
    P1 = (1, 2, 3, 4, 5, 6, 7, 8, 9)
    P2 = (4, 5, 2, 1, 8, 7, 6, 9, 3)

    def test_ox_textbook(self):
        child, detail = order_crossover(self.P1, self.P2, FixedCut(3, 6))
        self.assertEqual(child, (2, 1, 8, 4, 5, 6, 7, 9, 3))
        self.assertEqual(detail["segment"], [4, 5, 6, 7])

    def test_pmx_textbook(self):
        child, _ = pmx_crossover(self.P2, self.P1, FixedCut(3, 6))
        self.assertEqual(child, (4, 2, 3, 1, 8, 7, 6, 5, 9))

    def test_operators_always_return_permutations(self):
        rng = random.Random(0)
        genes = (0, 1, 2, 3, 5)
        for _ in range(2000):
            a = tuple(rng.sample(genes, len(genes)))
            b = tuple(rng.sample(genes, len(genes)))
            for op in (order_crossover, pmx_crossover):
                child, d = op(a, b, rng)
                self.assertTrue(is_permutation(child, a))
                i, j = d["cut"]
                self.assertEqual(child[i : j + 1], a[i : j + 1], "odcinek z rodzica A musi zostać na miejscu")
            for op in (inversion_mutation, swap_mutation):
                child, _ = op(a, rng)
                self.assertTrue(is_permutation(child, a))
                self.assertNotEqual(child, a, "mutacja zawsze zmienia chromosom")

    def test_inversion_reverses_segment(self):
        child, d = inversion_mutation((1, 2, 3, 4, 5), FixedCut(1, 3))
        self.assertEqual(child, (1, 4, 3, 2, 5))
        self.assertEqual(d["reversed"], [2, 3, 4])

    def test_swap(self):
        child, _ = swap_mutation((1, 2, 3, 4, 5), FixedCut(0, 4))
        self.assertEqual(child, (5, 2, 3, 4, 1))


class TestObjective(unittest.TestCase):
    ASYM = [
        [0, 1, 9, 9],
        [9, 0, 1, 9],
        [9, 9, 0, 1],
        [1, 9, 9, 0],
    ]

    def test_route_length_is_directional_and_closed(self):
        self.assertEqual(route_length(0, (1, 2, 3), self.ASYM), 4)  # 0→1→2→3→0
        self.assertEqual(route_length(0, (3, 2, 1), self.ASYM), 36)  # w drugą stronę

    def test_exhaustive_finds_true_minimum(self):
        ex = exhaustive(self.ASYM, 0)
        self.assertEqual(ex["count"], 6)
        self.assertEqual(ex["optimum"]["genes"], [1, 2, 3])
        self.assertEqual(rank_of(4, ex["lengths"]), 1)


def random_matrix(n, seed):
    rng = random.Random(seed)
    return [[0 if i == j else rng.uniform(50, 600) for j in range(n)] for i in range(n)]


class TestEvolution(unittest.TestCase):
    def test_reproducible_with_seed(self):
        d = random_matrix(6, 1)
        a = evolve(d, 0, Params(seed=42))
        b = evolve(d, 0, Params(seed=42))
        self.assertEqual(a["best"], b["best"])
        self.assertEqual(a["generations"], b["generations"])

    def test_never_better_than_optimum_and_elitism_is_monotone(self):
        for seed in range(30):
            d = random_matrix(6, seed)
            opt = exhaustive(d, 2)["optimum"]["length"]
            run = evolve(d, 2, Params(seed=seed))
            self.assertGreaterEqual(run["best"]["length"], opt - 1e-9)
            bests = [g["best"] for g in run["generations"]]
            self.assertTrue(all(x >= y - 1e-9 for x, y in zip(bests, bests[1:])), "z elitą najlepsza nie może się pogorszyć")

    def test_genealogy_is_consistent(self):
        d = random_matrix(6, 3)
        run = evolve(d, 0, Params(seed=5, generations=40))
        ind = run["individuals"]
        for i in ind.values():
            self.assertAlmostEqual(i["length"], route_length(0, tuple(i["genes"]), d))
            for p in i["parents"]:
                self.assertIn(str(p), ind)
                self.assertLess(ind[str(p)]["born"], i["born"])
        for g in run["generations"]:
            self.assertEqual(len(g["population"]), Params().population)
            self.assertEqual(g["best"], min(ind[str(x)]["length"] for x in g["population"]))

    def test_success_rate_on_6_cities(self):
        hits = 0
        for seed in range(100):
            d = random_matrix(6, 1000 + seed)
            opt = exhaustive(d, 0)["optimum"]["length"]
            hits += evolve(d, 0, Params(seed=seed), record=False)["best"]["length"] <= opt + 1e-9
        self.assertGreaterEqual(hits, 95)

    def test_stop_at_optimum_and_evaluations_to_best(self):
        d = random_matrix(6, 11)
        opt = exhaustive(d, 0)["optimum"]["length"]
        full = evolve(d, 0, Params(seed=3))
        short = evolve(d, 0, Params(seed=3), stop_at=opt)
        self.assertAlmostEqual(short["best"]["length"], opt)
        self.assertEqual(len(short["generations"]) - 1, short["best_found_at"], "przebieg kończy się w pokoleniu z optimum")
        self.assertEqual(short["evaluations_to_best"], full["evaluations_to_best"], "to samo ziarno — ta sama ścieżka do optimum")
        self.assertEqual(short["individuals"][str(full["best"]["id"])]["length"], opt)
        self.assertLessEqual(short["evaluations_to_best"], short["evaluations"])

    def test_duplicate_elimination_keeps_population_unique(self):
        run = evolve(random_matrix(6, 9), 0, Params(seed=1, population=20))
        self.assertTrue(all(g["unique"] == 20 for g in run["generations"][1:]))

    def test_invalid_params_rejected(self):
        with self.assertRaises(ValueError):
            evolve(random_matrix(6, 0), 0, Params(tournament=50))
        with self.assertRaises(ValueError):
            Params(population=500, generations=2000).check()  # ok. 2 GB RAM
        with self.assertRaises(ValueError):
            exhaustive(random_matrix(6, 0), 99)

    def test_best_so_far_survives_without_elite(self):
        lost = 0
        for seed in range(20):
            run = evolve(random_matrix(6, 1), 0, Params(elite=0, seed=seed))
            ind = run["individuals"]
            bests = [ind[str(g["best_so_far_id"])]["length"] for g in run["generations"]]
            self.assertEqual(bests, sorted(bests, reverse=True))
            self.assertEqual(run["generations"][-1]["best_so_far_id"], run["best"]["id"])
            lost += run["generations"][-1]["best"] > run["best"]["length"] + 1e-6
        self.assertGreater(lost, 0, "test ma sens tylko, gdy najlepsza trasa czasem znika z populacji")


class TestGeo(unittest.TestCase):
    def test_haversine_paris_london(self):
        self.assertAlmostEqual(haversine_km((48.8566, 2.3522), (51.5074, -0.1278)), 343.5, delta=1.0)

    def test_haversine_symmetric_and_zero(self):
        a, b = (50.0617, 19.9373), (52.2497, 21.0122)
        self.assertEqual(haversine_km(a, a), 0)
        self.assertAlmostEqual(haversine_km(a, b), haversine_km(b, a))


SITE = {
    "id": "krakow", "name": "Historyczne centrum Krakowa", "name_en": "Historic Centre of Kraków", "city": "Kraków",
    "landmark": "Rynek Główny", "unesco_id": 29, "year": 1978, "criteria": "(iv)", "lat": 50.0617, "lon": 19.9373,
    "description": "…",
}


class TestValidation(unittest.TestCase):
    def test_extract_json_from_markdown_fence(self):
        self.assertEqual(extract_json('Oto dane:\n```json\n{"sites": []}\n```'), {"sites": []})

    def test_valid_site(self):
        sites, errors = validate_sites({"sites": [SITE]}, expected=1)
        self.assertEqual(errors, [])
        self.assertEqual(sites[0]["lat"], 50.0617)

    def test_rejects_outside_poland_wrong_year_and_count(self):
        bad = {**SITE, "lat": 48.0, "year": 1950}
        _, errors = validate_sites({"sites": [bad]}, expected=6)
        self.assertTrue(any("poza Polską" in e for e in errors))
        self.assertTrue(any("1950" in e for e in errors))
        self.assertTrue(any("Oczekiwano 6" in e for e in errors))

    def test_missing_fields(self):
        _, errors = validate_sites({"sites": [{"name": "X"}]}, expected=1)
        self.assertTrue(errors)

    def test_rejects_duplicates_empty_text_and_non_objects(self):
        cases = {"się powtarza": [SITE] * 6, "puste lub nietekstowe": [{**SITE, "city": None}], "nie jest obiekt": [1, None]}
        for message, sites in cases.items():
            _, errors = validate_sites({"sites": sites}, expected=len(sites))
            self.assertTrue(any(message in e for e in errors), message)


class TestDraw(unittest.TestCase):
    ROWS = [
        {"whs": "32ter-001", "label": "Wieliczka", "year": None, "lat": 49.98, "lon": 20.06, "qid": "Q1"},
        {"whs": "32", "label": "Kopalnie Soli", "year": 1978, "lat": 49.97, "lon": 20.06, "qid": "Q2", "place": "Wieliczka"},
        {"whs": "32bis", "label": "Kopalnie Soli", "year": 1978, "lat": 49.97, "lon": 20.06, "qid": "Q2"},
        {"whs": "324", "label": "Inny", "year": 1990, "lat": 52.0, "lon": 21.0, "qid": "Q3"},
    ] + [{"whs": str(n), "label": f"W{n}", "year": 2000, "lat": 50.0, "lon": 20.0, "qid": f"Q{n}"} for n in range(1, 8)]

    def test_one_entry_per_number_and_same_seed_same_draw(self):
        entries = unesco_entries(self.ROWS)
        self.assertEqual([e["unesco_id"] for e in entries], [1, 2, 3, 4, 5, 6, 7, 32, 324])
        self.assertEqual(entries[-2]["label"], "Kopalnie Soli (Wieliczka)")
        self.assertEqual(draw_sites(entries, 7), draw_sites(entries, 7))
        self.assertEqual(len({e["unesco_id"] for e in draw_sites(entries, 7)}), 6)
        self.assertIn("nr 32: Kopalnie Soli (Wieliczka)", build_prompt(entries[-3:]))

    def test_check_drawn_orders_sites_and_rejects_other_entries(self):
        sites = [{"unesco_id": n} for n in (3, 1, 2)]
        self.assertEqual(check_drawn(sites, [2, 3, 1]), ([{"unesco_id": 2}, {"unesco_id": 3}, {"unesco_id": 1}], []))
        self.assertTrue(check_drawn(sites, [2, 3, 4])[1])

    def test_serial_entry_matches_its_parts_but_not_a_longer_number(self):
        main, places = _match_wikidata(self.ROWS, 32)
        self.assertEqual((main["whs"], len(places)), ("32", 3))
        self.assertEqual(_match_wikidata(self.ROWS, 324)[0]["label"], "Inny")
        self.assertIsNone(_match_wikidata(self.ROWS, 99))


class TestBenchmark(unittest.TestCase):
    def test_mean_evals_to_best_counts_only_runs_that_hit_the_optimum(self):
        d = random_matrix(6, 1)
        optimum = exhaustive(d, 0)["optimum"]["length"]
        params = Params(population=4, generations=3, seed=1)
        runs = [evolve(d, 0, replace(params, seed=s), record=False, stop_at=optimum) for s in range(1, 21)]
        hits = [r["evaluations_to_best"] for r in runs if r["best"]["length"] <= optimum + 1e-6]
        result = benchmark(d, 0, params, 20, optimum)
        self.assertTrue(0 < len(hits) < 20)
        self.assertEqual(result["success"], len(hits))
        self.assertAlmostEqual(result["mean_evals_to_best"], sum(hits) / len(hits))
        self.assertIsNone(benchmark(d, 0, params, 5, optimum - 1)["mean_evals_to_best"])


class TestNarrator(unittest.TestCase):
    def test_polish_plural(self):
        forms = ("trasa", "trasy", "tras")
        self.assertEqual([plural(n, *forms) for n in (1, 2, 5, 12, 22, 25, 104)],
                         ["1 trasa", "2 trasy", "5 tras", "12 tras", "22 trasy", "25 tras", "104 trasy"])

    def test_two_different_routes_are_not_a_collapse(self):
        d = random_matrix(6, 1)
        run = evolve(d, 0, Params(population=2, tournament=2, generations=5, seed=1))
        self.assertTrue(all(g["unique"] == 2 for g in run["generations"]))
        messages = Narrator(run, exhaustive(d, 0)["optimum"]["length"], 120).messages()
        self.assertNotIn("warn", [m["kind"] for m in messages])

    def test_messages_are_short(self):
        d = random_matrix(6, 1)
        run = evolve(d, 0, Params(seed=1))
        messages = Narrator(run, exhaustive(d, 0)["optimum"]["length"], 120).messages()
        self.assertTrue({"init", "record", "optimum", "summary"} <= {m["kind"] for m in messages})
        for m in messages:
            if m["kind"] != "gen":
                self.assertLessEqual(len(f"{m['title']} {m['text']}".split()), 12, m)
        self.assertIn(f"ziarno {run['seed']}", messages[0]["text"])

    def test_origin_names_parents_and_operators(self):
        narrator = Narrator({"individuals": {}}, 0, 120)
        self.assertEqual(narrator.origin({"id": 35, "parents": [24, 10], "op": "OX+inversion"}), "#24 × #10 → #35, OX + inwersja")
        self.assertEqual(narrator.origin({"id": 7, "parents": [3], "op": "swap"}), "#3 → #7, zamiana")


if __name__ == "__main__":
    unittest.main()
