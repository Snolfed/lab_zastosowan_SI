// Rodowód: każdy osobnik to rysunek swojej trasy. Duży rysunek pokazuje, które odcinki są
// po rodzicach, a które nowe; miniatury to linia przodków (zawsze przez lepszego z rodziców).

import { abbr, esc, km, num, routeOf, swapHTML } from "./util.js";

// Opis operatorów zwykłymi słowami.
function describeOp(op) {
  if (op === "init") return "wylosowany na starcie";
  const parts = op.split("+");
  const cx = parts.find((p) => p === "OX" || p === "PMX");
  const mut = parts.find((p) => p === "inversion" || p === "swap");
  const mutName = { inversion: "inwersja", swap: "zamiana" }[mut];
  if (cx && mut) return `krzyżowanie ${cx} + ${mutName}`;
  if (cx) return `krzyżowanie ${cx}`;
  return `mutacja: ${mutName}`;
}

// Łańcuch od osobnika rootId do pierwszego przodka: za każdym razem lepszy z rodziców.
export function lineage(individuals, rootId) {
  const chain = [];
  let ind = individuals[String(rootId)];
  while (ind && chain.length < 200) {
    chain.push(ind);
    if (!ind.parents.length) break;
    const parents = ind.parents.map((p) => individuals[String(p)]).filter(Boolean);
    ind = parents.reduce((best, p) => (p.length < best.length ? p : best), parents[0]);
  }
  return chain;
}

const parentsOf = (ind, individuals) => ind.parents.map((p) => individuals[String(p)]).filter(Boolean);

// Przodkowie spoza tego łańcucha, od najstarszych (numery rosną z czasem).
export function otherAncestors(individuals, rootId) {
  const all = new Set([individuals[String(rootId)]]);
  for (const ind of all) parentsOf(ind, individuals).forEach((p) => all.add(p)); // pętla obejmuje też dodanych po drodze
  for (const ind of lineage(individuals, rootId)) all.delete(ind);
  return [...all].sort((a, b) => a.id - b.id);
}

// Odcinki trasy bez kierunku: A–B i B–A to ten sam odcinek na rysunku.
function edges(ind, start) {
  const route = routeOf(start, ind.genes);
  return route.slice(1).map((to, k) => [route[k], to].sort((a, b) => a - b).join("-"));
}

const BOX = 150, SIDE = 78, PAD = 14; // rysunek, miejsce na nazwy miast po bokach, margines

// Położenie miast na rysunku: zwykła mapa w małej skali (długość geograficzna ścieśniona o cos szerokości).
function layout(sites) {
  const squeeze = Math.cos((d3.mean(sites, (s) => s.lat) * Math.PI) / 180);
  const [x0, x1] = d3.extent(sites, (s) => s.lon * squeeze);
  const [y0, y1] = d3.extent(sites, (s) => -s.lat);
  const scale = BOX / Math.max(x1 - x0, y1 - y0);
  return { points: sites.map((s) => [(s.lon * squeeze - x0) * scale, (-s.lat - y0) * scale]), w: (x1 - x0) * scale, h: (y1 - y0) * scale };
}

function shape(ind, individuals, sites, start, big) {
  const { points, w, h } = layout(sites);
  const inherited = new Set(parentsOf(ind, individuals).flatMap((p) => edges(p, start)));
  const lines = edges(ind, start).map((key) => {
    const [a, b] = key.split("-").map((i) => points[i]);
    const isNew = ind.parents.length && !inherited.has(key);
    return `<line class="${isNew ? "new" : ""}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`;
  });
  const side = big ? SIDE : PAD;
  const cities = big
    ? points.map(([x, y], i) => {
        const left = x < w / 2; // nazwy na zewnątrz, żeby nie leżały na trasie
        return `<circle cx="${x}" cy="${y}" r="5.5"/><text x="${x + (left ? -11 : 11)}" y="${y + 4}" text-anchor="${left ? "end" : "start"}">${esc(sites[i].city)}</text>`;
      })
    : [];
  const label = big ? `role="img" aria-label="Trasa: ${esc(routeOf(start, ind.genes).map((i) => sites[i].city).join(", "))}"` : 'aria-hidden="true"';
  return `<svg class="shape" viewBox="${-side} ${-PAD} ${w + 2 * side} ${h + 2 * PAD}" ${label}>${lines.join("")}${cities.join("")}</svg>`;
}

// Pasek miniatur podanych osobników.
export function renderStrip(el, shown, individuals, sites, start, focusId, { onFocus, onHover }) {
  const scroll = el.scrollLeft;
  swapHTML(
    el,
    shown
      .map(
        (ind) => `
      <li><button data-id="${ind.id}" aria-pressed="${String(ind.id) === String(focusId)}">
        ${shape(ind, individuals, sites, start, false)}<b>#${ind.id}</b><span>${km(ind.length)}</span>
      </button></li>`,
      )
      .join(""),
  );
  el.querySelectorAll("button").forEach((b) => {
    b.onclick = () => onFocus(b.dataset.id);
    b.onmouseenter = b.onfocus = () => onHover(b.dataset.id);
    b.onmouseleave = () => onHover(null);
  });
  const on = el.querySelector("[aria-pressed=true]")?.parentElement;
  el.scrollLeft = on ? on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 : scroll;
}

// Karta osobnika: długość, rysunek trasy i rodzice.
export function renderIndividualCard(el, ind, individuals, sites, start) {
  const parents = parentsOf(ind, individuals);
  const inherited = new Set(parents.flatMap((p) => edges(p, start)));
  const fresh = edges(ind, start).filter((key) => !inherited.has(key)).length;
  const delta = parents.length ? ind.length - Math.min(...parents.map((p) => p.length)) : null;
  const change =
    delta == null ? "" : delta < -1e-6 ? `<span class="delta good">−${num(-delta, 1)} km od rodzica</span>` : delta > 1e-6 ? `<span class="delta">+${num(delta, 1)} km od rodzica</span>` : `<span class="delta">długość jak u rodzica</span>`;
  swapHTML(el, `
    <div class="ind-head"><b>${km(ind.length)}</b>${change}</div>
    <div class="hint">#${ind.id}, pokolenie ${ind.born}, ${describeOp(ind.op)}</div>
    ${shape(ind, individuals, sites, start, true)}
    ${
      parents.length
        ? `<div class="edge-key"><span><i></i>po rodzicach: ${sites.length - fresh}</span><span><i class="new"></i>nowe odcinki: ${fresh}</span></div>
    <div class="parents"><span>${parents.length > 1 ? "Rodzice" : "Rodzic"}</span>${parents.map((p) => `<button class="btn" data-id="${p.id}">#${p.id}, ${km(p.length)}</button>`).join("")}</div>`
        : `<div class="parents"><span>Początek linii, nie ma rodziców.</span></div>`
    }`);
}

// Chromosomy rodziców i dziecka z zaznaczonym odcinkiem krzyżowania i mutacji.
export function renderGenes(el, ind, individuals, sites, start) {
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
  rows.push(["wynik", ind, chips(ind.genes, childMarks)]);

  const legend = d.crossover || d.mutation
    ? `<div class="gene-legend">${d.crossover ? '<span><i class="gene seg">ABC</i>odcinek od rodzica A</span>' : ""}${d.mutation ? '<span><i class="gene mut">ABC</i>zmienione mutacją</span>' : ""}</div>`
    : "";

  // tylko to, czego nie widać na genach
  const rivals = [...new Set(d.tournament_a)].filter((id) => id !== ind.parents[0]).map((id) => `#${id}`);
  const notes = [];
  if (rivals.length) notes.push(`Turniej: #${ind.parents[0]} wygrał z ${new Intl.ListFormat("pl").format(rivals)}`);
  if (d.mutation?.forced) notes.push("Mutacja wymuszona: wynik był kopią");

  el.innerHTML = `
    <div class="chromo">
      ${rows
        .map(
          ([label, who, html]) =>
            `<span class="who">${label}${who && who !== ind ? ` #${who.id}` : ""}</span><span class="genes">${html}</span>`,
        )
        .join("")}
    </div>
    ${legend}
    ${notes.map((note) => `<p class="note">${note}</p>`).join("")}`;
}
