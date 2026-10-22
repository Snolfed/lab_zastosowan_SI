// Rodowód osobnika jako pionowa oś przodków: od wybranego osobnika w dół, zawsze przez
// lepszego (krótszą trasę) z rodziców — aż do osobnika wylosowanego na starcie.

import { abbr, esc, km, num } from "./util.js";

const MAX_ROWS = 14;

// Opis operatorów zwykłymi słowami.
export function describeOp(op) {
  if (op === "init") return "wylosowany na starcie";
  const parts = op.split("+");
  const cx = parts.find((p) => p === "OX" || p === "PMX");
  const mut = parts.find((p) => p === "inversion" || p === "swap");
  const mutName = { inversion: "inwersja", swap: "zamiana" }[mut];
  if (cx && mut) return `krzyżowanie ${cx} + ${mutName}`;
  if (cx) return `krzyżowanie ${cx}`;
  return `mutacja: ${mutName}`;
}

// Łańcuch przodków: za każdym razem lepszy z rodziców.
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

export function renderLineage(el, individuals, rootId, focusId, { onFocus, onHover }) {
  const chain = lineage(individuals, rootId);
  const shown = el._expanded ? chain : chain.slice(0, MAX_ROWS);

  const rows = shown.map((ind, k) => {
    const next = chain[k + 1]; // rodzic, przez którego idzie oś
    const delta = next ? ind.length - next.length : null;
    const deltaHtml =
      delta == null ? "" : delta < -1e-6 ? `<span class="delta good">−${num(-delta, 1)} km</span>` : delta > 1e-6 ? `<span class="delta">+${num(delta, 1)} km</span>` : `<span class="delta">bez zmian</span>`;
    const parents = ind.parents.length
      ? `<div class="lin-parents">z ${ind.parents.map((p) => `<button class="id-chip${String(p) === String(next?.id) ? " on-path" : ""}" data-id="${p}">#${p}</button>`).join(" i ")}</div>`
      : "";
    const cls = ["lin-row", k === 0 && "root", String(ind.id) === String(focusId) && "focus", ind.op === "init" && "init"].filter(Boolean).join(" ");
    return `
      <li class="${cls}" data-id="${ind.id}" style="--i:${k}">
        <span class="lin-dot"></span>
        <div class="lin-main">
          <div class="lin-top"><b>#${ind.id}</b><span class="lin-km">${km(ind.length)}</span>${deltaHtml}<span class="lin-gen">pokolenie ${ind.born}</span></div>
          <div class="lin-how">${describeOp(ind.op)}</div>
          ${parents}
        </div>
      </li>`;
  });
  const more = chain.length > shown.length ? `<li class="lin-more"><button class="btn small ghost">Pokaż ${chain.length - shown.length} starszych przodków</button></li>` : "";
  el.innerHTML = rows.join("") + more;

  el.querySelectorAll(".lin-row").forEach((li) => {
    li.onclick = () => onFocus(li.dataset.id);
    li.onmouseenter = () => onHover(li.dataset.id);
    li.onmouseleave = () => onHover(null);
  });
  el.querySelectorAll(".id-chip").forEach((b) => {
    b.onclick = (e) => (e.stopPropagation(), onFocus(b.dataset.id));
    b.onmouseenter = (e) => (e.stopPropagation(), onHover(b.dataset.id));
  });
  el.querySelector(".lin-more button")?.addEventListener("click", () => {
    el._expanded = true;
    renderLineage(el, individuals, rootId, focusId, { onFocus, onHover });
  });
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
  rows.push(["wynik", ind, chips(ind.genes, childMarks)]);

  const legend = d.crossover || d.mutation
    ? `<div class="gene-legend">${d.crossover ? '<span><i class="gene seg">ABC</i>odcinek od rodzica A</span>' : ""}${d.mutation ? '<span><i class="gene mut">ABC</i>zmienione mutacją</span>' : ""}</div>`
    : "";

  el.innerHTML = `
    <div class="ind-head"><b>#${ind.id} · ${km(ind.length)}</b><span class="op">pokolenie ${ind.born} · ${describeOp(ind.op)}</span></div>
    <div class="chromo">
      ${rows
        .map(
          ([label, who, html]) =>
            `<span class="who" ${who && who !== ind ? `data-id="${who.id}"` : ""}>${label}${who && who !== ind ? ` #${who.id}` : ""}</span><span class="genes">${html}</span>`,
        )
        .join("")}
    </div>
    ${legend}
    <p class="story">${esc(ind.story ?? "")}</p>`;
}
