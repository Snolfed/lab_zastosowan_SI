# UNESCO Evo-Route

**Laboratorium zastosowań sztucznej inteligencji — projekt nr 1**

> Wykorzystując algorytm ewolucyjny, znajdź optymalną trasę objazdową sześciu wybranych polskich obiektów wpisanych na listę UNESCO.

Aplikacja webowa, w której widać na żywo, jak algorytm ewolucyjny szuka najkrótszej zamkniętej trasy przez 6 obiektów UNESCO. Obok mapy pokazuje rodowód najlepszego osobnika i „tok myśli” algorytmu. Sześć obiektów losuje program z listy polskich wpisów UNESCO w Wikidata, a ich dane podaje konwersacyjna AI (Gemini lub Claude). Dane są niezależnie weryfikowane, a aplikacja porównuje odpowiedzi obu modeli.

## Kryteria oceny

| Ocena | Wymaganie | Realizacja |
|---|---|---|
| 3.0 | dane z uprzednio utworzonego pliku | `data/sites.json` jest wczytywany przy starcie |
| 4.0 | dane pozyskane za pomocą konwersacyjnej AI | widok **Dane AI**: losowanie obiektów → prompt → Gemini (REST API) → walidacja → weryfikacja → zapis; pełny zapis każdej rozmowy w `logs/` |
| 5.0 | + wizualizacja najlepszego rozwiązania na mapie | mapa Leaflet z trasą po realnych drogach (OSRM), animacja pokolenie po pokoleniu, motyw jasny i ciemny |

Dodatkowo:

- **losowanie obiektów**: 6 z 18 polskich wpisów UNESCO z Wikidata, z zapisanym ziarnem (powtarzalne), przycisk *Losuj inne*,
- **porównanie modeli AI** (Claude i Gemini): jak daleko od Wikidata i OpenStreetMap leżą punkty podane przez każdy model,
- **przegląd zupełny** wszystkich 5! = 120 tras jako dowód, że wynik AE jest optimum globalnym,
- **benchmark**: wiele uruchomień z różnymi ziarnami i skuteczność trafienia w optimum,
- **niezależna weryfikacja danych AI** w Wikidata (numer UNESCO, rok wpisu, położenie) i Nominatim/OpenStreetMap (czy współrzędne wskazują podany obiekt); dane z błędem weryfikacji nie są zapisywane jako aktualne,
- **genealogia**: rysunki tras kolejnych przodków (co po rodzicach, co nowe) i geny z zaznaczonym odcinkiem krzyżowania i miejscem mutacji w chromosomie,
- **tok myśli** algorytmu po polsku: nowe rekordy z wyjaśnieniem, jak powstały, stagnacja, zbieżność populacji,
- **testy jednostkowe** (42), m.in. operatorów OX/PMX na przykładach podręcznikowych, losowania obiektów, zapisu danych z AI i fragmentów kodu z pokazu.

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
3. Zrestartuj serwer. W widoku **Dane AI** zobaczysz wylosowane obiekty (**Losuj inne** losuje nowe), wybierz model i kliknij **Pobierz dane**.

Bez klucza aplikacja działa na danych zapisanych wcześniej. Aktualne obiekty wylosował program (ziarno 20261202, czyli data losowania), a ich dane podał **Claude Opus** w osobnej rozmowie z tym samym promptem, bo nie było wiadomo, ile zostało limitu API Gemini. Pierwsza odpowiedź Claude pomyliła wpis nr 564 (Zamość) z Toruniem i została odrzucona przez weryfikację; po dopisaniu do promptu miejscowości z Wikidata druga przeszła. W `logs/` są też rozmowy z pierwszej wersji projektu, w której 6 obiektów wybraliśmy sami (oznaczone *wybrane przez nas*). Każdą zaakceptowaną rozmowę z historii można przywrócić przyciskiem **Użyj**.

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
- **pokaz** (przycisk *Pokaz* u góry, nie na telefonie): 10 minut w 7 częściach. Kroki na mapie ustawiają parametry i otwierają widoki, a plansze pokazują porównanie modeli AI, porównanie parametrów (3 × 200 uruchomień na żywo) i fragmenty kodu czytane z plików. Kroki zmieniają przyciski, klawisze ← → albo pilot. Po zakończeniu wracają poprzednie ustawienia, widok i przebieg,
- **telefon**: wynik na górze, pasek widoków na dole i wysuwany panel (uchwyt: w górę powiększa, w dół zamyka),
- **motyw jasny / ciemny**: domyślnie według systemu, przycisk przełącza tryb automatyczny → jasny → ciemny,
- **dostępność**: pełna obsługa z klawiatury, układ rośnie razem z tekstem, a ruch i przezroczystość słuchają ustawień systemu,
- najlepsza trasa jest rysowana pełną geometrią dróg z OSRM (widać ją dokładnie także po przybliżeniu do ulic).

Skróty klawiszowe: spacja (odtwórz/pauza), ← → (pokolenie), Home / End, Esc (zamknij panel).

Każdy widok da się otworzyć adresem z parametrami, np. `/?seed=7&population=6&generations=20&gen=last&tab=tree&theme=light`
(parametry algorytmu jak w formularzu, `metric=haversine`, `start=krakow`, `gen=` numer lub `last`, `tab=route|thoughts|tree|ai|verify|settings`, `theme=light|dark`).

## Wylosowane obiekty

Program wylosował 6 z 18 polskich wpisów UNESCO z Wikidata (ziarno 20261202). Pierwszy wylosowany jest startem trasy.

| # | Obiekt | Miejscowość | Nr UNESCO | Rok |
|---|---|---|---|---|
| 0 | Stare Miasto w Zamościu (start) | Zamość | 564 | 1992 |
| 1 | Drewniane kościoły południowej Małopolski | Dębno Podhalańskie | 1053 | 2003 |
| 2 | Historyczne centrum Krakowa | Kraków | 29 | 1978 |
| 3 | Park Mużakowski | Łęknica | 1127 | 2004 |
| 4 | Auschwitz-Birkenau | Oświęcim | 31 | 1979 |
| 5 | Kalwaria Zebrzydowska | Kalwaria Zebrzydowska | 905 | 1999 |

Cztery obiekty leżą w Małopolsce, więc różnice między trasami są mniejsze niż przy obiektach rozrzuconych po kraju: najgorsza trasa ma 1934,1 km, a najlepsza 1734,9 km. O długości decydują głównie dalekie dojazdy do Zamościa i Łęknicy.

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

**Eliminacja duplikatów** okazała się kluczowa. Bez niej mała populacja w kilka pokoleń zapada się do 2–3 kopii jednej trasy. Na 300 losowych, asymetrycznych macierzach 6×6 skuteczność wzrosła z 58% do 98% (populacja 12), a przy parametrach domyślnych wynosi 99,8% (998/1000). Na danych projektu AE trafia w optimum w 100% uruchomień (1200/1200, obie metryki i wszystkie punkty startu), średnio w 3. pokoleniu.

Każdy osobnik ma numer i zapis pochodzenia (rodzice, operator, punkty cięcia, uczestnicy turnieju), a ziarno losowania czyni każdy przebieg odtwarzalnym.

## Odległości (`evo/geo.py`)

- **Drogowa** z [OSRM](https://project-osrm.org/) (OpenStreetMap): macierz odległości i czasów przejazdu oraz geometria odcinków do rysowania. Macierz jest lekko **asymetryczna** (np. Zamość → Kraków 319,7 km, Kraków → Zamość 318,2 km, przez ulice jednokierunkowe), dlatego trasa i jej odwrotność mają różne długości (1734,9 km wobec 1735,8 km).
- **Linia prosta**: wzór haversine'a na kuli o średnim promieniu Ziemi 6371,0088 km; na mapie rysowana jako łuk koła wielkiego.

Odpowiedzi OSRM są zapisywane w `data/osrm_cache.json`.

## Wynik

| Metryka | Optymalna trasa (start: Zamość) | Długość |
|---|---|---|
| drogowa | Zamość → Dębno Podhalańskie → Kalwaria Zebrzydowska → Oświęcim → Łęknica → Kraków → Zamość | **1734,9 km**, ok. 20 h 43 min jazdy |
| linia prosta | Zamość → Dębno Podhalańskie → Kraków → Kalwaria Zebrzydowska → Oświęcim → Łęknica → Zamość (oba kierunki są równie dobre) | **1352,3 km** |

Optimum w linii prostej to inny cykl niż po drogach: po drogach ma 1775,0 km i zajmuje 12. miejsce. Optymalność potwierdza przegląd zupełny wszystkich 120 tras.

## Dokumentacja i eksperymenty

Dokumentacja projektu: [`docs/LZSI_projekt_1.pdf`](docs/LZSI_projekt_1.pdf) (źródło LaTeX w `docs/`; sprawdzone w Tectonic/XeLaTeX, preambuła przygotowana też pod pdfLaTeX, np. na Overleaf).
Wszystkie liczby, tabele, wykresy i zrzuty ekranu w niej są generowane skryptami:

```bash
.venv/bin/python scripts/experiments.py      # przeglądy parametrów, siatka 2304 konfiguracji → docs/data/*.csv (kilka minut)
.venv/bin/python scripts/tex_tables.py       # tabele i liczby do LaTeX-a → docs/generated/*.tex
.venv/bin/python scripts/screenshots.py      # zrzuty ekranu (wymaga działającej aplikacji i Brave/Chromium) → docs/img/
cd docs && tectonic -X compile LZSI_projekt_1.tex
```

Najważniejszy wynik: optimum 1734,9 km znajdują prawie wszystkie badane ustawienia; najtaniej (średnio 22,5 oceny trasy zamiast 59,4 przy losowaniu)
konfiguracja N=4, p_c=0,7, p_m=0,2, turniej 4, elita 2, OX + inwersja.

## Struktura

```
app.py              serwer FastAPI (API + frontend)
evo/ga.py           algorytm ewolucyjny z genealogią
evo/analysis.py     przegląd zupełny i benchmark
evo/narrator.py     „tok myśli”: opis przebiegu po polsku
snippets.py         fragmenty kodu na plansze pokazu
evo/geo.py          haversine + OSRM (z cache)
evo/jsonio.py       bezpieczny zapis JSON i odczyt cache
ai/prompt.py        losowanie obiektów, prompt, schemat JSON odpowiedzi, walidacja
ai/gemini.py        klient REST Gemini
ai/verify.py        lista wpisów i weryfikacja (Wikidata, Nominatim)
ai/store.py         zbiór danych, logi rozmów i porównanie modeli
data/               sites.json (aktualne dane) + cache
logs/               pełne zapisy rozmów z AI
static/             interfejs (Leaflet, D3): mapa, panele, motywy, animacje
tests/              testy jednostkowe
scripts/            eksperymenty, tabele do dokumentacji, zrzuty ekranu
docs/               dokumentacja LaTeX/PDF, wyniki eksperymentów (CSV), zrzuty
```
