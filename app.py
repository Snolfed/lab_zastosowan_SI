"""UNESCO EVO-ROUTE — serwer aplikacji.

Uruchomienie:  .venv/bin/python app.py   →   http://127.0.0.1:8000
"""
from __future__ import annotations

import os
import random
import socket
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from ai import gemini, store
from ai.prompt import (
    RESPONSE_SCHEMA, SYSTEM_PROMPT, build_prompt, check_drawn, draw_sites, extract_json, unesco_entries, validate_sites,
)
from ai.verify import UNAVAILABLE, verification_errors, verify_sites, wikidata_rows
from evo.analysis import benchmark, exhaustive, rank_of
from evo.ga import Params, evolve
from evo.geo import haversine_matrix, osrm_data
from evo.narrator import Narrator
from snippets import load_snippets

ROOT = Path(__file__).resolve().parent
MAX_BENCHMARK = 3_000_000  # ocen tras w jednym benchmarku (ok. 1,5 min); nie da się go przerwać


def load_env(path: Path) -> None:
    """Minimalny parser pliku .env (KLUCZ=wartość), bez nadpisywania zmiennych systemowych."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env(ROOT / ".env")
app = FastAPI(title="UNESCO EVO-ROUTE")


# --- dane i odległości ---------------------------------------------------------------

def dataset_with_distances() -> dict:
    dataset = store.load_sites()
    points = [(s["lat"], s["lon"]) for s in dataset["sites"]]
    matrices = {"haversine": {"distance_km": haversine_matrix(points)}}
    try:
        matrices["road"] = osrm_data(points)
        road_error = None
    except (httpx.HTTPError, RuntimeError, ValueError) as exc:
        road_error = f"OSRM niedostępny ({exc}). Dostępna tylko odległość w linii prostej."
    return {**dataset, "matrices": matrices, "road_error": road_error}


def distance_matrix(metric: str) -> tuple[dict, list[list[float]]]:
    if metric == "haversine":  # linia prosta nie czeka na OSRM
        dataset = store.load_sites()
        return dataset, haversine_matrix([(s["lat"], s["lon"]) for s in dataset["sites"]])
    data = dataset_with_distances()
    if metric not in data["matrices"]:
        raise HTTPException(503, data["road_error"] or f"Nieznana metryka: {metric}")
    return data, data["matrices"][metric]["distance_km"]


@app.get("/api/state")
def state() -> dict:
    data = dataset_with_distances()
    data["gemini"] = {"configured": bool(os.environ.get("GEMINI_API_KEY")), "model": os.environ.get("GEMINI_MODEL", "")}
    return data


# --- algorytm ewolucyjny -------------------------------------------------------------------

class RunRequest(BaseModel):
    metric: str = "road"
    start: int = 0  # pierwszy obiekt w danych, czyli pierwszy wylosowany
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


def _params(req: RunRequest) -> Params:
    return Params(**req.model_dump(exclude={"metric", "start", "runs"}))


@app.post("/api/run")
def run(req: RunRequest) -> dict:
    _, dist = distance_matrix(req.metric)
    try:
        result = evolve(dist, req.start, _params(req))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    ex = exhaustive(dist, req.start)
    result["metric"] = req.metric
    result["exhaustive"] = ex
    result["rank"] = rank_of(result["best"]["length"], ex["lengths"])
    result["narration"] = Narrator(result, ex["optimum"]["length"], ex["count"]).messages()
    return result


class BenchmarkRequest(RunRequest):
    runs: int = Field(100, ge=1, le=2000)


@app.post("/api/benchmark")
def run_benchmark(req: BenchmarkRequest) -> dict:
    _, dist = distance_matrix(req.metric)
    params = _params(req)
    try:
        params.check()
        if req.runs * params.population * params.generations > MAX_BENCHMARK:
            raise ValueError(f"Uruchomienia × populacja × pokolenia to najwyżej {MAX_BENCHMARK}. Zmniejsz jedną z tych wartości.")
        optimum = exhaustive(dist, req.start)["optimum"]["length"]
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return benchmark(dist, req.start, params, req.runs, optimum) | {"optimum": optimum}


@app.get("/api/snippets")
def snippets() -> list[dict]:
    return load_snippets()


# --- konwersacyjna AI (Gemini) ---------------------------------------------------------------

def _api_key() -> str:
    key = os.environ.get("GEMINI_API_KEY", "")
    if not key:
        raise HTTPException(400, "Brak GEMINI_API_KEY. Skopiuj .env.example do .env i wklej klucz z aistudio.google.com.")
    return key


def _draw(seed: int) -> dict:
    """Losowanie obiektów z listy polskich wpisów UNESCO w Wikidata."""
    try:
        entries = unesco_entries(wikidata_rows())
    except UNAVAILABLE as exc:
        raise HTTPException(503, f"Nie udało się pobrać listy wpisów UNESCO z Wikidata: {exc}") from exc
    drawn = draw_sites(entries, seed)
    return {"method": "random", "seed": seed, "pool": len(entries), "drawn": [e["unesco_id"] for e in drawn],
            "prompt": build_prompt(drawn)}


@app.get("/api/ai/prompt")
def ai_prompt(seed: int | None = Query(None, ge=1, le=2**31)) -> dict:
    """Prompt z wylosowanymi obiektami. Bez ziarna losuje nowe."""
    draw = _draw(seed if seed is not None else random.randrange(1, 1_000_000))
    return {"system": SYSTEM_PROMPT, "schema": RESPONSE_SCHEMA, "prompt": draw.pop("prompt"), "selection": draw}


@app.get("/api/ai/models")
def ai_models() -> dict:
    try:
        return {"models": gemini.list_models(_api_key()), "default": os.environ.get("GEMINI_MODEL", "")}
    except gemini.AIError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Błąd połączenia z Gemini: {exc}") from exc


class FetchRequest(BaseModel):
    model: str
    prompt: str
    seed: int | None = Field(None, ge=1, le=2**31)  # ziarno losowania obiektów, z którego powstał prompt


@app.post("/api/ai/fetch")
def ai_fetch(req: FetchRequest) -> dict:
    """Rozmowa z Gemini → walidacja → weryfikacja → log → (jeśli poprawne) nowy zbiór danych."""
    selection = {"method": "prompt"}  # prompt napisany lub zmieniony ręcznie
    if req.seed is not None:
        draw = _draw(req.seed)
        if draw.pop("prompt") == req.prompt:
            selection = draw
    try:
        reply = gemini.generate(_api_key(), req.model, SYSTEM_PROMPT, req.prompt, RESPONSE_SCHEMA)
    except gemini.AIError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Błąd połączenia z Gemini: {exc}") from exc

    timestamp = datetime.now().isoformat(timespec="seconds")
    try:
        sites, errors = validate_sites(extract_json(reply["text"]))
    except ValueError as exc:
        sites, errors = [], [f"Niepoprawny JSON: {exc}"]
    if sites and not errors and selection["method"] == "random":
        sites, errors = check_drawn(sites, selection["drawn"])
    verification = verify_sites(sites) if sites and not errors else []
    errors += verification_errors(verification)
    accepted = bool(sites) and not errors

    log = {
        "provider": "gemini",
        "model": req.model,
        "model_version": reply["model_version"],
        "timestamp": timestamp,
        "system_prompt": SYSTEM_PROMPT,
        "prompt": req.prompt,
        "selection": selection,
        "response_text": reply["text"],
        "thoughts": reply["thoughts"],
        "finish_reason": reply["finish_reason"],
        "usage": reply["usage"],
        "elapsed_s": reply["elapsed_s"],
        "sites": sites,
        "validation_errors": errors,
        "verification": verification,
        "accepted": accepted,
        "raw_response": reply["raw"],
    }
    log_name = store.write_log(log)
    if accepted:
        store.save_sites({
            "source": {"provider": "gemini", "model": req.model, "log": log_name, "timestamp": timestamp, "selection": selection},
            "sites": sites,
            "verification": verification,
        })
    return {k: v for k, v in log.items() if k != "raw_response"} | {"log": log_name}


@app.get("/api/ai/logs")
def ai_logs() -> list[dict]:
    return store.list_logs()


@app.get("/api/ai/compare")
def ai_compare() -> list[dict]:
    return store.compare_logs()


@app.get("/api/ai/logs/{name}")
def ai_log(name: str) -> dict:
    try:
        return store.read_log(name)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Nie ma takiego logu.") from exc


@app.post("/api/ai/logs/{name}/apply")
def ai_apply_log(name: str) -> dict:
    """Przywraca zbiór danych z wybranej, zaakceptowanej rozmowy."""
    try:
        log = store.read_log(name)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Nie ma takiego logu.") from exc
    if not log.get("accepted"):
        raise HTTPException(422, "Ta rozmowa nie przeszła walidacji — jej danych nie można użyć.")
    verification = log.get("verification") or verify_sites(log["sites"])
    if errors := verification_errors(verification):
        raise HTTPException(422, " ".join(errors))
    store.save_sites({
        "source": {"provider": log["provider"], "model": log["model"], "log": name, "timestamp": log["timestamp"],
                   "selection": log.get("selection")},
        "sites": log["sites"],
        "verification": verification,
    })
    return {"ok": True}


# --- frontend ------------------------------------------------------------------------------------

app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.middleware("http")
async def same_origin_posts(request, call_next):
    """Inna strona otwarta w tej samej przeglądarce nie może zmieniać danych aplikacji (CSRF)."""
    origin = request.headers.get("origin")
    if request.method == "POST" and origin and urlsplit(origin).netloc != request.headers.get("host"):
        return JSONResponse({"detail": "Żądanie z innej strony zostało odrzucone."}, 403)
    return await call_next(request)


@app.middleware("http")
async def revalidate_static(request, call_next):
    """Przeglądarka pyta o zmiany przy każdym wczytaniu (304, gdy plik ten sam) — bez starych wersji JS po aktualizacji."""
    response = await call_next(request)
    if request.url.path.startswith("/static/") or request.url.path == "/":
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/")
def index() -> FileResponse:
    return FileResponse(ROOT / "static" / "index.html")


def free_port(host: str, preferred: int, attempts: int = 20) -> int:
    """Pierwszy wolny port od `preferred` w górę (np. gdy 8000 zajmuje inna aplikacja)."""
    for port in range(preferred, preferred + attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if sock.connect_ex((host, port)) != 0:
                return port
    raise SystemExit(f"Porty {preferred}–{preferred + attempts - 1} są zajęte. Ustaw inny: PORT=9000 .venv/bin/python app.py")


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    preferred = int(os.environ.get("PORT", "8000"))
    port = free_port(host, preferred)
    if port != preferred:
        print(f"Port {preferred} jest zajęty — używam {port}.")
    print(f"UNESCO EVO-ROUTE → http://{host}:{port}")
    uvicorn.run(app, host=host, port=port)
