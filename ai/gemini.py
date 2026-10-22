"""Klient REST Google Gemini (generateContent) — bez dodatkowych SDK."""
from __future__ import annotations

import time

import httpx

API_URL = "https://generativelanguage.googleapis.com/v1beta"


class AIError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def _error_message(resp: httpx.Response) -> str:
    try:
        err = resp.json().get("error", {})
        return f"{err.get('status', resp.status_code)}: {err.get('message', resp.text)}"
    except ValueError:
        return f"HTTP {resp.status_code}: {resp.text[:300]}"


def list_models(api_key: str) -> list[dict]:
    """Modele tekstowe obsługujące generateContent; modele 'flash' na początku listy."""
    with httpx.Client(timeout=20) as client:
        resp = client.get(f"{API_URL}/models", params={"pageSize": 1000}, headers={"x-goog-api-key": api_key})
    if resp.status_code != 200:
        raise AIError(_error_message(resp), resp.status_code)
    models = [
        {"id": m["name"].removeprefix("models/"), "label": m.get("displayName", m["name"])}
        for m in resp.json().get("models", [])
        if "generateContent" in m.get("supportedGenerationMethods", [])
        and not any(x in m["name"] for x in ("tts", "image", "embedding", "audio"))
    ]
    return sorted(models, key=lambda m: ("flash" not in m["id"], m["id"]))


def generate(api_key: str, model: str, system: str, prompt: str, schema: dict) -> dict:
    """Wysyła jedną wiadomość i zwraca tekst odpowiedzi, myśli modelu i metadane.

    Najpierw prosi o podsumowanie rozumowania (includeThoughts). Modele bez
    trybu myślenia odrzucają to pole, wtedy zapytanie jest ponawiane bez niego.
    """
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "responseSchema": schema,
            "thinkingConfig": {"includeThoughts": True},
        },
    }
    url = f"{API_URL}/models/{model}:generateContent"
    started = time.perf_counter()
    with httpx.Client(timeout=180, headers={"x-goog-api-key": api_key}) as client:
        resp = client.post(url, json=body)
        if resp.status_code == 400 and "thinking" in resp.text.lower():
            del body["generationConfig"]["thinkingConfig"]
            resp = client.post(url, json=body)
    elapsed = time.perf_counter() - started

    if resp.status_code == 429:
        raise AIError("Przekroczono limit darmowego API Gemini (429). Odczekaj chwilę i spróbuj ponownie.", 429)
    if resp.status_code != 200:
        raise AIError(_error_message(resp), resp.status_code)

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        reason = data.get("promptFeedback", {}).get("blockReason", "brak kandydatów")
        raise AIError(f"Gemini nie zwrócił odpowiedzi ({reason}).")
    parts = candidates[0].get("content", {}).get("parts", [])
    return {
        "text": "".join(p.get("text", "") for p in parts if not p.get("thought")),
        "thoughts": "\n\n".join(p.get("text", "") for p in parts if p.get("thought")),
        "finish_reason": candidates[0].get("finishReason"),
        "usage": data.get("usageMetadata", {}),
        "model_version": data.get("modelVersion", model),
        "elapsed_s": round(elapsed, 2),
        "raw": data,
    }
