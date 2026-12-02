// Tryb pokazu: kroki na żywej aplikacji oraz pełnoekranowe plansze z porównaniem i kodem.
// Zmiana kroku jest ręczna, żeby pytanie w trakcie niczego nie zepsuło; zegar tylko pokazuje plan.

import { compareAITable } from "./ai-panel.js";
import { $, api, esc, num, toast } from "./util.js";

const RUNS = 200;
const DEFAULTS = {
  population: 14, generations: 100, crossover_rate: 0.85, mutation_rate: 0.35, tournament: 3, elite: 1,
  crossover: "OX", mutation: "inversion", unique: true, seed: 25,
};
const PRESETS = [
  { name: "Słabe", params: { ...DEFAULTS, population: 4, generations: 15, crossover_rate: 0, mutation_rate: 0.2, unique: false, seed: 4 },
    text: "Mała populacja bez krzyżowania i z kopiami tras szybko traci różnorodność i może utknąć." },
  { name: "Domyślne", params: DEFAULTS,
    text: "Więcej tras, krzyżowanie i usuwanie kopii. Populacja zachowuje różnorodność." },
  { name: "Najlepsze", params: { ...DEFAULTS, population: 4, crossover_rate: 1, mutation_rate: 0.2, tournament: 4, elite: 2 },
    text: "Turniej obejmuje całą populację i zawsze wygrywa najlepsza trasa, więc działa to jak przeszukiwanie lokalne z ruchami 2-opt." },
];
const PARAM_ROWS = [
  ["population", "Populacja"], ["generations", "Pokolenia"], ["crossover_rate", "P. krzyżowania"], ["mutation_rate", "P. mutacji"],
  ["tournament", "Turniej"], ["elite", "Elita"], ["unique", "Bez duplikatów"],
];

// Krok z `params` działa na żywej aplikacji (bez `gen` przebieg odtwarza się od zera), pozostałe to plansze
// (`board`: "ai" porównanie modeli, "bench" porównanie parametrów, "code" fragment kodu).
// sec = zaplanowany czas w sekundach.
const buildSteps = (snippets) => [
  { section: "Problem i dane z AI", sec: 45, params: DEFAULTS, gen: "0", view: "ai",
    text: "Jaka jest najkrótsza trasa przez obiekty UNESCO, które losowo wybrała AI, z powrotem do startu? Dane od AI sprawdzono w Wikidata i OpenStreetMap." },
  { section: "Problem i dane z AI", title: "Porównanie modeli AI", sec: 40, board: "ai",
    text: "Ten sam prompt, różne modele. Każdy sam wybrał obiekty, a Wikidata i OpenStreetMap sprawdziły podane punkty." },
  { section: "Jak działa algorytm", sec: 80, params: DEFAULTS, view: "thoughts",
    text: "Losowe trasy, turniej, krzyżowanie, mutacja i elita. Każdy rekord pokazuje, z których rodziców powstał." },
  { section: "Rodowód", sec: 50, params: DEFAULTS, gen: "last", view: "tree",
    text: "Linia ciągła to odcinki po rodzicach, kropki to nowe. Niżej są geny krok po kroku." },
  ...PRESETS.map((p) => ({ section: "Parametry", title: `Parametry: ${p.name.toLowerCase()}`, sec: 35, params: p.params, view: "settings", text: p.text })),
  { section: "Porównanie", sec: 40, board: "bench", text: `Każdy zestaw uruchomiony ${RUNS} razy.` },
  ...snippets.map((s) => ({ section: "Kod", title: s.title, sec: 25, board: "code", snippet: s, text: s.note })),
  { section: "Dowód", sec: 40, params: DEFAULTS, gen: "last", view: "verify",
    text: "Przegląd zupełny sprawdza wszystkie trasy, więc wiadomo, która jest najkrótsza." },
];

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export class Show {
  // onBegin zapamiętuje stan aplikacji, onStep ustawia krok na żywo, onBoard wstrzymuje przebieg,
  // onEnd przywraca stan, getContext podaje metrykę, start i liczbę wszystkich tras.
  constructor(hooks) {
    this.hooks = hooks;
    this.active = false;
    $("#show-btn").onclick = (e) => this.begin(!e.detail);
    $("#show-prev").onclick = () => this.go(this.i - 1);
    $("#show-next").onclick = () => this.go(this.i + 1);
    $("#show-close").onclick = () => this.end();
  }

  async begin(fromKeyboard) {
    if (this.active || $("#show-btn").disabled) return;
    $("#show-btn").disabled = true;
    try {
      this.steps = buildSteps(await api("/api/snippets"));
    } catch (e) {
      toast(`Nie udało się wczytać pokazu: ${e.message}`);
      return;
    } finally {
      $("#show-btn").disabled = false;
    }
    if (!this.hooks.onBegin()) return toast("Poczekaj, aż wczytają się dane i pierwszy przebieg.", "info");
    this.active = true;
    this.bench = { results: [], busy: false };
    this.sections = [...new Set(this.steps.map((s) => s.section))];
    $("#show-dots").innerHTML = this.sections.map((s) => `<button aria-label="${esc(s)}" title="${esc(s)}"></button>`).join("");
    [...$("#show-dots").children].forEach((b, k) => (b.onclick = () => this.go(this.steps.findIndex((s) => s.section === this.sections[k]))));
    document.body.classList.add("showing");
    $("#show-card").hidden = false;
    this.started = Date.now();
    this.timer = setInterval(() => this.tick(), 1000);
    this.go(0);
    if (fromKeyboard) $("#show-next").focus();
  }

  end() {
    this.active = false;
    clearInterval(this.timer);
    this.setBoard(false);
    document.body.classList.remove("showing");
    $("#show-card").hidden = true;
    this.hooks.onEnd();
    $("#show-btn").focus();
  }

  go(i) {
    if (!this.steps[i]) return;
    this.i = i;
    const step = this.steps[i];
    const at = this.sections.indexOf(step.section);
    $("#show-title").textContent = `${at + 1}/${this.sections.length} ${step.title ?? step.section}`;
    $("#show-text").textContent = step.text;
    [...$("#show-dots").children].forEach((b, k) => {
      b.classList.toggle("done", k <= at);
      if (k === at) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    });
    $("#show-prev").disabled = i === 0;
    $("#show-next").disabled = i === this.steps.length - 1;
    this.tick();

    this.setBoard(!step.params);
    if (step.params) this.hooks.onStep(step);
    else {
      this.hooks.onBoard();
      if (step.board === "code") this.renderCode(step);
      else if (step.board === "ai") this.renderAICompare(step);
      else this.renderCompare();
      $("#board").scrollTop = 0;
    }
  }

  // Plansza zasłania aplikację, więc Tab nie może tam wchodzić.
  setBoard(on) {
    document.body.classList.toggle("show-board", on);
    $("#board").hidden = !on;
    for (const el of document.body.children) el.inert = on && !el.matches("#board, .caption-row, #toast");
  }

  tick() {
    const planned = (n) => this.steps.slice(0, n).reduce((t, s) => t + s.sec, 0);
    const elapsed = (Date.now() - this.started) / 1000;
    $("#show-time").textContent = clock(elapsed);
    $("#show-time").classList.toggle("late", elapsed > planned(this.i + 1));
    $("#show-plan").textContent = `krok do ${clock(planned(this.i + 1))}, całość ${clock(planned(this.steps.length))}`;
  }

  // Zwraca true, jeśli klawisz należy do pokazu. Esc nie kończy pokazu, bo łatwo nacisnąć go przypadkiem.
  onKey(e) {
    if (!this.active || e.altKey || e.ctrlKey || e.metaKey) return false;
    const move = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]; // PageUp/PageDown wysyłają piloty
    if (move) {
      e.preventDefault();
      this.go(this.i + move);
      return true;
    }
    return !this.steps[this.i].params; // pod planszą nic nie reaguje
  }

  renderCode({ snippet, title, text }) {
    const { file, line, code } = snippet;
    const all = this.steps.filter((s) => s.snippet);
    const longest = Math.max(...code.map((l) => l.text.length));
    $("#board").innerHTML = `
      <header><h2>${esc(title)}</h2><span>Kod ${all.findIndex((s) => s.snippet === snippet) + 1} z ${all.length}, <code>${esc(file)}:${line}</code></span></header>
      <p>${esc(text)}</p>
      <pre tabindex="0" aria-label="Kod: ${esc(title)}" style="--rows:${code.length};--cols:${longest}">${code
        .map((l) => (l.mark ? `<mark>${esc(l.text)}</mark>` : `<span>${esc(l.text) || " "}</span>`))
        .join("")}</pre>`;
  }

  async renderAICompare(step) {
    $("#board").innerHTML = `<header><h2>${esc(step.title)}</h2></header><p>${esc(step.text)}</p><div id="board-ai"><span class="spinner"></span></div>`;
    let html;
    try {
      html = compareAITable(await api("/api/ai/compare"));
    } catch (e) {
      html = `<p class="err">${esc(e.message)}</p>`;
    }
    if (this.active && this.steps[this.i] === step) $("#board-ai").innerHTML = html; // w międzyczasie mógł być inny krok
  }

  renderCompare() {
    const { results, busy } = this.bench;
    const { count } = this.hooks.getContext();
    const cell = (v) => (typeof v === "boolean" ? (v ? "tak" : "nie") : String(v).replace(".", ","));
    const row = (label, value) => `<tr><th scope="row">${label}</th>${PRESETS.map((p, k) => `<td>${value(p, k)}</td>`).join("")}</tr>`;
    const result = (fn) => (_, k) => (results[k] ? fn(results[k]) : busy && k === results.length ? '<span class="spinner"></span>' : "—");
    $("#board").innerHTML = `
      <header><h2>Porównanie parametrów</h2><span>OX i inwersja, ziarna 1–${RUNS}</span></header>
      <div class="table-box"><table class="compare">
        <thead><tr><td></td>${PRESETS.map((p) => `<th scope="col">${p.name}</th>`).join("")}</tr></thead>
        <tbody>${PARAM_ROWS.map(([key, label]) => row(label, (p) => cell(p.params[key]))).join("")}</tbody>
        <tbody class="results" aria-live="polite">
          ${row("Trafienia w optimum", result((r) => `${r.success}/${r.runs}`))}
          ${row("Średnia strata", result((r) => `${num(r.mean_gap_pct, 2)}%`))}
          ${row("Śr. ocen tras do optimum", result((r) => (r.success === r.runs ? num(r.mean_evals_to_best, 1) : "—")))}
        </tbody>
      </table></div>
      <p>Liczbę ocen podaję tylko wtedy, gdy każdy przebieg trafił w optimum. Losowe sprawdzanie bez powtórzeń potrzebuje średnio ${num((count + 1) / 2, 1)} oceny.</p>
      <button class="btn primary" id="show-bench" ${busy ? "disabled" : ""}>${busy ? "Liczę…" : `Policz ${PRESETS.length} × ${RUNS} uruchomień`}</button>`;
    $("#show-bench").onclick = () => this.compare();
  }

  async compare() {
    const bench = (this.bench = { results: [], busy: true });
    const { metric, start } = this.hooks.getContext();
    // wynik może przyjść już na innym kroku albo po zakończeniu pokazu
    const refresh = () => {
      const step = this.active && this.bench === bench && this.steps[this.i];
      if (step?.board === "bench") this.renderCompare();
    };
    refresh();
    try {
      for (const { params } of PRESETS) {
        bench.results.push(await api("/api/benchmark", { method: "POST", body: { ...params, metric, start, seed: 1, runs: RUNS } }));
        refresh();
      }
    } catch (e) {
      toast(e.message);
    }
    bench.busy = false;
    refresh();
  }
}
