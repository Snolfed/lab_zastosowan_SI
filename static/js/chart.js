// Wykres zbieżności: najlepsza / średnia / najgorsza długość w pokoleniach + optimum.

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
    this.svg.on("click", scrub).on("mousemove", (e) => e.buttons === 1 && scrub(e));
  }

  setRun(run) {
    this.run = run;
    this.maxGen = run.generations.length - 1;
    this.draw();
  }

  draw() {
    const run = this.run;
    if (!run) return;
    const { width, height } = this.svg.node().getBoundingClientRect();
    const m = { l: 58, r: 14, t: 8, b: 20 };
    const gens = run.generations;
    const optimum = run.exhaustive.optimum.length;
    const lo = Math.min(optimum, d3.min(gens, (g) => g.best));
    const hi = d3.max(gens, (g) => g.worst);
    const pad = (hi - lo) * 0.06 || 10;

    this.x = d3.scaleLinear().domain([0, this.maxGen || 1]).range([m.l, width - m.r]);
    this.y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([height - m.b, m.t]);
    const { x, y } = this;

    this.svg.selectAll("*").remove();
    this.svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(4).tickSize(-(width - m.l - m.r)).tickFormat(""))
      .call((g) => g.select(".domain").remove());
    this.svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.min(10, this.maxGen || 1)).tickFormat(d3.format("d")));
    this.svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(4).tickFormat((v) => km(v, 0)));

    this.svg.append("path").datum(gens)
      .attr("fill", "#8aa4c80f")
      .attr("d", d3.area().x((g) => x(g.gen)).y0((g) => y(g.worst)).y1((g) => y(g.best)));
    const line = (key, color, w, dash) =>
      this.svg.append("path").datum(gens).attr("fill", "none").attr("stroke", color).attr("stroke-width", w)
        .attr("stroke-dasharray", dash).attr("d", d3.line().x((g) => x(g.gen)).y((g) => y(g[key])));
    line("worst", "#8aa4c866", 1);
    line("mean", "#ffb547", 1.5);
    line("best", "#3ee6ff", 2.4).style("filter", "drop-shadow(0 0 4px #3ee6ff88)");

    this.svg.append("line").attr("x1", m.l).attr("x2", width - m.r).attr("y1", y(optimum)).attr("y2", y(optimum))
      .attr("stroke", "#4dff9a").attr("stroke-dasharray", "5 4").attr("stroke-width", 1.2);
    this.svg.append("text").attr("x", width - m.r - 4).attr("y", y(optimum) + 13).attr("text-anchor", "end")
      .attr("fill", "#4dff9a").style("font", "10px JetBrains Mono").text(`optimum ${km(optimum)}`);

    this.svg.selectAll("circle.rec").data(gens.filter((g) => g.improved)).join("circle")
      .attr("cx", (g) => x(g.gen)).attr("cy", (g) => y(g.best)).attr("r", 3.5)
      .attr("fill", "#060a11").attr("stroke", "#3ee6ff").attr("stroke-width", 1.6);

    this.cursor = this.svg.append("g");
    this.cursor.append("line").attr("y1", m.t).attr("y2", height - m.b).attr("stroke", "#e9fcff").attr("stroke-opacity", 0.5);
    this.cursorDot = this.cursor.append("circle").attr("r", 5).attr("fill", "#3ee6ff").style("filter", "drop-shadow(0 0 6px #3ee6ff)");
    if (this.gen != null) this.setGen(this.gen);
  }

  setGen(gen) {
    this.gen = gen;
    if (!this.cursor) return;
    const g = this.run.generations[gen];
    this.cursor.attr("transform", `translate(${this.x(gen)},0)`);
    this.cursorDot.attr("cy", this.y(g.best));
  }
}
