"""Zrzuty ekranu aplikacji do dokumentacji (Chromium/Brave w trybie headless, protokół DevTools).

Wymaga działającej aplikacji:  .venv/bin/python app.py
Uruchomienie:                  .venv/bin/python scripts/screenshots.py [http://127.0.0.1:8000 [nazwa ...]]

Każdy widok jest opisany parametrami w adresie (ziarno, parametry AE, pokolenie, zakładka),
więc zrzut da się odtworzyć w zwykłej przeglądarce tym samym linkiem. Zrzut jest robiony
dopiero, gdy wszystkie kafelki mapy są wczytane, a animacje (lot kamery, rysowanie trasy)
się zakończyły — przeglądarką steruje się przez DevTools (WebSocket z biblioteki standardowej).
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "img"
BROWSERS = ("brave", "chromium", "google-chrome-stable", "google-chrome")
PROFILE = Path.home() / ".cache" / "evo-route-screenshots"
PORT = 9333
WIDTH, HEIGHT, SCALE = 1600, 1000, 1.5

BAD = "population=4&generations=15&crossover_rate=0&mutation_rate=0.2&unique=0&seed=4"
BEST = "population=4&crossover_rate=1&mutation_rate=0.2&tournament=4&elite=2&seed=25"
SHOTS = {
    "optimum_road": "seed=25&gen=last",
    "gen0_road": "seed=25&gen=0",
    "optimum_haversine": "metric=haversine&seed=25&gen=last",
    "bad_params": f"{BAD}&gen=last",
    "best_params": f"{BEST}&gen=last",
    "lineage": "seed=25&gen=last&tab=tree",
    "verify": "seed=25&gen=last&tab=verify",
    "ai_data": "seed=25&gen=last&tab=ai",
}

# gotowe = wszystkie kafelki wczytane, żadna skończona animacja w toku, mapa się nie porusza
READY_JS = """(() => {
  const tiles = [...document.querySelectorAll('.leaflet-tile-container img')];
  const pending = tiles.filter(t => !t.complete).length;
  const anims = document.getAnimations().filter(a => a.playState === 'running'
      && Number.isFinite(a.effect?.getComputedTiming().endTime)).length;
  const moving = !!document.querySelector('.leaflet-zoom-anim, .leaflet-pan-anim');
  const pane = document.querySelector('.leaflet-map-pane');
  const view = (pane ? getComputedStyle(pane).transform : '')
      + [...document.querySelectorAll('.leaflet-tile-container')].map(c => c.style.transform).join();
  return JSON.stringify({ready: document.readyState === 'complete' && tiles.length > 0 && !pending && !anims && !moving,
                         tiles: tiles.length, pending, anims, moving, view});
})()"""


class DevTools:
    """Minimalny klient WebSocket (RFC 6455) do protokołu Chrome DevTools."""

    def __init__(self, ws_url: str):
        host, path = ws_url.removeprefix("ws://").split("/", 1)
        h, p = host.split(":")
        self.sock = socket.create_connection((h, int(p)), timeout=60)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall(
            f"GET /{path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode()
        )
        resp = b""
        while b"\r\n\r\n" not in resp:
            resp += self.sock.recv(4096)
        if b" 101 " not in resp.split(b"\r\n", 1)[0]:
            raise RuntimeError(resp.decode(errors="replace"))
        self.buf = resp.split(b"\r\n\r\n", 1)[1]
        self.next_id = 0

    def _read(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise ConnectionError("DevTools zamknął połączenie")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv_message(self) -> dict:
        data = b""
        while True:
            b0, b1 = self._read(2)
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            data += self._read(n)
            if b0 & 0x80:  # FIN — koniec (ewentualnie pofragmentowanej) wiadomości
                return json.loads(data)

    def call(self, method: str, **params) -> dict:
        self.next_id += 1
        payload = json.dumps({"id": self.next_id, "method": method, "params": params}).encode()
        n = len(payload)
        if n < 126:
            header = bytes([0x81, 0x80 | n])
        elif n < 65536:
            header = bytes([0x81, 0x80 | 126]) + struct.pack(">H", n)
        else:
            header = bytes([0x81, 0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        self.sock.sendall(header + mask + bytes(b ^ mask[k % 4] for k, b in enumerate(payload)))
        while True:  # pomijamy zdarzenia, czekamy na odpowiedź na to polecenie
            msg = self._recv_message()
            if msg.get("id") == self.next_id:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})


def browser() -> str:
    for name in BROWSERS:
        if path := shutil.which(name):
            return path
    raise SystemExit("Nie znaleziono przeglądarki Chromium/Brave/Chrome.")


def page_target() -> str:
    for _ in range(100):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
                pages = [t for t in json.load(r) if t["type"] == "page"]
            if pages:
                return pages[0]["webSocketDebuggerUrl"]
        except OSError:
            pass
        time.sleep(0.2)
    raise SystemExit("Przeglądarka nie wystartowała z DevTools.")


def main() -> None:
    base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
    names = sys.argv[2:] or list(SHOTS)
    OUT.mkdir(parents=True, exist_ok=True)
    # bez przechwytywania wyjścia: proces raportowania błędów przeglądarki trzyma je otwarte długo po zamknięciu
    proc = subprocess.Popen(
        [browser(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={PROFILE}",
         f"--remote-debugging-port={PORT}", f"--window-size={WIDTH},{HEIGHT}",
         # oszczędnie z pamięcią (laptop z 4 GB RAM): jeden proces renderujący, bez rozszerzeń
         "--renderer-process-limit=1", "--disable-extensions", "--disable-background-networking",
         "--disable-component-update", "--no-first-run", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        dt = DevTools(page_target())
        dt.call("Emulation.setDeviceMetricsOverride", width=WIDTH, height=HEIGHT, deviceScaleFactor=SCALE, mobile=False)
        for name in names:
            url = f"{base}/?theme=light&{SHOTS[name]}"
            dt.call("Page.navigate", url=url)
            time.sleep(1.5)  # start wczytywania i lotu kamery
            state, stable = {}, 0
            for _ in range(120):  # najwyżej ~60 s
                prev = state.get("view")
                res = dt.call("Runtime.evaluate", expression=READY_JS, returnByValue=True)["result"]
                state = json.loads(res["value"]) if "value" in res else {"ready": False, "tiles": 0}  # strona jeszcze się wczytuje
                # lot kamery Leafleta (flyTo) nie ma klasy animacji — widok musi też stać w miejscu
                stable = stable + 1 if state["ready"] and state.get("view") == prev else 0
                if stable >= 3:  # gotowe przez ~1,5 s z rzędu
                    break
                time.sleep(0.5)
            else:
                print(f"  uwaga: {name} nie ustabilizował się: {state}")
            # JPEG: kilka razy mniejszy od PNG, a pdfLaTeX (np. Overleaf) wkleja go bez przeliczania
            shot = dt.call("Page.captureScreenshot", format="jpeg", quality=88)
            (OUT / f"{name}.jpg").write_bytes(base64.b64decode(shot["data"]))
            print(f"{name}.jpg  <-  {url}   ({state['tiles']} kafelków)")
    finally:
        proc.terminate()
        proc.wait(timeout=20)


if __name__ == "__main__":
    main()
