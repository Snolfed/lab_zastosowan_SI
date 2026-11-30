// Wykres zbieżności w doku: najlepsza / średnia / najgorsza długość w pokoleniach + optimum.
// Kolory pochodzą z CSS (klasy c-*), więc wykres sam dopasowuje się do motywu.

import { km } from "./util.js";

export class FitnessChart {
  constructor(svgEl, { onScrub }) {
    this.svg = d3.select(svgEl);
    this.onScrub = onScrub;
    const scrub = (event) => {
      if (!this.x) return;
      const [mx] = d3.pointer(event);
      this.onScrub(Math.max(0, Math.min(this.maxGen, Math.round(this.x.invert(mx)))));
    };
    this.svg.on("click", scrub).on("pointermove", (e) => e.buttons === 1 && scrub(e));
  }

  setRun(run) {
    this.run = run;
    this.maxGen = run.generations.length - 1;
    this.gen = null; // pozycja z poprzedniego przebiegu może wykraczać poza nowy, krótszy
    this.draw(true);
  }

  draw(animate = false) {
    const run = this.run;
    if (!run) return;
    const { width, height } = this.svg.node().getBoundingClientRect();
    if (!width || !height) return;
    const m = { l: 52, r: 8, t: 8, b: 18 };
    const gens = run.generations;
    const optimum = run.exhaustive.optimum.length;
    const lo = Math.min(optimum, d3.min(gens, (g) => g.best));
    const hi = d3.max(gens, (g) => g.worst);
    const pad = (hi - lo) * 0.08 || 10;

    this.x = d3.scaleLinear().domain([0, this.maxGen || 1]).range([m.l, width - m.r]);
    this.y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([height - m.b, m.t]);
    const { x, y } = this;

    this.svg.selectAll("*").remove();
    this.svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(3).tickSize(-(width - m.l - m.r)).tickFormat(""))
      .call((g) => g.select(".domain").remove());
    this.svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.min(10, this.maxGen || 1)).tickSize(0).tickPadding(6).tickFormat(d3.format("d")))
      .call((g) => g.select(".domain").remove());
    this.svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l - 6},0)`)
      .call(d3.axisLeft(y).ticks(3).tickSize(0).tickFormat((v) => km(v, 0)))
      .call((g) => g.select(".domain").remove());

    this.svg.append("path").datum(gens).attr("class", "c-band")
      .attr("d", d3.area().curve(d3.curveMonotoneX).x((g) => x(g.gen)).y0((g) => y(g.worst)).y1((g) => y(g.best)));
    const line = (key) =>
      this.svg.append("path").datum(gens).attr("class", `c-${key}`)
        .attr("d", d3.line().curve(key === "best" ? d3.curveStepAfter : d3.curveMonotoneX).x((g) => x(g.gen)).y((g) => y(g[key])));
    line("worst");
    line("mean");
    const best = line("best");
    if (animate) {
      const len = best.node().getTotalLength();
      best.attr("stroke-dasharray", `${len} ${len}`).attr("stroke-dashoffset", len)
        .transition().duration(1100).ease(d3.easeCubicInOut).attr("stroke-dashoffset", 0)
        .on("end", () => best.attr("stroke-dasharray", null));
    }

    this.svg.append("line").attr("class", "c-opt").attr("x1", m.l).attr("x2", width - m.r).attr("y1", y(optimum)).attr("y2", y(optimum));
    this.svg.append("text").attr("class", "c-opt-label").attr("x", width - m.r).attr("y", y(optimum) - 5).attr("text-anchor", "end")
      .text(`optimum ${km(optimum)}`);

    this.svg.selectAll("circle.c-rec").data(gens.filter((g) => g.improved)).join("circle")
      .attr("class", "c-rec").attr("cx", (g) => x(g.gen)).attr("cy", (g) => y(g.best)).attr("r", 3.5);

    this.cursor = this.svg.append("g").attr("class", "c-cursor-g");
    this.cursor.append("line").attr("class", "c-cursor").attr("y1", m.t).attr("y2", height - m.b);
    this.cursorDot = this.cursor.append("circle").attr("class", "c-cursor-dot").attr("r", 6);
    if (this.gen != null) this.setGen(this.gen);
  }

  setGen(gen) {
    this.gen = gen;
    if (!this.cursor) return;
    const g = this.run.generations[gen];
    this.cursor.style("transform", `translateX(${this.x(gen)}px)`);
    this.cursorDot.attr("cy", this.y(g.best));
  }
}
