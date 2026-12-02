// Widok „Dowód”: przegląd zupełny, histogram wszystkich tras, benchmark i macierz odległości.

import { icon } from "./icons.js";
import { abbr, api, esc, km, num } from "./util.js";

export class VerifyPanel {
  constructor(el, { onPreview, getRequest }) {
    this.el = el;
    this.onPreview = onPreview;
    this.getRequest = getRequest;
  }

  render(run, state) {
    if (run === this.run && state === this.state) return; // ten sam przebieg: zostaje też wynik benchmarku
    this.run = run;
    this.state = state;
    const names = state.sites.map((s) => s.city);
    const route = (genes) => [run.start, ...genes, run.start].map((k) => esc(names[k])).join(" → ");
    const ex = run.exhaustive;
    const gap = run.best.length - ex.optimum.length;
    const isOpt = gap <= 1e-6;
    const matrix = state.matrices[run.metric].distance_km;
    let asym = 0;
    matrix.forEach((row, i) => row.forEach((d, j) => (asym = Math.max(asym, Math.abs(d - matrix[j][i])))));

    this.count = ex.count;
    this.el.innerHTML = `
      <div class="card">
        <div class="verdict${isOpt ? "" : " warn"}">${icon(isOpt ? "check" : "flag", 20)}
          <div>${isOpt ? "Znaleziona trasa jest <b>optimum globalnym</b>." : `Do optimum brakuje <b>${km(gap)}</b>.`}
          <small>Ranga ${run.rank} z ${ex.count}, znaleziona w pokoleniu ${run.best_found_at}. AE odwiedził ${run.explored} z ${ex.count} tras.</small></div>
        </div>
      </div>

      <div class="card">
        <h3>Przegląd zupełny (${ex.count} tras = ${matrix.length - 1}!)</h3>
        <dl class="kv">
          <dt>Optimum</dt><dd>${km(ex.optimum.length, 2)}<br>${route(ex.optimum.genes)}</dd>
          <dt>Najgorsza</dt><dd>${km(ex.worst.length, 2)}</dd>
          <dt>AE</dt><dd>${km(run.best.length, 2)}</dd>
        </dl>
        <svg id="hist" role="img" aria-label="Histogram długości wszystkich tras z zaznaczonym optimum i wynikiem AE"></svg>
        <details open><summary>10 najkrótszych tras (wskaż, aby zobaczyć na mapie)</summary>
          <table class="data"><thead><tr><th>#</th><th>Trasa</th><th class="num">Długość</th></tr></thead><tbody>
          ${ex.top
            .map(
              (t, i) => `<tr>
                <td>${i + 1}</td><td><button class="route-btn" data-genes="${t.genes.join(",")}">${t.genes.map((g) => abbr(names[g])).join(" ")}</button></td><td class="num">${km(t.length, 2)}</td></tr>`,
            )
            .join("")}
          </tbody></table>
        </details>
      </div>

      <div class="card">
        <h3>Skuteczność w wielu uruchomieniach</h3>
        <div class="row"><label>Uruchomień <input id="bench-runs" type="number" min="1" max="2000" value="100"></label>
          <button class="btn" id="bench-go">Policz</button></div>
        <div id="bench-out"><p class="hint">Te same parametry co w ustawieniach przebiegu, kolejne ziarna losowania. Sprawdza, jak często AE trafia w optimum.</p></div>
      </div>

      <div class="card">
        <h3>Odległości [km], ${run.metric === "road" ? "drogi (OSRM)" : "linia prosta (haversine)"}</h3>
        <table class="data matrix"><thead><tr><th>z \\ do</th>${names.map((n) => `<th>${abbr(n)}</th>`).join("")}</tr></thead><tbody>
        ${matrix
          .map((row, i) => {
            const min = Math.min(...row.filter((_, j) => j !== i));
            return `<tr><th>${abbr(names[i])}</th>${row
              .map((d, j) => `<td class="${i === j ? "diag" : d === min ? "min" : ""}">${i === j ? "·" : num(d, 1)}</td>`)
              .join("")}</tr>`;
          })
          .join("")}</tbody></table>
        <p class="hint">Podkreślone: najbliższy sąsiad. Maks. asymetria A→B vs B→A: ${km(asym, 2)}${run.metric === "road" ? " (ulice jednokierunkowe; AE liczy trasę kierunkowo)" : ""}.
        ${run.metric === "road" ? ` Punkty przyciągnięte do dróg: ${state.matrices.road.snap_m.map((m) => Math.round(m) + " m").join(", ")}.` : ""}</p>
      </div>`;

    this.drawHistogram();
    this.el.querySelectorAll("[data-genes]").forEach((b) => {
      b.onmouseenter = b.onfocus = b.onclick = () => this.onPreview(b.dataset.genes.split(",").map(Number));
      b.onmouseleave = () => this.onPreview(null);
    });
    this.el.querySelector("#bench-go").onclick = () => this.benchmark();
  }

  drawHistogram() {
    const svg = d3.select(this.el.querySelector("#hist"));
    const width = svg.node().getBoundingClientRect().width || 400, height = 130;
    const m = { l: 16, r: 16, t: 10, b: 18 };
    const lengths = this.run.exhaustive.lengths;
    const x = d3.scaleLinear().domain(d3.extent(lengths)).nice().range([m.l, width - m.r]);
    const bins = d3.bin().domain(x.domain()).thresholds(24)(lengths);
    const y = d3.scaleLinear().domain([0, d3.max(bins, (b) => b.length)]).range([height - m.b, m.t]);
    svg.attr("viewBox", `0 0 ${width} ${height}`).selectAll("*").remove();
    svg.append("g").selectAll("rect").data(bins).join("rect")
      .attr("x", (b) => x(b.x0) + 1).attr("width", (b) => Math.max(0, x(b.x1) - x(b.x0) - 2))
      .attr("y", (b) => y(b.length)).attr("height", (b) => y(0) - y(b.length)).attr("class", "h-bar");
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
      .call(d3.axisBottom(x).ticks(5).tickFormat((v) => num(v, 0)));
    const mark = (v, cls, label, dy) => {
      svg.append("line").attr("class", cls).attr("x1", x(v)).attr("x2", x(v)).attr("y1", m.t - 4).attr("y2", height - m.b).attr("stroke-width", 2);
      svg.append("text").attr("class", cls).attr("x", x(v) + 4).attr("y", m.t + dy).text(label);
    };
    mark(this.run.exhaustive.optimum.length, "h-opt", "optimum", 2);
    mark(this.run.best.length, "h-ae", "AE", 14);
  }

  async benchmark() {
    const out = this.el.querySelector("#bench-out");
    const runs = Number(this.el.querySelector("#bench-runs").value) || 100;
    out.innerHTML = `<p><span class="spinner"></span> Liczę ${runs} uruchomień…</p>`;
    try {
      const b = await api("/api/benchmark", { method: "POST", body: { ...this.getRequest(), runs } });
      out.innerHTML = `<dl class="kv">
        <dt>Trafienia w optimum</dt><dd><b class="okmsg">${b.success}/${b.runs}</b> (${num(100 * b.success_rate, 1)}%)</dd>
        <dt>Śr. pokolenie trafienia</dt><dd>${b.mean_found_at == null ? "—" : num(b.mean_found_at, 2)}</dd>
        <dt>Śr. / maks. strata</dt><dd>${num(b.mean_gap_pct, 3)}% / ${num(b.max_gap_pct, 2)}%</dd>
        <dt>Śr. odwiedzone trasy</dt><dd>${num(b.mean_explored, 1)} z ${this.count}</dd>
        <dt>Śr. ocen funkcji</dt><dd>${num(b.mean_evaluations, 0)}</dd>
        <dt>Ziarna</dt><dd>${b.seeds[0]}–${b.seeds[1]}</dd></dl>`;
    } catch (e) {
      out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  }
}
