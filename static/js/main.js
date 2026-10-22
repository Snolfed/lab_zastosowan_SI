// Stan aplikacji, odtwarzanie przebiegu ewolucji pokolenie po pokoleniu i sterowanie.

import { AIPanel, sourceChip } from "./ai-panel.js";
import { FitnessChart } from "./chart.js";
import { RouteMap } from "./map.js";
import { GenealogyTree, renderIndividualCard } from "./tree.js";
import { $, api, esc, hhmm, km, toast } from "./util.js";
import { VerifyPanel } from "./verify-panel.js";

const BASE_DELAY_MS = 380;

const app = {
  state: null,
  metric: "road",
  start: 0,
  run: null,
  gen: 0,
  timer: null,
  selectedId: null, // null = śledź najlepszego osobnika pokolenia
  treeKey: null,
  shownThoughts: 0,
};

const map = new RouteMap($("#map"));
const chart = new FitnessChart($("#chart"), { onScrub: (g) => (pause(), showGen(g)) });
const tree = new GenealogyTree($("#tree"), {
  onHover: (id) => preview(id ? app.run.individuals[id].genes : null),
  onSelect: (id) => selectIndividual(id),
});
const aiPanel = new AIPanel($("#tab-ai"), { onDataChanged: () => loadState(true) });
const verifyPanel = new VerifyPanel($("#tab-verify"), { onPreview: (genes) => preview(genes), getRequest: request });

// ---------- dane ----------

async function loadState(rerun = false) {
  try {
    app.state = await api("/api/state");
  } catch (e) {
    toast(`Nie udało się wczytać danych: ${e.message}`);
    return;
  }
  const { state } = app;
  if (state.road_error) {
    toast(state.road_error);
    app.metric = "haversine";
  }
  document.querySelectorAll("#metric button").forEach((b) => {
    b.classList.toggle("on", b.dataset.metric === app.metric);
    b.disabled = b.dataset.metric === "road" && !state.matrices.road;
  });
  const startSel = $("#start-select");
  const previous = startSel.value || "krakow";
  startSel.innerHTML = state.sites.map((s, i) => `<option value="${s.id}">${esc(s.city)}</option>`).join("");
  startSel.value = state.sites.some((s) => s.id === previous) ? previous : state.sites[0].id;
  app.start = state.sites.findIndex((s) => s.id === startSel.value);

  $("#source-chip").innerHTML = sourceChip(state);
  map.setData(state, app.metric);
  aiPanel.render(state);
  if (rerun || !app.run) await runGA();
}

function request() {
  const form = new FormData($("#params-form"));
  const req = { metric: app.metric, start: app.start, unique: $("#params-form [name=unique]").checked };
  for (const [k, v] of form) {
    if (k === "crossover" || k === "mutation") req[k] = v;
    else if (k !== "unique" && v !== "") req[k] = Number(v);
  }
  return req;
}

async function runGA() {
  pause();
  const btn = $("#run-btn");
  btn.disabled = true;
  btn.textContent = "… LICZĘ";
  try {
    app.run = await api("/api/run", { method: "POST", body: request() });
  } catch (e) {
    toast(e.message);
    return;
  } finally {
    btn.disabled = false;
    btn.textContent = "▶ URUCHOM";
  }
  app.selectedId = null;
  app.treeKey = null;
  app.shownThoughts = 0;
  $("#thoughts").innerHTML = "";
  $("#gen-max").textContent = String(app.run.generations.length - 1).padStart(3, "0");
  if (map.metric !== app.metric) map.setData(app.state, app.metric);
  chart.setRun(app.run);
  if (!$("#tab-verify").hidden) verifyPanel.render(app.run, app.state);
  showGen(0);
  play();
}

// ---------- jedno pokolenie ----------

function showGen(g) {
  const { run, state } = app;
  if (!run) return;
  app.gen = g;
  const gen = run.generations[g];
  const ind = run.individuals;
  const best = ind[gen.best_id];

  $("#gen-now").textContent = String(g).padStart(3, "0");
  map.drawGhosts(run.start, gen.population.filter((id) => id !== gen.best_id).map((id) => ind[id].genes));
  map.drawBest(run.start, best.genes);
  chart.setGen(g);

  // karta trasy
  const route = [run.start, ...best.genes, run.start];
  const minutes = state.matrices.road
    ? route.slice(1).reduce((t, to, k) => t + state.matrices.road.duration_min[route[k]][to], 0)
    : null;
  $("#rc-route").innerHTML = route.map((k) => esc(state.sites[k].city)).join('<span class="arrow">→</span>');
  $("#rc-meta").innerHTML =
    `<b>${km(best.length)}</b>` +
    (minutes != null ? ` · ${hhmm(minutes)} jazdy` : "") +
    ` · osobnik #${best.id} (pokolenie ${best.born})` +
    ` · ${run.metric === "road" ? "drogi OSRM" : "linia prosta"}`;

  renderStats(gen, best, minutes);
  renderThoughts(g);
  renderTree();
}

function renderStats(gen, best, minutes) {
  const ex = app.run.exhaustive;
  const isOpt = best.length <= ex.optimum.length + 1e-6;
  const rank = 1 + ex.lengths.filter((x) => x < best.length - 1e-6).length;
  const pop = app.run.params.population;
  const card = (label, value, cls = "") => `<div class="stat ${cls}"><div class="l">${label}</div><div class="v">${value}</div></div>`;
  $("#stats").innerHTML =
    card("Najlepsza w pokoleniu", km(best.length), "hl") +
    card("Optimum globalne", `${km(ex.optimum.length)} ${isOpt ? "✓" : ""}`, isOpt ? "good" : "") +
    card("Ranga trasy", `${rank}<small> / ${ex.count}</small>`, rank === 1 ? "good" : "") +
    card("Odkryte trasy", `${gen.explored}<small> / ${ex.count}</small>`) +
    card("Różnorodność", `${gen.unique}<small> / ${pop} unikalnych</small>`) +
    card("Czas przejazdu", minutes != null ? hhmm(minutes) : "—");
}

function renderThoughts(g) {
  const list = $("#thoughts");
  const msgs = app.run.narration;
  let visible = msgs.findIndex((m) => m.gen > g);
  if (visible < 0) visible = msgs.length;
  if (visible < app.shownThoughts) {
    list.innerHTML = "";
    app.shownThoughts = 0;
  }
  const frag = document.createDocumentFragment();
  for (const m of msgs.slice(app.shownThoughts, visible)) {
    const li = document.createElement("li");
    li.className = m.kind;
    li.innerHTML = `<span class="g">[${String(m.gen).padStart(3, "0")}]</span>${esc(m.text)}`;
    if (m.id) li.onclick = () => (pause(), selectIndividual(String(m.id)));
    frag.append(li);
  }
  list.append(frag);
  app.shownThoughts = visible;
  list.scrollTop = list.scrollHeight;
}

function renderTree() {
  const { run } = app;
  const rootId = app.selectedId ?? String(run.generations[app.gen].best_id);
  const depth = Number($("#tree-depth").value);
  const key = `${rootId}|${depth}`;
  if (key !== app.treeKey && !$("#tab-tree").hidden) {
    tree.render(run.individuals, rootId, depth);
    tree.select(rootId);
    app.treeKey = key;
  }
  $("#tree-root-label").textContent = `#${rootId}` + (app.selectedId ? " (wybrany)" : " (najlepszy)");
  renderIndividualCard($("#ind-card"), run.individuals[rootId], run.individuals, app.state.sites, run.start);
  $("#ind-card").querySelectorAll(".who[data-id]").forEach((el) => (el.onclick = () => selectIndividual(el.dataset.id)));
}

function selectIndividual(id) {
  app.selectedId = id;
  switchTab("tree");
  renderTree();
  preview(app.run.individuals[id].genes);
}

function preview(genes) {
  if (!genes && app.selectedId) genes = app.run.individuals[app.selectedId].genes;
  map.drawPreview(app.run?.start, genes);
}

// ---------- odtwarzanie ----------

function play() {
  if (!app.run) return;
  if (app.gen >= app.run.generations.length - 1) showGen(0);
  clearInterval(app.timer);
  app.timer = setInterval(() => {
    if (app.gen >= app.run.generations.length - 1) return pause();
    showGen(app.gen + 1);
  }, BASE_DELAY_MS / Number($("#speed").value));
  $("#tp-play").textContent = "❚❚";
}

function pause() {
  clearInterval(app.timer);
  app.timer = null;
  $("#tp-play").textContent = "▶";
}

const step = (g) => (pause(), showGen(Math.max(0, Math.min(app.run.generations.length - 1, g))));

// ---------- UI ----------

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.tab === name));
  for (const t of ["tree", "ai", "verify"]) $(`#tab-${t}`).hidden = t !== name;
  if (name === "verify" && app.run) verifyPanel.render(app.run, app.state);
  if (name === "tree" && app.run) {
    app.treeKey = null;
    renderTree();
  }
}

document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
document.querySelectorAll("#metric button").forEach(
  (b) =>
    (b.onclick = () => {
      if (b.dataset.metric === app.metric || b.disabled) return;
      app.metric = b.dataset.metric;
      document.querySelectorAll("#metric button").forEach((x) => x.classList.toggle("on", x === b));
      runGA();
    }),
);
$("#start-select").onchange = (e) => {
  app.start = app.state.sites.findIndex((s) => s.id === e.target.value);
  runGA();
};
$("#run-btn").onclick = () => runGA();
$("#params-toggle").onclick = () => ($("#params-drawer").hidden = !$("#params-drawer").hidden);
$("#params-form").onsubmit = (e) => {
  e.preventDefault();
  $("#params-drawer").hidden = true;
  runGA();
};
$("#tp-play").onclick = () => (app.timer ? pause() : play());
$("#tp-first").onclick = () => step(0);
$("#tp-last").onclick = () => step(Infinity);
$("#tp-prev").onclick = () => step(app.gen - 1);
$("#tp-next").onclick = () => step(app.gen + 1);
$("#speed").onchange = () => app.timer && play();
$("#tree-depth").onchange = () => renderTree();
$("#tree-follow").onclick = () => {
  app.selectedId = null;
  map.drawPreview(null, null);
  renderTree();
};
$("#show-gen-lines").onchange = (e) => $("#thoughts").classList.toggle("hide-gen", !e.target.checked);
$("#thoughts").classList.add("hide-gen");
$("#source-chip").onclick = () => switchTab("ai");
$("#modal-close").onclick = () => ($("#modal").hidden = true);
$("#modal").onclick = (e) => e.target.id === "modal" && ($("#modal").hidden = true);

document.addEventListener("keydown", (e) => {
  if (!app.run || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (e.key === " ") (e.preventDefault(), app.timer ? pause() : play());
  else if (e.key === "ArrowRight") step(app.gen + 1);
  else if (e.key === "ArrowLeft") step(app.gen - 1);
  else if (e.key === "Escape") $("#modal").hidden = true;
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    map.invalidate();
    chart.draw();
    app.treeKey = null;
    if (app.run) renderTree();
  }, 150);
});

loadState();
