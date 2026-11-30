// Stan aplikacji, odtwarzanie przebiegu ewolucji pokolenie po pokoleniu i sterowanie interfejsem.

import { AIPanel, sourceChip } from "./ai-panel.js";
import { FitnessChart } from "./chart.js";
import { hydrateIcons, icon } from "./icons.js";
import { RouteMap } from "./map.js";
import { cycleTheme, onThemeChange, themeMode } from "./theme.js";
import { renderIndividualCard, renderLineage } from "./tree.js";
import { $, api, esc, hhmm, km, num, toast } from "./util.js";
import { VerifyPanel } from "./verify-panel.js";

const BASE_DELAY_MS = 380;
const TABS = ["route", "tree", "ai", "verify"];
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const app = {
  state: null,
  metric: "road",
  start: 0,
  run: null,
  gen: 0,
  timer: null,
  selectedId: null, // początek osi przodków; null = najlepszy dotąd osobnik
  focusId: null, // osobnik pokazany w karcie szczegółów; null = początek osi
  treeKey: null,
  shownThoughts: 0,
  lastBest: null,
  introDone: false,
};

hydrateIcons();

// Parametry w adresie, np. ?seed=7&population=6&generations=20&gen=last&tab=tree —
// każdy przebieg i widok da się odtworzyć (z tego powstają zrzuty w dokumentacji).
const URL_PARAMS = new URLSearchParams(location.search);
const FORM_KEYS = ["population", "generations", "crossover_rate", "mutation_rate", "tournament", "elite", "crossover", "mutation", "seed"];
for (const k of FORM_KEYS) if (URL_PARAMS.has(k)) $(`#params-form [name=${k}]`).value = URL_PARAMS.get(k);
if (URL_PARAMS.has("unique")) $("#params-form [name=unique]").checked = URL_PARAMS.get("unique") !== "0";
if (URL_PARAMS.get("metric") === "haversine") app.metric = "haversine";
let urlGen = URL_PARAMS.get("gen"); // numer pokolenia albo „last”; tylko dla pierwszego przebiegu

// ---------- segmented control z przesuwanym wskaźnikiem ----------

const segments = [];

function segmented(el, onPick) {
  const thumb = el.querySelector(".seg-thumb");
  const place = () => {
    const on = el.querySelector("button.on");
    if (!on || !on.offsetWidth) return;
    thumb.style.left = `${on.offsetLeft}px`;
    thumb.style.width = `${on.offsetWidth}px`;
  };
  el.querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.disabled || b.classList.contains("on")) return;
      pick(el, b);
      onPick?.(b);
    }),
  );
  el.place = place;
  segments.push(el);
  requestAnimationFrame(place);
  return el;
}

function pick(el, button) {
  el.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === button));
  el.place?.();
}

const placeSegments = () => segments.forEach((s) => s.place());

// ---------- moduły ----------

function uiPadding() {
  const g = 16;
  const W = window.innerWidth, H = window.innerHeight;
  const dockTop = $("#dock").getBoundingClientRect().top;
  if (W < 760) {
    const sheetTop = document.body.classList.contains("sheet-hidden") ? dockTop : $("#sheet").getBoundingClientRect().top;
    return { left: g, top: g + 60, right: g + 56, bottom: H - Math.min(sheetTop, dockTop) + g };
  }
  const left = document.body.classList.contains("sheet-hidden") ? 76 : $("#sheet").getBoundingClientRect().right + g;
  const thoughts = $("#thoughts-card");
  const thoughtsVisible = getComputedStyle(thoughts).display !== "none" && !thoughts.classList.contains("collapsed");
  const rightEdge = thoughtsVisible ? thoughts.getBoundingClientRect().left : $(".map-controls").getBoundingClientRect().left;
  // + miejsce na podpisy obiektów, które wystają w prawo od pinezek
  return { left, top: g + 8, right: W - rightEdge + g + 84, bottom: H - dockTop + g };
}

const map = new RouteMap($("#map"), { getPadding: uiPadding });
const chart = new FitnessChart($("#chart"), { onScrub: (g) => (pause(), showGen(g)) });
const aiPanel = new AIPanel($("#tab-ai"), { onDataChanged: () => loadState(true) });
const verifyPanel = new VerifyPanel($("#tab-verify"), { onPreview: (genes) => preview(genes), getRequest: request });

const tabs = segmented($("#tabs"), (b) => switchTab(b.dataset.tab));
const metricSeg = segmented($("#metric"), (b) => {
  app.metric = b.dataset.metric;
  runGA();
});
const speedSeg = segmented($("#speed"), () => app.timer && play());

// ---------- animowane liczby ----------

function countTo(el, value, fmt, ms = 650) {
  const from = el._v ?? value;
  el._v = value;
  cancelAnimationFrame(el._raf);
  if (from === value || REDUCED_MOTION || ms === 0) {
    el.textContent = fmt(value);
    return;
  }
  const t0 = performance.now();
  const frame = (t) => {
    const p = Math.min(1, (t - t0) / ms);
    const e = 1 - (1 - p) ** 3;
    el.textContent = fmt(from + (value - from) * e);
    if (p < 1) el._raf = requestAnimationFrame(frame);
  };
  el._raf = requestAnimationFrame(frame);
}

function bump(el) {
  el.classList.remove("bump");
  void el.offsetWidth; // restart animacji
  el.classList.add("bump");
}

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
  const roadBtn = $('#metric [data-metric="road"]');
  roadBtn.disabled = !state.matrices.road;
  pick(metricSeg, $(`#metric [data-metric="${app.metric}"]`));

  const startSel = $("#start-select");
  const previous = startSel.value || URL_PARAMS.get("start") || "krakow";
  startSel.innerHTML = state.sites.map((s) => `<option value="${s.id}">${esc(s.city)}</option>`).join("");
  startSel.value = state.sites.some((s) => s.id === previous) ? previous : state.sites[0].id;
  app.start = state.sites.findIndex((s) => s.id === startSel.value);

  $("#source-chip").innerHTML = sourceChip(state);
  map.setData(state, app.metric);
  aiPanel.render(state);
  if (!app.introDone) {
    app.introDone = true;
    setTimeout(() => map.fitRoute(2.4), 350); // wejście kamery jak w Apple Maps: z Europy na Polskę
  }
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

let lastRunId = 0;

async function runGA() {
  const runId = ++lastRunId; // starsze uruchomienie może skończyć się później, wtedy jego wynik pomijamy
  pause();
  const btn = $("#run-btn");
  btn.disabled = true;
  btn.querySelector("span").textContent = "Liczę…";
  let run;
  try {
    run = await api("/api/run", { method: "POST", body: request() });
  } catch (e) {
    if (runId === lastRunId) toast(e.message);
    return;
  } finally {
    if (runId === lastRunId) {
      btn.disabled = false;
      btn.querySelector("span").textContent = "Uruchom ewolucję";
    }
  }
  if (runId !== lastRunId) return;
  app.run = run;
  app.selectedId = null;
  app.focusId = null;
  app.treeKey = null;
  app.shownThoughts = 0;
  app.lastBest = null;
  $("#thoughts").innerHTML = "";
  $("#gen-max").textContent = app.run.generations.length - 1;
  if (map.metric !== app.metric) map.setData(app.state, app.metric);
  map.drawPreview(null, null);
  chart.setRun(app.run);
  if (!$("#tab-verify").hidden) verifyPanel.render(app.run, app.state);
  if (urlGen != null) {
    const last = app.run.generations.length - 1;
    showGen(urlGen === "last" ? last : Math.max(0, Math.min(last, Number(urlGen) || 0)));
    urlGen = null;
  } else {
    showGen(0);
    play();
  }
}

// ---------- jedno pokolenie ----------

function showGen(g) {
  const { run } = app;
  if (!run) return;
  app.gen = g;
  const gen = run.generations[g];
  const ind = run.individuals;
  const best = ind[gen.best_so_far_id];
  const ex = run.exhaustive;
  const fast = app.timer && Number(speedSeg.querySelector(".on").dataset.speed) >= 2;

  $("#gen-now").textContent = g;
  map.drawGhosts(run.start, gen.population.filter((id) => id !== best.id).map((id) => ind[id].genes));
  const changed = map.drawBest(run.start, best.genes, { animate: !REDUCED_MOTION });
  chart.setGen(g);

  // KPI
  const rank = 1 + ex.lengths.filter((x) => x < best.length - 1e-6).length;
  const isOpt = rank === 1;
  countTo($('[data-kpi="gen"]'), g, (v) => Math.round(v), 0);
  countTo($('[data-kpi="best"]'), best.length, (v) => km(v), fast ? 250 : 650);
  countTo($('[data-kpi="rank"]'), rank, (v) => Math.round(v), fast ? 250 : 500);
  countTo($('[data-kpi="explored"]'), gen.explored, (v) => Math.round(v), fast ? 150 : 400);
  $("#kpi-best").classList.toggle("optimal", isOpt);
  if (app.lastBest != null && best.length < app.lastBest - 1e-9) bump($("#kpi-best"));
  app.lastBest = best.length;

  if (changed) renderRoutePanel(best);
  renderThoughts(g);
  renderTree();
}

function routeMinutes(route) {
  const road = app.state.matrices.road;
  return road ? route.slice(1).reduce((t, to, k) => t + road.duration_min[route[k]][to], 0) : null;
}

function renderRoutePanel(best) {
  const { run, state } = app;
  const sites = state.sites;
  const route = [run.start, ...best.genes, run.start];
  const dist = state.matrices[run.metric].distance_km;
  const road = state.matrices.road;
  const gap = best.length - run.exhaustive.optimum.length;
  const minutes = routeMinutes(route);

  $("#summary").innerHTML = `
    <div class="big"><b>${km(best.length)}</b>
      ${gap <= 1e-6 ? `<span class="badge good">${icon("check", 12)}optimum globalne</span>` : `<span class="badge warn">+${km(gap)} do optimum</span>`}
    </div>
    <div class="meta">
      ${minutes != null ? `<span>${icon("clock", 14)}${hhmm(minutes)} jazdy</span>` : ""}
      <span>${icon("tree", 14)}osobnik #${best.id} · pokolenie ${best.born}</span>
      <button class="btn small ghost" id="fit-route">${icon("fit", 14)}Cała trasa</button>
    </div>`;
  $("#fit-route").onclick = () => map.fitRoute(1.2);

  const items = [];
  route.forEach((siteIdx, k) => {
    const s = sites[siteIdx];
    const isStart = k === 0 || k === route.length - 1;
    const label = k === 0 ? "S" : k === route.length - 1 ? icon("flag", 14) : k;
    items.push(`
      <li class="stop${isStart ? " start" : ""}" data-site="${siteIdx}" style="--i:${items.length}">
        <span class="dot">${label}</span>
        <div><div class="name">${k === route.length - 1 ? "Powrót: " : ""}${esc(s.city)}</div><div class="sub">${esc(s.name)}</div></div>
        <span class="year">${s.year}</span>
      </li>`);
    if (k < route.length - 1) {
      const to = route[k + 1];
      const t = road && run.metric === "road" ? ` · ${hhmm(road.duration_min[siteIdx][to])}` : "";
      items.push(`
        <li class="leg" data-from="${siteIdx}" data-to="${to}" style="--i:${items.length}" title="Pokaż odcinek na mapie">
          <span class="rail"></span><span><b>${num(dist[siteIdx][to], 1)} km</b>${t}</span>
        </li>`);
    }
  });
  const list = $("#itinerary");
  list.innerHTML = items.join("");
  list.querySelectorAll(".stop").forEach((li) => (li.onclick = () => map.flyToSite(Number(li.dataset.site))));
  list.querySelectorAll(".leg").forEach((li) => (li.onclick = () => map.flyToLeg(Number(li.dataset.from), Number(li.dataset.to))));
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
    li.innerHTML = `<span class="g">${m.gen}</span>${esc(m.text)}`;
    if (m.id) {
      li.title = "Pokaż ten osobnik w rodowodzie";
      li.onclick = () => (pause(), selectIndividual(String(m.id)));
    }
    frag.append(li);
  }
  list.append(frag);
  app.shownThoughts = visible;
  list.scrollTo({ top: list.scrollHeight, behavior: REDUCED_MOTION ? "auto" : "smooth" });
}

function renderTree() {
  const { run } = app;
  if (!run) return;
  const rootId = app.selectedId ?? String(run.generations[app.gen].best_so_far_id);
  const focusId = app.focusId ?? rootId;
  $("#tree-root-label").textContent = `#${rootId}` + (app.selectedId ? " · wybrany" : " · najlepszy");
  const key = `${rootId}|${focusId}`;
  if (key === app.treeKey) return;
  const list = $("#lineage");
  if (!app.treeKey?.startsWith(`${rootId}|`)) list._expanded = false;
  app.treeKey = key;
  renderLineage(list, run.individuals, rootId, focusId, {
    onFocus: focusIndividual,
    onHover: (id) => preview(id ? run.individuals[id].genes : null),
  });
  renderIndividualCard($("#ind-card"), run.individuals[focusId], run.individuals, app.state.sites, run.start);
  $("#ind-card").querySelectorAll(".who[data-id]").forEach((el) => (el.onclick = () => focusIndividual(el.dataset.id)));
}

// początek osi przodków (np. po kliknięciu rekordu w toku myśli)
function selectIndividual(id) {
  app.selectedId = id;
  app.focusId = null;
  switchTab("tree");
  preview(app.run.individuals[id].genes);
}

// szczegóły jednego osobnika z osi
function focusIndividual(id) {
  app.focusId = id;
  renderTree();
  preview(app.run.individuals[id].genes);
}

function preview(genes) {
  const pinned = app.focusId ?? app.selectedId;
  if (!genes && pinned) genes = app.run.individuals[pinned].genes;
  map.drawPreview(app.run?.start, genes);
}

// ---------- odtwarzanie ----------

function setPlayIcon(playing) {
  $("#tp-play").innerHTML = icon(playing ? "pause" : "play", 22);
}

function play() {
  if (!app.run) return;
  if (app.gen >= app.run.generations.length - 1) showGen(0);
  clearInterval(app.timer);
  const speed = Number(speedSeg.querySelector(".on").dataset.speed);
  app.timer = setInterval(() => {
    if (app.gen >= app.run.generations.length - 1) return pause();
    showGen(app.gen + 1);
  }, BASE_DELAY_MS / speed);
  setPlayIcon(true);
}

function pause() {
  clearInterval(app.timer);
  app.timer = null;
  setPlayIcon(false);
}

const step = (g) => app.run && (pause(), showGen(Math.max(0, Math.min(app.run.generations.length - 1, g))));

// ---------- UI ----------

function switchTab(name) {
  pick(tabs, $(`#tabs [data-tab="${name}"]`));
  for (const t of TABS) $(`#tab-${t}`).hidden = t !== name;
  requestAnimationFrame(placeSegments);
  if (name === "verify" && app.run) verifyPanel.render(app.run, app.state);
  if (name === "tree" && app.run) {
    app.treeKey = null;
    renderTree();
  }
}

function updateThemeButton() {
  const mode = themeMode();
  const labels = { auto: "automatyczny (jak w systemie)", light: "jasny", dark: "ciemny" };
  const btn = $("#theme-btn");
  btn.innerHTML = icon({ auto: "auto", light: "sun", dark: "moon" }[mode]);
  btn.title = `Motyw: ${labels[mode]} — kliknij, aby zmienić`;
}

$("#theme-btn").onclick = () => {
  const mode = cycleTheme();
  updateThemeButton();
  toast(`Motyw: ${{ auto: "automatyczny", light: "jasny", dark: "ciemny" }[mode]}`, "info", 1600);
};
onThemeChange(() => map.refreshTheme());
updateThemeButton();

$("#layer-btn").onclick = () => {
  const layer = map.toggleLayer();
  $("#layer-btn").classList.toggle("on", layer === "sat");
  $("#layer-btn").innerHTML = icon(layer === "sat" ? "map" : "satellite");
  $("#layer-btn").title = layer === "sat" ? "Wróć do mapy" : "Zdjęcia satelitarne";
};
$("#zoom-in").onclick = () => map.zoomIn();
$("#zoom-out").onclick = () => map.zoomOut();
$("#fit-btn").onclick = () => map.fitRoute(1.2);

$("#sheet-hide").onclick = () => {
  document.body.classList.add("sheet-hidden");
  setTimeout(() => map.fitRoute(1.1), 250);
};
$("#sheet-show").onclick = () => {
  document.body.classList.remove("sheet-hidden");
  setTimeout(() => map.fitRoute(1.1), 250);
};
$("#thoughts-hide").onclick = () => $("#thoughts-card").classList.toggle("collapsed");
$("#show-gen-lines").onchange = (e) => $("#thoughts").classList.toggle("hide-gen", !e.target.checked);

$("#params-toggle").onclick = () => {
  const open = $("#params-acc").classList.toggle("open");
  $("#params-toggle").setAttribute("aria-expanded", open);
};
$("#params-form").onsubmit = (e) => {
  e.preventDefault();
  runGA();
};
$("#start-select").onchange = (e) => {
  app.start = app.state.sites.findIndex((s) => s.id === e.target.value);
  runGA();
};
$("#run-btn").onclick = () => runGA();

$("#tp-play").onclick = () => (app.timer ? pause() : play());
$("#tp-first").onclick = () => step(0);
$("#tp-last").onclick = () => step(Infinity);
$("#tp-prev").onclick = () => step(app.gen - 1);
$("#tp-next").onclick = () => step(app.gen + 1);
$("#tree-follow").onclick = () => {
  app.selectedId = null;
  app.focusId = null;
  map.drawPreview(null, null);
  renderTree();
};
$("#source-chip").onclick = () => switchTab("ai");
$("#modal-close").onclick = () => ($("#modal").hidden = true);
$("#modal").onclick = (e) => e.target.id === "modal" && ($("#modal").hidden = true);

document.addEventListener("keydown", (e) => {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (e.key === "Escape") return ($("#modal").hidden = true);
  if (!app.run) return;
  if (e.key === " ") (e.preventDefault(), app.timer ? pause() : play());
  else if (e.key === "ArrowRight") step(app.gen + 1);
  else if (e.key === "ArrowLeft") step(app.gen - 1);
  else if (e.key === "Home") step(0);
  else if (e.key === "End") step(Infinity);
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    placeSegments();
    map.invalidate();
    chart.draw();
  }, 150);
});
document.fonts?.ready.then(placeSegments);

loadState().then(() => TABS.includes(URL_PARAMS.get("tab")) && switchTab(URL_PARAMS.get("tab")));
