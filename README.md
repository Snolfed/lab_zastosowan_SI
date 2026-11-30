# UNESCO Evo-Route

**Laboratorium zastosowań sztucznej inteligencji — projekt nr 1**

> Wykorzystując algorytm ewolucyjny, znajdź optymalną trasę objazdową sześciu wybranych polskich obiektów wpisanych na listę UNESCO.

Aplikacja webowa, w której widać na żywo, jak algorytm ewolucyjny szuka najkrótszej zamkniętej trasy przez 6 obiektów UNESCO. Obok mapy pokazuje rodowód najlepszego osobnika i „tok myśli” algorytmu. Dane o obiektach pochodzą od konwersacyjnej AI (Gemini lub Claude) i są niezależnie weryfikowane.

## Kryteria oceny

| Ocena | Wymaganie | Realizacja |
|---|---|---|
| 3.0 | dane z uprzednio utworzonego pliku | `data/sites.json` jest wczytywany przy starcie |
| 4.0 | dane pozyskane za pomocą konwersacyjnej AI | widok **Dane AI**: prompt → Gemini (REST API) → walidacja → weryfikacja → zapis; pełny zapis każdej rozmowy w `logs/` |
| 5.0 | + wizualizacja najlepszego rozwiązania na mapie | mapa Leaflet z trasą po realnych drogach (OSRM), animacja pokolenie po pokoleniu, motyw jasny i ciemny |

Dodatkowo:

- **przegląd zupełny** wszystkich 5! = 120 tras jako dowód, że wynik AE jest optimum globalnym,
- **benchmark**: wiele uruchomień z różnymi ziarnami i skuteczność trafienia w optimum,
- **niezależna weryfikacja danych AI** w Wikidata (numer UNESCO, rok wpisu, położenie) i Nominatim/OpenStreetMap (czy współrzędne wskazują podany obiekt); dane z błędem weryfikacji nie są zapisywane jako aktualne,
- **genealogia**: rysunki tras kolejnych przodków (co po rodzicach, co nowe) i geny z zaznaczonym odcinkiem krzyżowania i miejscem mutacji w chromosomie,
- **tok myśli** algorytmu po polsku: nowe rekordy z wyjaśnieniem, jak powstały, stagnacja, zbieżność populacji,
- **testy jednostkowe** (37), m.in. operatorów OX/PMX na przykładach podręcznikowych, zapisu danych z AI i fragmentów kodu z pokazu.

## Uruchomienie

Wymagany Python ≥ 3.11 i dostęp do internetu (kafelki mapy, przy pierwszym uruchomieniu także OSRM).

```bash
python -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

Następnie otwórz <http://127.0.0.1:8000>.

### Gemini (opcjonalnie, dla danych „na żywo”)

1. Wygeneruj darmowy klucz w [Google AI Studio](https://aistudio.google.com/apikey).
2. `cp .env.example .env` i wpisz `GEMINI_API_KEY=...` (opcjonalnie `GEMINI_MODEL=...`).
3. Zrestartuj serwer. W widoku **Dane AI** wybierz model i kliknij **Pobierz dane**.

Bez klucza aplikacja działa na danych zapisanych wcześniej. Aktualne dane pochodzą z modelu **Gemini 3.8 Flash** (log z tokiem myślenia modelu w `logs/`). Wcześniej, tym samym promptem, dane pozyskano w rozmowie z Claude (Anthropic); ten log też jest w `logs/`, a oba zbiory przeszły weryfikację 6/6. Każdą zaakceptowaną rozmowę z historii można przywrócić przyciskiem **użyj**.

### Testy

```bash
.venv/bin/python -m unittest -v
```

## Interfejs

Mapa zajmuje cały ekran, a sterowanie leży na małych wyspach z lekkiego szkła:

- **góra**: źródło danych, wynik (długość najlepszej trasy, optimum albo ile do niego brakuje, czas jazdy) oraz przyciski mapy: cała trasa, zoom, satelita, motyw,
- **pasek po prawej** otwiera i zamyka panel z jednym z pięciu widoków:
  - *Trasa*: ranga, odkryte trasy i lista przystanków; długość każdego odcinka listy jest proporcjonalna do kilometrów, a kliknięcie przenosi do niego mapę,
  - *Tok myśli*: opis przebiegu; kliknięcie rekordu pokazuje go w rodowodzie,
  - *Rodowód*: każdy osobnik to rysunek swojej trasy. Duży rysunek pokazuje odcinki po rodzicach (linia ciągła) i nowe (kropki), a miniatury prowadzą od pierwszego przodka do wyniku, zawsze przez lepszego z rodziców. Drugi pasek pokazuje pozostałych przodków. Pod spodem geny krok po kroku,
  - *Dane AI* i *Dowód*,
- **odtwarzacz na dole**: pokolenia, wykres zbieżności (kliknięcie przenosi do pokolenia), prędkość, ustawienia przebiegu (odległości, start, parametry algorytmu) i przycisk *Uruchom*. Nad nim widać ostatni komunikat algorytmu,
- **pokaz** (przycisk *Pokaz* u góry, nie na telefonie): 10 minut w 7 częściach. Kroki na mapie ustawiają parametry i otwierają widoki, a plansze pokazują porównanie parametrów (3 × 200 uruchomień na żywo) i fragmenty kodu czytane z plików. Kroki zmieniają przyciski, klawisze ← → albo pilot. Po zakończeniu wracają poprzednie ustawienia, widok i przebieg,
- **telefon**: wynik na górze, pasek widoków na dole i wysuwany panel (uchwyt: w górę powiększa, w dół zamyka),
- **motyw jasny / ciemny**: domyślnie według systemu, przycisk przełącza tryb automatyczny → jasny → ciemny,
- **dostępność**: pełna obsługa z klawiatury, układ rośnie razem z tekstem, a ruch i przezroczystość słuchają ustawień systemu,
- najlepsza trasa jest rysowana pełną geometrią dróg z OSRM (widać ją dokładnie także po przybliżeniu do ulic).

Skróty klawiszowe: spacja (odtwórz/pauza), ← → (pokolenie), Home / End, Esc (zamknij panel).

Każdy widok da się otworzyć adresem z parametrami, np. `/?seed=7&population=6&generations=20&gen=last&tab=tree&theme=light`
(parametry algorytmu jak w formularzu, `metric=haversine`, `start=wroclaw`, `gen=` numer lub `last`, `tab=route|thoughts|tree|ai|verify|settings`, `theme=light|dark`).

## Wybrane obiekty

| # | Obiekt | Nr UNESCO | Rok |
|---|---|---|---|
| 1 | Zamek krzyżacki w Malborku | 847 | 1997 |
| 2 | Średniowieczny zespół miejski Torunia | 835 | 1997 |
| 3 | Historyczne centrum Warszawy | 30 | 1980 |
| 4 | Stare Miasto w Zamościu | 564 | 1992 |
| 5 | Historyczne centrum Krakowa | 29 | 1978 |
| 6 | Hala Stulecia we Wrocławiu | 1165 | 2006 |

Obiekty są rozrzucone po całej Polsce, więc kolejność odwiedzin naprawdę ma znaczenie (najgorsza trasa jest ok. 1,67 razy dłuższa od najlepszej: 2807 km wobec 1681 km).

## Algorytm ewolucyjny (`evo/ga.py`)

| Element | Wybór |
|---|---|
| Reprezentacja | permutacja 5 obiektów (start ustalony); trasa = start → chromosom → start |
| Funkcja celu | długość zamkniętej trasy z macierzy odległości, liczona **kierunkowo** (minimalizacja) |
| Inicjalizacja | losowe, różne permutacje |
| Selekcja | turniejowa (domyślnie k = 3) |
| Krzyżowanie | OX (order crossover, Davis) lub PMX; p = 0,85 |
| Mutacja | inwersja odcinka lub zamiana dwóch genów; p = 0,35 |
| Elitaryzm | najlepszy osobnik przechodzi bez zmian |
| Eliminacja duplikatów | potomek identyczny z osobnikiem już obecnym w nowym pokoleniu jest mutowany |
| Parametry domyślne | populacja 14, 100 pokoleń (limit: populacja × pokolenia ≤ 20 000) |

**Eliminacja duplikatów** okazała się kluczowa. Bez niej mała populacja w kilka pokoleń zapada się do 2–3 kopii jednej trasy. Na 300 losowych, asymetrycznych macierzach 6×6 skuteczność wzrosła z 58% do 98% (populacja 12), a przy parametrach domyślnych wynosi 99,8% (998/1000). Na danych projektu AE trafia w optimum w 100% uruchomień (1200/1200, obie metryki i różne punkty startu), średnio w 2–4 pokoleniu.

Każdy osobnik ma numer i zapis pochodzenia (rodzice, operator, punkty cięcia, uczestnicy turnieju), a ziarno losowania czyni każdy przebieg odtwarzalnym.

## Odległości (`evo/geo.py`)

- **Drogowa** z [OSRM](https://project-osrm.org/) (OpenStreetMap): macierz odległości i czasów przejazdu oraz geometria odcinków do rysowania. Macierz jest lekko **asymetryczna** (np. Kraków → Warszawa 301,1 km, Warszawa → Kraków 301,3 km, przez ulice jednokierunkowe), dlatego trasa i jej odwrotność mają różne długości (1680,9 km wobec 1684,2 km).
- **Linia prosta**: wzór haversine'a na kuli o średnim promieniu Ziemi 6371,0088 km; na mapie rysowana jako łuk koła wielkiego.

Odpowiedzi OSRM są zapisywane w `data/osrm_cache.json`.

## Wynik

| Metryka | Optymalna trasa (start: Kraków) | Długość |
|---|---|---|
| drogowa | Kraków → Wrocław → Toruń → Malbork → Warszawa → Zamość → Kraków | **1680,9 km**, ok. 20 h 07 min jazdy |
| linia prosta | ta sama pętla (macierz symetryczna, więc oba kierunki są równie dobre) | **1302,3 km** |

Wyniki dla danych z Gemini 3.8 Flash. Optymalność potwierdza przegląd zupełny wszystkich 120 tras; w benchmarku AE trafił w optimum w 300/300 uruchomień dla obu metryk.

## Dokumentacja i eksperymenty

Dokumentacja projektu: [`docs/LZSI_projekt_1.pdf`](docs/LZSI_projekt_1.pdf) (źródło LaTeX w `docs/`; sprawdzone w Tectonic/XeLaTeX, preambuła przygotowana też pod pdfLaTeX, np. na Overleaf).
Wszystkie liczby, tabele, wykresy i zrzuty ekranu w niej są generowane skryptami:

```bash
.venv/bin/python scripts/experiments.py      # przeglądy parametrów, siatka 2304 konfiguracji → docs/data/*.csv (~12 min)
.venv/bin/python scripts/tex_tables.py       # tabele i liczby do LaTeX-a → docs/generated/*.tex
.venv/bin/python scripts/screenshots.py      # zrzuty ekranu (wymaga działającej aplikacji i Brave/Chromium) → docs/img/
cd docs && tectonic -X compile LZSI_projekt_1.tex
```

Najważniejszy wynik: optimum 1680,9 km znajdują wszystkie badane ustawienia pojedynczych parametrów; najtaniej (średnio 22,1 oceny trasy zamiast 60,4 przy losowaniu)
konfiguracja N=4, p_c=1, p_m=0,2, turniej 4, elita 2, OX + inwersja.

## Struktura

```
app.py              serwer FastAPI (API + frontend)
evo/ga.py           algorytm ewolucyjny z genealogią
evo/analysis.py     przegląd zupełny i benchmark
evo/narrator.py     „tok myśli”: opis przebiegu po polsku
snippets.py         fragmenty kodu na plansze pokazu
evo/geo.py          haversine + OSRM (z cache)
evo/jsonio.py       bezpieczny zapis JSON i odczyt cache
ai/prompt.py        prompt, schemat JSON odpowiedzi, walidacja
ai/gemini.py        klient REST Gemini
ai/verify.py        weryfikacja w Wikidata i Nominatim
ai/store.py         zbiór danych i logi rozmów
data/               sites.json (aktualne dane) + cache
logs/               pełne zapisy rozmów z AI
static/             interfejs (Leaflet, D3): mapa, panele, motywy, animacje
tests/              testy jednostkowe
scripts/            eksperymenty, tabele do dokumentacji, zrzuty ekranu
docs/               dokumentacja LaTeX/PDF, wyniki eksperymentów (CSV), zrzuty
```
