// Drzewo genealogiczne osobnika (D3): korzeń po lewej, przodkowie po prawej.

import { abbr, esc, km } from "./util.js";

const COLORS = { init: "#8796ad", cx: "#3ee6ff", mut: "#ff4fd8" };

function kind(op) {
  if (op === "init") return "init";
  const cx = op.includes("OX") || op.includes("PMX");
  const mut = op.includes("inversion") || op.includes("swap");
  return cx && mut ? "both" : cx ? "cx" : "mut";
}

function ancestry(individuals, id, depth, role = null) {
  const ind = individuals[id];
  const node = { id, ind, role };
  if (depth > 0 && ind.parents.length) {
    node.children = ind.parents.map((p, k) => ancestry(individuals, String(p), depth - 1, ind.parents.length > 1 ? "AB"[k] : "↑"));
  }
  return node;
}

export class GenealogyTree {
  constructor(svgEl, { onHover, onSelect }) {
    this.svg = d3.select(svgEl);
    this.root = this.svg.append("g");
    this.onHover = onHover;
    this.onSelect = onSelect;
    this.zoom = d3.zoom().scaleExtent([0.3, 3]).on("zoom", (e) => this.root.attr("transform", e.transform));
    this.svg.call(this.zoom).on("dblclick.zoom", null);
    this.selected = null;
  }

  render(individuals, rootId, depth) {
    const hierarchy = d3.hierarchy(ancestry(individuals, String(rootId), depth));
    const layout = d3.tree().nodeSize([44, 136]).separation((a, b) => (a.parent === b.parent ? 1 : 1.25));
    layout(hierarchy);

    this.root.selectAll("*").remove();
    this.root
      .selectAll("path.link")
      .data(hierarchy.links())
      .join("path")
      .attr("class", (d) => "link" + (d.source.depth === 0 ? " hot" : ""))
      .attr("d", d3.linkHorizontal().x((d) => d.y).y((d) => d.x));

    this.root
      .selectAll("text.edge-label")
      .data(hierarchy.links().filter((d) => d.target.data.role))
      .join("text")
      .attr("class", "edge-label")
      .attr("x", (d) => (d.source.y + d.target.y) / 2)
      .attr("y", (d) => (d.source.x + d.target.x) / 2 - 4)
      .attr("text-anchor", "middle")
      .text((d) => d.target.data.role);

    const nodes = this.root
      .selectAll("g.node")
      .data(hierarchy.descendants())
      .join("g")
      .attr("class", (d) => "node" + (d.data.id === this.selected ? " selected" : ""))
      .attr("transform", (d) => `translate(${d.y},${d.x})`)
      .on("mouseenter", (_, d) => this.onHover(d.data.id))
      .on("mouseleave", () => this.onHover(null))
      .on("click", (_, d) => this.onSelect(d.data.id));

    nodes
      .append("circle")
      .attr("r", (d) => (d.depth === 0 ? 9 : 7))
      .attr("fill", (d) => {
        const k = kind(d.data.ind.op);
        return k === "both" ? COLORS.cx : "#0b111b";
      })
      .attr("stroke", (d) => {
        const k = kind(d.data.ind.op);
        return k === "both" ? COLORS.mut : COLORS[k];
      })
      .style("filter", (d) => (d.depth === 0 ? "drop-shadow(0 0 6px #3ee6ff)" : null));

    nodes.append("text").attr("y", -12).attr("text-anchor", "middle").text((d) => `#${d.data.id}`);
    nodes
      .append("text")
      .attr("class", "sub")
      .attr("y", 21)
      .attr("text-anchor", "middle")
      .text((d) => `${km(d.data.ind.length, 0)} · g${d.data.ind.born}`);

    // dopasuj widok do drzewa
    const box = this.root.node().getBBox();
    const { width, height } = this.svg.node().getBoundingClientRect();
    // dopasuj, ale nie zmniejszaj poniżej czytelności — resztę można przesunąć myszą
    const scale = Math.max(0.6, Math.min(1.2, 0.92 * Math.min(width / (box.width || 1), height / (box.height || 1))));
    const tx = scale * box.width < width ? width / 2 - scale * (box.x + box.width / 2) : 44 - scale * box.x;
    const ty = height / 2 - scale * (box.y + box.height / 2);
    this.svg.call(this.zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  }

  select(id) {
    this.selected = id;
    this.root.selectAll("g.node").classed("selected", (d) => d.data.id === id);
  }
}

// Karta osobnika: chromosomy rodziców i dziecka z zaznaczonym odcinkiem krzyżowania i mutacji.
export function renderIndividualCard(el, ind, individuals, sites, start) {
  if (!ind) {
    el.innerHTML = "";
    return;
  }
  const name = (g) => abbr(sites[g].city);
  const chips = (genes, marks = {}) =>
    `<span class="gene fixed">${name(start)}</span>` +
    genes.map((g, k) => `<span class="gene ${marks[k] ?? ""}" title="${esc(sites[g].city)}">${name(g)}</span>`).join("") +
    `<span class="gene fixed">${name(start)}</span>`;
  const range = (i, j, cls, marks = {}) => {
    for (let k = i; k <= j; k++) marks[k] = cls;
    return marks;
  };

  const d = ind.detail ?? {};
  const rows = [];
  const parent = (pid) => individuals[String(pid)];
  if (d.crossover) {
    const [i, j] = d.crossover.cut;
    const a = parent(ind.parents[0]), b = parent(ind.parents[1]);
    rows.push(["rodzic A", a, chips(a.genes, range(i, j, "seg"))]);
    rows.push(["rodzic B", b, chips(b.genes)]);
  } else if (ind.parents.length) {
    const a = parent(ind.parents[0]);
    rows.push(["rodzic", a, chips(a.genes)]);
  }
  const childMarks = d.crossover ? range(...d.crossover.cut, "seg") : {};
  if (d.mutation) {
    const [i, j] = d.mutation.positions;
    if (d.crossover) rows.push(["po krzyż.", null, chips(d.mutation.before, { ...childMarks })]);
    if (d.mutation.reversed) range(i, j, "mut", childMarks);
    else Object.assign(childMarks, { [i]: "mut", [j]: "mut" });
  }
  rows.push(["dziecko", ind, chips(ind.genes, childMarks)]);

  el.innerHTML = `
    <div class="ind-head"><b>#${ind.id} · ${km(ind.length)}</b><span class="op">pokolenie ${ind.born} · ${esc(ind.op)}</span></div>
    <div class="chromo">
      ${rows
        .map(
          ([label, who, html]) =>
            `<span class="who" ${who ? `data-id="${who.id}"` : ""}>${label}${who && who !== ind ? ` #${who.id}` : ""}</span><span class="genes">${html}</span>`,
        )
        .join("")}
    </div>
    <p class="story">${esc(ind.story ?? "")}</p>`;
}
