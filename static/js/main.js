// Stan aplikacji, odtwarzanie przebiegu ewolucji pokolenie po pokoleniu i sterowanie interfejsem.

import { AIPanel, sourceChip } from "./ai-panel.js";
import { FitnessChart } from "./chart.js";
import { hydrateIcons, icon } from "./icons.js";
import { RouteMap } from "./map.js";
import { Show } from "./show.js";
import { cycleTheme, onThemeChange, themeMode } from "./theme.js";
import { lineage, otherAncestors, renderGenes, renderIndividualCard, renderStrip } from "./tree.js";
import { $, api, esc, hhmm, km, num, REDUCED_MOTION, swapHTML, toast } from "./util.js";
import { VerifyPanel } from "./verify-panel.js";

const BASE_DELAY_MS = 380;
const VIEWS = { route: "Trasa", thoughts: "Tok myśli", tree: "Rodowód", ai: "Dane AI", verify: "Dowód", settings: "Ustawienia przebiegu" };
const PHONE = window.matchMedia("(max-width: 47.5em)"); // ten sam próg co w style.css

const app = {
  state: null,
  view: null, // otwarty widok; null = panel schowany
  metric: "road",
  start: 0,
  run: null,
  gen: 0,
  timer: null,
  selectedId: null, // koniec linii przodków; null = najlepszy dotąd osobnik
  focusId: null, // osobnik na dużym rysunku; null = koniec linii
  treeKey: null,
  shownThoughts: 0,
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
let nextGen = URL_PARAMS.get("gen"); // numer pokolenia albo „last” dla najbliższego przebiegu; null = odtwarzaj od zera

// ---------- moduły ----------

const pick = (el, button) => el.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === button));

// Ile mapy zasłaniają wyspy: trasa i lot kamery mieszczą się w tym, co zostaje.
// Panel w trakcie animacji jest przesunięty, więc liczymy z jego miejsca w układzie (offset*).
function uiPadding() {
  const g = 16;
  const row = $(".caption-row");
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  // miejsce na podpis zostaje zawsze, bo podpis pojawia się dopiero z przebiegiem; na niskich ekranach go nie ma
  const captionTop = getComputedStyle(row).display === "none" ? $("#dock").offsetTop : row.offsetTop + row.offsetHeight - 3.75 * rem;
  const top = $("#result").getBoundingClientRect().bottom + g;
  const panel = app.view && $("#panel");
  const inShow = document.body.classList.contains("showing"); // karta pokazu jest wyższa niż podpis
  const bottomEdge = inShow ? row.offsetTop : PHONE.matches && panel ? panel.offsetTop : captionTop;
  const rightEdge = panel ? (PHONE.matches ? window.innerWidth : panel.offsetLeft) : PHONE.matches ? $(".map-tools").offsetLeft : $("#tabs").offsetLeft;
  // + miejsce na podpisy obiektów, które wystają w prawo od pinezek; na telefonie mogą wejść pod przyciski mapy
  const labels = PHONE.matches && !panel ? g : 84;
  return { left: g + 13, top: top + 13, right: window.innerWidth - rightEdge + labels, bottom: window.innerHeight - bottomEdge + g };
}

const map = new RouteMap($("#map"), { getPadding: uiPadding });
const chart = new FitnessChart($("#chart"), { onScrub: (g) => (pause(), showGen(g)) });
const aiPanel = new AIPanel($("#tab-ai"), { onDataChanged: () => loadState(true) });
const verifyPanel = new VerifyPanel($("#tab-verify"), { onPreview: (genes) => preview(genes), getRequest: request });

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
  pick($("#metric"), $(`#metric [data-metric="${app.metric}"]`));

  const startSel = $("#start-select");
  const previous = startSel.value || URL_PARAMS.get("start"); // domyślnie pierwszy obiekt, czyli pierwszy wybrany przez AI
  startSel.innerHTML = state.sites.map((s) => `<option value="${s.id}">${esc(s.city)}</option>`).join("");
  startSel.value = state.sites.some((s) => s.id === previous) ? previous : state.sites[0].id;
  app.start = state.sites.findIndex((s) => s.id === startSel.value);

  $("#source-chip").innerHTML = sourceChip(state);
  map.setData(state, app.metric);
  aiPanel.render(state);
  if (!app.introDone) {
    app.introDone = true;
    setTimeout(() => map.fitRoute(2.4), 350); // wejście kamery: z Europy na Polskę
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

function setBusy(busy) {
  $("#run-btn").disabled = busy;
  $("#run-btn span").textContent = busy ? "Liczę…" : "Uruchom";
}

async function runGA() {
  const runId = ++lastRunId; // starsze uruchomienie może skończyć się później, wtedy jego wynik pomijamy
  pause();
  setBusy(true);
  let run;
  try {
    run = await api("/api/run", { method: "POST", body: request() });
  } catch (e) {
    if (runId === lastRunId) toast(e.message);
    return;
  } finally {
    if (runId === lastRunId) setBusy(false);
  }
  if (runId !== lastRunId) return;
  const gen = nextGen;
  nextGen = null;
  setRun(run, gen);
}

// Pokazuje przebieg od podanego pokolenia (numer albo „last”), a bez niego odtwarza go od zera.
function setRun(run, gen) {
  app.run = run;
  app.selectedId = null;
  app.focusId = null;
  app.treeKey = null;
  app.shownThoughts = 0;
  $("#thoughts").innerHTML = "";
  $("#gen-max").textContent = app.run.generations.length - 1;
  if (map.metric !== app.metric) map.setData(app.state, app.metric);
  map.drawPreview(null, null);
  chart.setRun(app.run);
  if (app.view === "verify") verifyPanel.render(app.run, app.state);
  if (gen != null) {
    const last = app.run.generations.length - 1;
    showGen(gen === "last" ? last : Math.max(0, Math.min(last, Number(gen) || 0)));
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
  const fast = app.timer && Number($("#speed").value) >= 2;

  $("#gen-now").textContent = g;
  map.drawGhosts(run.start, gen.population.filter((id) => id !== best.id).map((id) => ind[id].genes));
  const changed = map.drawBest(run.start, best.genes, { animate: !REDUCED_MOTION });
  chart.setGen(g);

  const rank = 1 + ex.lengths.filter((x) => x < best.length - 1e-6).length;
  countTo($('[data-kpi="best"]'), best.length, (v) => km(v), fast ? 250 : 650);
  $('[data-kpi="rank"]').textContent = rank;
  $('[data-kpi="explored"]').textContent = gen.explored;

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

  $("#result-side").innerHTML = `
    ${gap <= 1e-6 ? `<span class="status ok">${icon("check", 14)}Optimum globalne</span>` : `<span class="status">+${km(gap)} do optimum</span>`}
    ${minutes != null ? `${hhmm(minutes)} jazdy` : "odległość w linii prostej"}`;
  $("#best-id").innerHTML = `<b>#${best.id}</b>, pok. ${best.born}`;

  const longest = Math.max(...dist.flat());
  const last = route.length - 1;
  const items = [];
  route.forEach((siteIdx, k) => {
    const s = sites[siteIdx];
    const isStart = k === 0 || k === last;
    items.push(`
      <li class="stop${isStart ? " start" : ""}" style="--i:${items.length}"><button data-site="${siteIdx}">
        <span class="dot">${isStart ? "S" : k}</span>
        <span><span class="name">${k === last ? "Powrót: " : ""}${esc(s.city)}</span>${k === last ? "" : `<span class="sub">${esc(s.name)}</span>`}</span>
      </button></li>`);
    if (k < last) {
      // wysokość od 1× do 3× względem najdłuższego odcinka w macierzy, żeby długie dojazdy nie rozciągały panelu
      const to = route[k + 1];
      const d = dist[siteIdx][to];
      const t = road && run.metric === "road" ? `, ${hhmm(road.duration_min[siteIdx][to])}` : "";
      items.push(`
        <li class="leg" style="--i:${items.length};--len:${Math.max(1, (3 * d) / longest).toFixed(3)}"><button data-from="${siteIdx}" data-to="${to}" title="Pokaż odcinek na mapie">
          <span class="bar"></span><span><b>${num(d, 1)} km</b>${t}</span>
        </button></li>`);
    }
  });
  const list = $("#itinerary");
  swapHTML(list, items.join(""));
  list.querySelectorAll("[data-site]").forEach((b) => (b.onclick = () => map.flyToSite(Number(b.dataset.site))));
  list.querySelectorAll("[data-from]").forEach((b) => (b.onclick = () => map.flyToLeg(Number(b.dataset.from), Number(b.dataset.to))));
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
    const tag = m.id ? "button" : "div";
    const head = m.kind === "gen" ? "" : `<span class="g">Pokolenie ${m.gen}${m.gain ? `<span>${m.gain}</span>` : ""}</span><b>${esc(m.title)}</b>`;
    li.innerHTML = `<${tag}>${head}<span class="d">${esc(m.text)}</span></${tag}>`;
    if (m.id) {
      li.firstChild.title = "Pokaż ten osobnik w rodowodzie";
      li.firstChild.onclick = () => (pause(), selectIndividual(String(m.id)));
    }
    frag.append(li);
  }
  list.append(frag);
  app.shownThoughts = visible;
  if (app.view === "thoughts") showLastThought();

  const latest = msgs.slice(0, visible).findLast((m) => m.kind !== "gen");
  $("#caption").hidden = !latest || app.view === "thoughts"; // podpis powtarzałby listę
  if (latest) $("#caption span").textContent = `${latest.title} · ${latest.text}`;
}

function showLastThought() {
  const box = $("#thoughts").closest(".panel-body");
  box.scrollTo({ top: box.scrollHeight, behavior: REDUCED_MOTION ? "auto" : "smooth" });
}

function renderTree() {
  const { run } = app;
  if (!run) return;
  const rootId = app.selectedId ?? String(run.generations[app.gen].best_so_far_id);
  const focusId = app.focusId ?? rootId;
  const key = `${rootId}|${focusId}`;
  // w schowanym widoku nie ma wymiarów, więc pasek miniatur nie trafiłby na wybranego
  if (key === app.treeKey || app.view !== "tree") return;
  app.treeKey = key;
  const { individuals, start } = run;
  const { sites } = app.state;
  renderIndividualCard($("#ind-card"), individuals[focusId], individuals, sites, start);
  $("#ind-card").querySelectorAll("[data-id]").forEach((el) => (el.onclick = () => focusIndividual(el.dataset.id)));
  $("#line-title").textContent = individuals[rootId].parents.length ? `Od pierwszego przodka do #${rootId}` : `Linia przodków #${rootId}`;
  $("#tree-follow").hidden = !app.selectedId && focusId === rootId;
  const others = otherAncestors(individuals, rootId);
  $("#others-box").hidden = !others.length;
  $("#others-title").textContent = `Pozostali przodkowie: ${others.length}`;
  const strip = (el, shown) =>
    renderStrip(el, shown, individuals, sites, start, focusId, {
      onFocus: focusIndividual,
      onHover: (id) => preview(id ? individuals[id].genes : null),
    });
  strip($("#lineage"), lineage(individuals, rootId).reverse());
  strip($("#others"), others);
  renderGenes($("#ind-genes"), individuals[focusId], individuals, sites, start);
}

// koniec linii przodków (np. po kliknięciu rekordu w toku myśli)
function selectIndividual(id) {
  app.selectedId = id;
  app.focusId = null;
  showView("tree");
  preview(app.run.individuals[id].genes);
}

// jeden osobnik z linii albo rodzic spoza niej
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
  $("#tp-play").innerHTML = icon(playing ? "pause" : "play", 20);
  $("#tp-play").setAttribute("aria-label", playing ? "Pauza" : "Odtwórz");
}

function play() {
  if (!app.run) return;
  if (app.gen >= app.run.generations.length - 1) showGen(0);
  clearInterval(app.timer);
  const speed = Number($("#speed").value);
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

// Na telefonie otwarty panel leży na odtwarzaczu, więc Tab nie może tam wchodzić.
const hideCovered = () => ($("#dock").inert = PHONE.matches && !!app.view);

// Otwiera widok w panelu; null chowa panel. Ikona otwartego widoku też go chowa.
function showView(name) {
  const toggled = !name !== !app.view;
  const focusInside = $("#panel").contains(document.activeElement);
  const previous = app.view;
  app.view = name;
  hideCovered();
  document.body.classList.toggle("view-open", !!name);
  document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-expanded", b.dataset.tab === name));
  if (name) {
    for (const v of Object.keys(VIEWS)) $(`#tab-${v}`).hidden = v !== name;
    $("#panel-title").textContent = VIEWS[name];
    if (name !== previous) $(".panel-body").scrollTop = 0;
  }
  // fokus nie może zostać w schowanej treści
  if (focusInside && name !== previous) $(`[data-tab="${name ?? previous}"]`).focus();
  if (app.run) {
    if (name !== previous) preview(null); // zostaje tylko osobnik wybrany w rodowodzie
    if (name === "verify") verifyPanel.render(app.run, app.state);
    if (name === "tree") {
      app.treeKey = null;
      renderTree();
    }
    renderThoughts(app.gen);
  }
  if (toggled) {
    setTall(false);
    if (app.introDone) map.fitRoute(0.8);
  }
}

// ---------- wysuwany panel na telefonie ----------

function setTall(tall) {
  $("#panel").classList.toggle("tall", tall);
  $("#panel-grip").setAttribute("aria-expanded", tall);
  $("#panel-grip").setAttribute("aria-label", tall ? "Zmniejsz panel" : "Powiększ panel");
}

// Przeciągnięcie w dół chowa panel, w górę powiększa go; samo dotknięcie przełącza wysokość.
let dragFrom = null, dragged = 0;
const grip = $("#panel-grip");
grip.onpointerdown = (e) => {
  dragFrom = e.clientY;
  dragged = 0;
  grip.setPointerCapture(e.pointerId);
};
grip.onpointermove = (e) => {
  if (dragFrom == null) return;
  dragged = e.clientY - dragFrom;
  $("#panel").classList.add("dragging");
  $("#panel").style.setProperty("--drag", `${Math.max(0, dragged)}px`);
};
const endDrag = (e) => {
  if (dragFrom == null) return;
  dragFrom = null;
  $("#panel").classList.remove("dragging");
  $("#panel").style.removeProperty("--drag");
  if (e.type === "pointercancel") dragged = 0;
  else if (dragged > 80) showView(null);
  else if (dragged < -30) setTall(true);
};
grip.onpointerup = endDrag;
grip.onpointercancel = endDrag;
grip.onclick = (e) => {
  if (!e.detail || Math.abs(dragged) < 6) setTall(!$("#panel").classList.contains("tall"));
};

function updateThemeButton() {
  const mode = themeMode();
  const labels = { auto: "automatyczny (jak w systemie)", light: "jasny", dark: "ciemny" };
  const btn = $("#theme-btn");
  btn.innerHTML = icon({ auto: "auto", light: "sun", dark: "moon" }[mode]);
  btn.title = `Motyw: ${labels[mode]}. Kliknij, aby zmienić.`;
  btn.setAttribute("aria-label", btn.title);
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
  $("#layer-btn").setAttribute("aria-pressed", layer === "sat");
};
$("#zoom-in").onclick = () => map.zoomIn();
$("#zoom-out").onclick = () => map.zoomOut();
$("#fit-btn").onclick = () => map.fitRoute(1.2);

document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => showView(app.view === b.dataset.tab ? null : b.dataset.tab)));
$("#panel-close").onclick = () => showView(null);
$("#caption").onclick = () => showView("thoughts");
$("#metric").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b || b.dataset.metric === app.metric) return;
  app.metric = b.dataset.metric;
  pick($("#metric"), b);
  runGA();
};
$("#speed").onchange = () => app.timer && play();
$("#show-gen-lines").onchange = (e) => $("#thoughts").classList.toggle("hide-gen", !e.target.checked);

$("#params-form").onsubmit = (e) => {
  e.preventDefault();
  if (PHONE.matches) showView(null); // panel zasłaniałby przebieg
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
$("#source-chip").onclick = () => showView("ai");
$("#modal-close").onclick = () => $("#modal").close();
$("#modal").onclick = (e) => e.target.id === "modal" && $("#modal").close();

// ---------- tryb pokazu ----------

const field = (name) => $(`#params-form [name=${name}]`);

function setSettings({ form, metric, start }) {
  for (const [name, value] of Object.entries(form)) field(name)[field(name).type === "checkbox" ? "checked" : "value"] = value;
  app.metric = metric;
  pick($("#metric"), $(`#metric [data-metric="${metric}"]`));
  app.start = start;
  $("#start-select").value = app.state.sites[start].id;
}

// Pokaz zawsze startuje z pierwszego obiektu (pierwszego wybranego przez AI) i liczy po drogach, o ile są dostępne.
const showPlace = () => ({
  metric: app.state.matrices.road ? "road" : "haversine",
  start: 0,
});

let beforeShow = null; // ustawienia, widok i przebieg sprzed pokazu

const show = new Show({
  onBegin() {
    if (!app.run) return false;
    pause();
    const form = Object.fromEntries([...FORM_KEYS, "unique"].map((k) => [k, field(k).type === "checkbox" ? field(k).checked : field(k).value]));
    beforeShow = { form, metric: app.metric, start: app.start, view: app.view, run: app.run, gen: app.gen, state: app.state };
    return true;
  },
  onStep({ params, gen, view }) {
    setSettings({ form: params, ...showPlace() });
    showView(view);
    map.fitRoute(0.8);
    nextGen = gen ?? null;
    runGA();
  },
  onBoard: pause,
  onEnd() {
    const { state, run, gen, view, ...settings } = beforeShow;
    pause();
    lastRunId++; // wynik kroku, który jeszcze się liczy, nie może zastąpić przywróconego przebiegu
    setBusy(false);
    nextGen = null;
    showView(view);
    map.fitRoute(0.8);
    if (state !== app.state) return runGA(); // w trakcie pokazu wczytano nowe dane, więc stary przebieg do nich nie pasuje
    setSettings(settings);
    setRun(run, gen);
  },
  getContext: () => ({ ...showPlace(), count: app.run.exhaustive.count }),
});

// Po kliknięciu myszą przycisk oddaje fokus, żeby spacja nadal sterowała odtwarzaniem.
document.addEventListener("click", (e) => e.detail && e.target.closest("button") && document.activeElement.blur());

document.addEventListener("keydown", (e) => {
  if ($("#modal").open || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (show.onKey(e)) return;
  if (e.key === "Escape") return showView(null);
  if (!app.run) return;
  if (e.key === " " && e.target.closest("button, summary, [role=button]")) return; // spacja naciska ten przycisk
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
    hideCovered();
    map.invalidate();
  }, 150);
});

// Na telefonie panel zasłaniałby pół mapy, więc na starcie jest schowany.
const urlView = URL_PARAMS.get("tab");
showView(Object.hasOwn(VIEWS, urlView) ? urlView : PHONE.matches ? null : "route");
loadState();
