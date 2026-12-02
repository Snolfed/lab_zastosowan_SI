"""Tabele i liczby do dokumentacji LaTeX — z danych projektu i wyników eksperymentów.

Uruchomienie (po scripts/experiments.py):  .venv/bin/python scripts/tex_tables.py   →   docs/generated/*.tex
Dzięki temu każda liczba w dokumentacji pochodzi wprost z danych, a nie jest przepisywana ręcznie.
"""
from __future__ import annotations

import csv
import json
import sys
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ai.store import compare_logs, load_sites, read_log  # noqa: E402
from evo.analysis import exhaustive  # noqa: E402
from evo.ga import Params, evolve  # noqa: E402
from evo.geo import haversine_matrix, osrm_data  # noqa: E402

DATA = ROOT / "docs" / "data"
OUT = ROOT / "docs" / "generated"
START = 0  # pierwszy obiekt w danych, czyli pierwszy wylosowany

PARAM_TEX = {
    "population": "$N$", "crossover_rate": "$p_c$", "mutation_rate": "$p_m$", "tournament": "$k$",
    "elite": "$e$", "crossover": "krzyż.", "mutation": "mutacja",
}
OPS = {"inversion": "inwersja", "swap": "zamiana"}


def num(x: float, d: int = 1) -> str:
    """Liczba po polsku: przecinek dziesiętny, spacja co trzy cyfry (od 10 000)."""
    s = f"{x:,.{d}f}".replace(",", " ").replace(".", ",")
    whole = s.split(",")[0].replace(" ", "")
    if len(whole) <= 4:
        s = s.replace(" ", "")
    return s.replace(" ", "\\,")


def rate(x: float) -> str:
    """Prawdopodobieństwo bez zbędnych zer: 1, 0,2, 0,85."""
    return f"{x:g}".replace(".", ",")


def pct(x: float, d: int = 1) -> str:
    return f"{num(100 * x, d)}\\,\\%"


def hhmm(minutes: float) -> str:
    h, m = divmod(round(minutes), 60)
    return f"{h}~h~{m:02d}~min"


def read_csv(name: str) -> list[dict]:
    with open(DATA / name, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    dataset = load_sites()
    sites = dataset["sites"]
    city = [s["city"] for s in sites]
    points = [(s["lat"], s["lon"]) for s in sites]
    road = osrm_data(points)
    M = {"road": road["distance_km"], "haversine": haversine_matrix(points)}
    ex = {m: exhaustive(d, START) for m, d in M.items()}
    summary = json.loads((DATA / "summary.json").read_text(encoding="utf-8"))
    if summary["start"] != START or abs(summary["optimum_by_start"]["haversine"][START] - ex["haversine"]["optimum"]["length"]) > 1e-3:
        raise SystemExit("docs/data/ policzono dla innych danych. Najpierw uruchom scripts/experiments.py (bez --reuse).")
    log = read_log(dataset["source"]["log"])
    macros: dict[str, str] = {}

    def route_of(genes):
        return [START, *genes, START]

    def route_str(r):
        return " $\\to$ ".join(city[i] for i in r)

    # --- trasa optymalna ---
    opt = ex["road"]["optimum"]
    r = route_of(opt["genes"])
    rev = route_of(opt["genes"][::-1])
    minutes = sum(road["duration_min"][a][b] for a, b in zip(r, r[1:]))
    macros |= {
        "OptRoad": num(opt["length"]),
        "OptRoadReverse": num(sum(M["road"][a][b] for a, b in zip(rev, rev[1:]))),
        "OptRoadTime": hhmm(minutes),
        "OptRoadRoute": route_str(r),
        "OptHav": num(ex["haversine"]["optimum"]["length"]),
        "OptHavRoute": route_str(route_of(ex["haversine"]["optimum"]["genes"])),
        "WorstRoad": num(ex["road"]["worst"]["length"]),
        "MeanRoad": num(summary["exhaustive"]["road"]["mean"]),
        "OptCount": str(ex["road"]["count"]),
        "HavOptimalCount": str(summary["exhaustive"]["haversine"]["optimal_count"]),
    }
    legs = []
    for k, (a, b) in enumerate(zip(r, r[1:]), 1):
        legs.append(f"{k} & {city[a]} $\\to$ {city[b]} & {num(M['road'][a][b])} & {hhmm(road['duration_min'][a][b])} & {num(M['haversine'][a][b])} \\\\")
    legs.append(f"\\midrule & \\textbf{{Razem}} & \\textbf{{{num(opt['length'])}}} & \\textbf{{{hhmm(minutes)}}} & {num(sum(M['haversine'][a][b] for a, b in zip(r, r[1:])))} \\\\")
    (OUT / "trasa.tex").write_text("\n".join(legs) + "\n", encoding="utf-8")

    top = []
    for k, t in enumerate(ex["road"]["top"][:6], 1):
        gap = t["length"] - opt["length"]
        top.append(f"{k} & {route_str(route_of(t['genes']))} & {num(t['length'])} & {'---' if k == 1 else '+' + num(gap)} \\\\")
    (OUT / "top.tex").write_text("\n".join(top) + "\n", encoding="utf-8")

    # --- obiekty i weryfikacja ---
    rows = []
    for k, s in enumerate(sites):
        rows.append(f"{k} & {s['city']} & {s['name']} & {s['unesco_id']} & {s['year']} & {s['criteria']} & {num(s['lat'], 4)},\\ {num(s['lon'], 4)} \\\\")
    (OUT / "obiekty.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")
    def metres(km: float | None) -> str:
        return "---" if km is None else f"{num(1000 * km, 0)}~m" if km < 1 else f"{num(km)}~km"

    rows = []
    for s, v in zip(sites, dataset["verification"]):
        w, n = v["wikidata"], v["nominatim"]
        status = {"ok": "\\checkmark", "warn": "uwaga"}.get(v["status"], v["status"])
        found = "nie znaleziono" if n.get("distance_km") is None else metres(n["distance_km"])
        rows.append(f"{s['city']} & {s['unesco_id']}, {w['year']} & {metres(w['distance_km'])} & {s['landmark']} & {found} & {status} \\\\")
    (OUT / "weryfikacja.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")

    selection = log.get("selection") or {}
    macros |= {
        "AIModel": log.get("model", "?"),
        "AILog": dataset["source"]["log"].replace("_", "\\_\\allowbreak "),  # nazwa pliku łamana po „_”
        "DrawSeed": str(selection.get("seed", "---")),
        "DrawPool": str(selection.get("pool", "---")),
        "WikidataOk": str(sum(v["wikidata"]["status"] == "ok" for v in dataset["verification"])),
        "OsmOk": str(sum(v["nominatim"]["status"] == "ok" for v in dataset["verification"])),
    }

    # --- porównanie modeli AI: zestawy obiektów, na które odpowiedziało kilka rozmów ---
    def model_label(model: str) -> str:  # gemini-3.5-flash-lite → Gemini 3.5 Flash-Lite, claude-opus-5-5 → Claude Opus 5.5
        name, *rest = model.split("-")
        if name == "claude":
            return f"Claude {rest[0].title()} {'.'.join(rest[1:])}"
        return f"{name.title()} {rest[0]} {'-'.join(r.title() for r in rest[1:])}"

    assert model_label("gemini-3.5-flash-lite") == "Gemini 3.5 Flash-Lite" and model_label("claude-opus-5-5") == "Claude Opus 5.5"
    blocks = []
    for group in compare_logs():
        answers = group["answers"]
        city_of = lambda i: (next((a for a in answers if a["accepted"]), answers[0]))["cells"][str(i)]["city"]
        head = " & ".join(f"\\makecell{{{model_label(a['model'])}\\\\"
                          f"\\footnotesize {a['timestamp'][:10]}, {'przyjęta' if a['accepted'] else 'odrzucona'}}}" for a in answers)
        body = []
        for i in group["unesco_ids"]:
            cells = []
            for a in answers:
                c = a["cells"].get(str(i))
                cells.append("---" if c is None else ("\\textbf{" + metres(c["wikidata_km"]) + "}" if c["status"] == "fail" else metres(c["wikidata_km"])) + f" / {metres(c['nominatim_km'])}")
            body.append(f"{city_of(i)} & " + " & ".join(cells) + " \\\\")
        blocks.append(f"\\begin{{tabular}}{{@{{}}l{'c' * len(answers)}@{{}}}}\n\\toprule\nObiekt & {head} \\\\\n\\midrule\n"
                      + "\n".join(body) + "\n\\bottomrule\n\\end{tabular}")
    (OUT / "porownanie_ai.tex").write_text("\n\n\\medskip\n".join(blocks) + "\n", encoding="utf-8")

    # --- macierze odległości ---
    for m, d in M.items():
        head = " & ".join(f"\\rotatebox{{0}}{{{c[:3]}.}}" for c in city)
        body = [f"{city[i]} & " + " & ".join("---" if i == j else num(d[i][j]) for j in range(len(d))) + " \\\\" for i in range(len(d))]
        (OUT / f"macierz_{m}.tex").write_text(f"& {head} \\\\\n\\midrule\n" + "\n".join(body) + "\n", encoding="utf-8")

    # --- start nie zmienia optimum ---
    rows = [f"{city[s]} & {num(summary['optimum_by_start']['road'][s])} & {num(summary['optimum_by_start']['haversine'][s])} \\\\" for s in range(len(city))]
    (OUT / "start.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")

    # --- przeszukiwanie losowe ---
    rnd = summary["random"]
    for key, name in (("without_replacement", "RandNo"), ("with_replacement", "RandRep")):
        macros |= {f"{name}Mean": num(rnd[key]["evals_mean"]), f"{name}Median": num(rnd[key]["evals_median"], 0),
                   f"{name}PThirty": pct(rnd[key]["p_le_30"]), f"{name}PSixty": pct(rnd[key]["p_le_60"])}

    # --- przeglądy jednego parametru ---
    sweeps = read_csv("sweeps.csv")
    macros["NumSweepRuns"] = sweeps[0]["runs"]

    def stat_row(label: str, row: dict, bold: bool = False) -> str:
        cells = [label, pct(float(row["success"])), num(float(row["evals_mean"])), num(float(row["evals_median"]), 0),
                 num(float(row["evals_p90"]), 0), num(float(row["gens_mean"])), pct(float(row["p_le_30"])), pct(float(row["p_le_60"]))]
        if bold:
            cells = [f"\\textbf{{{c}}}" for c in cells]
        return " & ".join(cells) + " \\\\"

    base = summary["base"]
    for param in ("population", "crossover_rate", "mutation_rate", "tournament", "elite"):
        rows = []
        for row in (x for x in sweeps if x["param"] == param):
            v = float(row["value"])
            label = rate(v) if param.endswith("rate") else str(int(v))
            rows.append(stat_row(label, row, bold=abs(v - float(base[param])) < 1e-9))
        (OUT / f"sweep_{param}.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")
    rows = []
    for row in (x for x in sweeps if x["param"] == "operators"):
        cx, mut = row["value"].split("+")
        rows.append(stat_row(f"{cx} + {OPS[mut]}", row, bold=(cx == base["crossover"] and mut == base["mutation"])))
    (OUT / "sweep_operators.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")
    rows = [stat_row("włączona" if row["value"] == "1" else "wyłączona", row, bold=row["value"] == "1")
            for row in sweeps if row["param"] == "unique"]
    (OUT / "sweep_unique.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")
    rows = [stat_row("drogowa (asymetryczna)" if row["value"] == "road" else "linia prosta (symetryczna)", row) for row in sweeps if row["param"] == "metric"]
    (OUT / "sweep_metric.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")
    rand_row = {"success": 1.0, "gens_mean": float("nan"), **{k: rnd["without_replacement"][k] for k in ("evals_mean", "evals_median", "evals_p90", "p_le_30", "p_le_60")}}
    macros["RandNoPNinety"] = num(rnd["without_replacement"]["evals_p90"], 0)

    # --- siatka i potwierdzenie ---
    grid = read_csv("grid.csv")
    macros["NumGridConfigs"] = num(len(grid), 0)
    macros["NumGridRuns"] = grid[0]["runs"]
    macros["NumGridPerfect"] = num(sum(1 for g in grid if float(g["success"]) == 1.0), 0)
    confirm = read_csv("confirm.csv")
    macros["NumConfirmRuns"] = num(int(confirm[0]["runs"]), 0)

    def cfg_cells(row: dict) -> list[str]:
        return [row["population"], rate(float(row["crossover_rate"])), rate(float(row["mutation_rate"])), row["tournament"],
                row["elite"], row["crossover"], OPS[row["mutation"]]]

    kinds = {
        "best": "najtańsza ogółem", "best_ga": "najtańsza z~$k<N$", "best_large": "najtańsza z~$N\\ge10$",
        "best_swap": "najtańsza z~zamianą", "default": "domyślna aplikacji",
    }
    rows = []
    for row in confirm:
        cells = [kinds[row["kind"]], *cfg_cells(row), pct(float(row["success"])), num(float(row["evals_mean"])), num(float(row["evals_median"]), 0),
                 num(float(row["evals_p90"]), 0), pct(float(row["p_le_30"])), pct(float(row["p_le_60"]))]
        if row["kind"] == "best":
            cells = [f"\\textbf{{{c}}}" for c in cells]
        rows.append(" & ".join(cells) + " \\\\")
    w = rnd["without_replacement"]
    rows.append("\\midrule")
    rows.append(" & ".join(["przeszuk. losowe", "\\multicolumn{7}{l}{kolejne trasy losowane bez powtórzeń}", "100,0\\,\\%", num(w["evals_mean"]),
                            num(w["evals_median"], 0), num(w["evals_p90"], 0), pct(w["p_le_30"]), pct(w["p_le_60"])]) + " \\\\")
    (OUT / "confirm.tex").write_text("\n".join(rows) + "\n", encoding="utf-8")

    best = summary["best_config"]
    default = summary["default_config"]
    ga = summary["best_ga_config"]
    macros |= {
        "GaPop": str(ga["population"]), "GaPc": rate(ga["crossover_rate"]), "GaPm": rate(ga["mutation_rate"]),
        "GaT": str(ga["tournament"]), "GaE": str(ga["elite"]), "GaCx": ga["crossover"], "GaMut": OPS[ga["mutation"]],
        "GaEvals": num(ga["evals_mean"]), "GaPThirty": pct(ga["p_le_30"]), "GaGens": num(ga["gens_mean"]),
        "GaVsRandom": pct(1 - ga["evals_mean"] / rnd["without_replacement"]["evals_mean"], 0),
        "DefVsRandom": pct(1 - default["evals_mean"] / rnd["without_replacement"]["evals_mean"], 0),
    }
    macros |= {
        "BestPop": str(best["population"]), "BestPc": rate(best["crossover_rate"]), "BestPm": rate(best["mutation_rate"]),
        "BestT": str(best["tournament"]), "BestE": str(best["elite"]), "BestCx": best["crossover"], "BestMut": OPS[best["mutation"]],
        "BestSuccess": pct(best["success"]), "BestEvals": num(best["evals_mean"]), "BestMedian": num(best["evals_median"], 0),
        "BestPNinety": num(best["evals_p90"], 0), "BestPThirty": pct(best["p_le_30"]), "BestPSixty": pct(best["p_le_60"]),
        "BestGens": num(best["gens_mean"]),
        "DefSuccess": pct(default["success"]), "DefEvals": num(default["evals_mean"]), "DefMedian": num(default["evals_median"], 0),
        "DefPThirty": pct(default["p_le_30"]), "DefPSixty": pct(default["p_le_60"]), "DefGens": num(default["gens_mean"]),
        "BestVsRandom": pct(1 - best["evals_mean"] / rnd["without_replacement"]["evals_mean"], 0),
    }

    # konfiguracje siatki, które nie zawsze znajdują optimum
    failing = [g for g in grid if float(g["success"]) < 1.0]
    worst = min(grid, key=lambda g: float(g["success"]))
    macros |= {
        "NumGridFailing": num(len(failing), 0),
        "NumGridFailingSwap": num(sum(1 for g in failing if g["mutation"] == "swap"), 0),
        "NumGridSwap": num(sum(1 for g in grid if g["mutation"] == "swap"), 0),
        "NumGridFailingSmall": num(sum(1 for g in failing if int(g["population"]) <= 6), 0),
        "WorstGridSuccess": pct(float(worst["success"])),
        "WorstGridDesc": f"$N={worst['population']}$, $p_c={rate(float(worst['crossover_rate']))}$, $k={worst['tournament']}$, $e={worst['elite']}$, {OPS[worst['mutation']]}",
    }

    # bez mutacji i bez eliminacji duplikatów (krzywa na wykresie zbieżności, 30 pokoleń, ziarna 1–100)
    no_mut = replace(Params(**{k: v for k, v in summary["curves"]["no_mutation"].items() if k != "seed"}), generations=30)
    runs = [evolve(M["road"], START, replace(no_mut, seed=seed), record=False) for seed in range(1, 101)]
    conv = read_csv("convergence.csv")
    macros |= {
        "NoMutMiss": str(sum(1 for r in runs if r["best"]["length"] > opt["length"] + 1e-6)),
        "NoMutFinal": num(float(conv[-1]["no_mutation_best"])),
        "DefFinalMean": num(float(conv[-1]["default_mean"]), 0),
    }

    # wyniki przeglądów dostępne w tekście jako \\swE{parametr}{wartość} (koszt), \\swP{..}{..} (P(≤30)), \\swS{..}{..} (skuteczność)
    sweep_defs = []
    for row in sweeps:
        key = f"{row['param']}@{row['value']}"
        for tag, val in (("E", num(float(row["evals_mean"]))), ("P", pct(float(row["p_le_30"]))), ("S", pct(float(row["success"]))),
                         ("G", num(float(row["gens_mean"])))):
            sweep_defs.append(f"\\expandafter\\def\\csname sw{tag}@{key}\\endcsname{{{val}}}")
    sweep_defs += [f"\\newcommand{{\\sw{t}}}[2]{{\\csname sw{t}@#1@#2\\endcsname}}" for t in "EPSG"]

    lines = [f"\\newcommand{{\\{k}}}{{{v}}}" for k, v in sorted(macros.items())] + sweep_defs
    (OUT / "wyniki.tex").write_text("% wygenerowane przez scripts/tex_tables.py — nie edytować ręcznie\n" + "\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(macros)} liczb, {len(list(OUT.glob('*.tex')))} plików w {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
