"""Testy zapisu danych z AI, weryfikacji i API — bez sieci, na plikach w folderze tymczasowym."""
import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from starlette.requests import Request

import app
from ai import store, verify
from evo.jsonio import read_cache, write_json
from snippets import SNIPPETS, load_snippets

SITES = store.load_sites()["sites"]
OLD = {"source": {"log": "stary.json"}, "sites": SITES, "verification": []}


def reply(sites):
    return {"text": json.dumps({"sites": sites}), "thoughts": "", "finish_reason": "STOP", "usage": {},
            "model_version": "test", "elapsed_s": 0.1, "raw": {}}


def html_response(client, url, **kwargs):
    return httpx.Response(200, text="<html>błąd</html>", request=httpx.Request("GET", url))


class TempData(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for p in (
            patch.object(store, "SITES_PATH", self.dir / "sites.json"),
            patch.object(store, "LOGS_DIR", self.dir / "logs"),
            patch.object(verify, "CACHE_PATH", self.dir / "verify_cache.json"),
            patch.dict(os.environ, {"GEMINI_API_KEY": "test"}),
        ):
            p.start()
            self.addCleanup(p.stop)
        store.save_sites(OLD)


class TestSnippets(unittest.TestCase):
    def test_every_snippet_and_highlight_is_in_the_code(self):
        snippets = load_snippets()  # brak początku albo końca fragmentu to StopIteration
        self.assertEqual(len(snippets), len(SNIPPETS))
        for spec, snippet in zip(SNIPPETS, snippets):
            lines = [line["text"].lstrip() for line in snippet["code"] if line["mark"]]
            for mark in spec["mark"]:
                self.assertEqual(sum(line.startswith(mark) for line in lines), 1, f"{spec['title']}: {mark}")


class TestAIFetch(TempData):
    def fetch(self, sites):
        with patch.object(app.gemini, "generate", return_value=reply(sites)):
            return app.ai_fetch(app.FetchRequest(model="test", prompt="test"))

    def test_rejected_reply_is_logged_and_keeps_old_data(self):
        result = self.fetch([SITES[4]] * 6)
        self.assertFalse(result["accepted"])
        self.assertEqual(store.load_sites(), OLD)
        self.assertEqual(store.read_log(result["log"])["validation_errors"], result["validation_errors"])

    def test_html_from_verification_services_does_not_lose_the_log(self):
        with patch.object(httpx.Client, "get", html_response):
            result = self.fetch(SITES)
        self.assertEqual({v["status"] for v in result["verification"]}, {"n/a"})
        self.assertTrue(result["accepted"], "niedostępny serwis nie jest błędem danych")
        self.assertEqual(store.load_sites()["source"]["log"], result["log"])
        self.assertTrue(store.read_log(result["log"])["accepted"])

    def test_failed_verification_blocks_fetch_and_apply(self):
        report = [{"id": "krakow", "status": "fail", "wikidata": {"status": "fail"}, "nominatim": {"status": "ok"}}]
        with patch.object(app, "verify_sites", return_value=report):
            result = self.fetch(SITES)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["validation_errors"], ["krakow: dane niezgodne z Wikidata."])
        name = store.write_log({"model": "stary", "accepted": True, "sites": SITES, "verification": report})
        with self.assertRaises(HTTPException) as ctx:
            app.ai_apply_log(name)
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(store.load_sites(), OLD)


class TestAIChoice(TempData):
    def fetch(self, sites, prompt):
        with patch.object(app.gemini, "generate", return_value=reply(sites)), patch.object(app, "verify_sites", return_value=[]):
            return app.ai_fetch(app.FetchRequest(model="test", prompt=prompt))

    def test_ai_chooses_five_to_seven_sites_and_first_is_the_start(self):
        result = self.fetch(list(reversed(SITES)), app.ai_prompt()["prompt"])
        self.assertTrue(result["accepted"], result["validation_errors"])
        self.assertEqual(result["selection"], {"method": "ai"})
        self.assertEqual([s["unesco_id"] for s in store.load_sites()["sites"]], [s["unesco_id"] for s in reversed(SITES)])
        too_few = self.fetch(SITES[:4], app.PROMPT)
        self.assertFalse(too_few["accepted"])
        self.assertIn("od 5 do 7", too_few["validation_errors"][0])

    def test_edited_prompt_is_marked_as_edited(self):
        self.assertEqual(self.fetch(SITES, "mój prompt")["selection"], {"method": "prompt"})


class TestAPI(unittest.TestCase):
    def test_straight_line_does_not_call_osrm(self):
        with patch.object(app, "osrm_data", side_effect=AssertionError("niepotrzebne zapytanie do OSRM")):
            _, dist = app.distance_matrix("haversine")
        self.assertEqual(len(dist), 6)

    def test_benchmark_rejects_bad_start_and_too_much_work(self):
        for params in ({"start": 99, "runs": 1}, {"runs": 2000, "population": 100}):
            with self.assertRaises(HTTPException) as ctx:
                app.run_benchmark(app.BenchmarkRequest(metric="haversine", **params))
            self.assertEqual(ctx.exception.status_code, 422)

    def test_models_without_internet_return_502(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test"}), \
                patch.object(app.gemini, "list_models", side_effect=httpx.ConnectError("brak sieci")):
            with self.assertRaises(HTTPException) as ctx:
                app.ai_models()
        self.assertEqual(ctx.exception.status_code, 502)

    def test_post_from_another_site_is_rejected(self):
        async def call_next(request):
            return "dalej"

        def post(origin):
            headers = [(b"host", b"127.0.0.1:8000")] + ([(b"origin", origin)] if origin else [])
            request = Request({"type": "http", "method": "POST", "headers": headers})
            return asyncio.run(app.same_origin_posts(request, call_next))

        self.assertEqual(post(b"https://evil.example").status_code, 403)
        self.assertEqual(post(b"null").status_code, 403)
        self.assertEqual(post(b"http://127.0.0.1:8000"), "dalej")
        self.assertEqual(post(None), "dalej")


class TestFiles(TempData):
    def test_interrupted_write_keeps_old_file(self):
        path = self.dir / "plik.json"
        write_json(path, {"wersja": 1})
        with patch("evo.jsonio.os.replace", side_effect=OSError("przerwane")), self.assertRaises(OSError):
            write_json(path, {"wersja": 2})
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"wersja": 1})

    def test_missing_or_damaged_cache_is_empty(self):
        path = self.dir / "cache.json"
        self.assertEqual(read_cache(path), {})
        path.write_text('{"uciety": [1, 2', encoding="utf-8")
        self.assertEqual(read_cache(path), {})


if __name__ == "__main__":
    unittest.main()
