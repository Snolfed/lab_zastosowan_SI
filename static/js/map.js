// Mapa Leaflet: obiekty, najlepsza trasa (z animacją rysowania), „duchy” populacji,
// podgląd osobnika i ruchy kamery uwzględniające pływające panele.

import { esc, hhmm, km, num, routeOf } from "./util.js";

const LAYERS = {
  map: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · trasy: <a href="https://project-osrm.org/">OSRM</a>',
    maxZoom: 19,
  },
  sat: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Zdjęcia: Esri, Maxar, Earthstar Geographics · trasy: OSRM",
    maxZoom: 18,
  },
};
const DRAW_MS = 950;
const DRAW_EASING = "cubic-bezier(.65, 0, .35, 1)";

// Punkty pośrednie na łuku koła wielkiego (dla metryki „linia prosta”).
function greatCircle(a, b, steps = 32) {
  const rad = Math.PI / 180;
  const [φ1, λ1, φ2, λ2] = [a[0] * rad, a[1] * rad, b[0] * rad, b[1] * rad];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2));
  if (d === 0) return [a, b];
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    pts.push([Math.atan2(z, Math.hypot(x, y)) / rad, Math.atan2(y, x) / rad]);
  }
  return pts;
}

// „Rysowanie” ścieżki SVG od początku do końca.
function drawIn(polyline, duration = DRAW_MS) {
  const path = polyline.getElement?.();
  if (!path || !path.getTotalLength) return null;
  const len = path.getTotalLength();
  path.style.strokeDasharray = `${len} ${len}`;
  const anim = path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration, easing: DRAW_EASING });
  anim.onfinish = () => (path.style.strokeDasharray = "");
  return anim;
}

export class RouteMap {
  constructor(el, { getPadding }) {
    this.getPadding = getPadding;
    this.map = L.map(el, { zoomControl: false, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 110 }).setView([50.5, 14], 4.6);
    this.map.attributionControl.setPrefix(false);
    this.tiles = Object.fromEntries(Object.entries(LAYERS).map(([k, v]) => [k, L.tileLayer(v.url, v)]));
    this.layer = "map";
    this.tiles.map.addTo(this.map);
    this.ghostLayer = L.layerGroup().addTo(this.map);
    this.routeLayer = L.layerGroup().addTo(this.map);
    this.previewLayer = L.layerGroup().addTo(this.map);
    this.pillLayer = L.layerGroup().addTo(this.map);
    this.markerLayer = L.layerGroup().addTo(this.map);
    this.markers = [];
    this.bestKey = null;
  }

  // ---------- warstwy i kamera ----------

  toggleLayer() {
    const next = this.layer === "map" ? "sat" : "map";
    this.tiles[next].addTo(this.map);
    this.tiles[this.layer].remove();
    this.layer = next;
    document.documentElement.dataset.layer = next;
    return next;
  }

  // marginesy zasłonięte przez panele; gdy zostałoby za mało mapy, Leaflet liczyłby zoom jako NaN
  safePadding() {
    const p = this.getPadding();
    const { x, y } = this.map.getSize();
    const ok = x - p.left - p.right >= 160 && y - p.top - p.bottom >= 120;
    return ok ? p : { left: 24, top: 24, right: 24, bottom: 24 };
  }

  padding() {
    const p = this.safePadding();
    return { paddingTopLeft: [p.left, p.top], paddingBottomRight: [p.right, p.bottom] };
  }

  bounds() {
    return L.latLngBounds(this.sites.map((s) => [s.lat, s.lon]));
  }

  fitRoute(duration = 1.4) {
    this.map.flyToBounds(this.bounds(), { ...this.padding(), duration, easeLinearity: 0.2 });
  }

  // flyTo, które wyśrodkowuje punkt w widocznej części mapy (między panelami)
  flyToPoint(latlng, zoom, duration = 1.6) {
    const p = this.safePadding();
    const target = this.map.project(latlng, zoom);
    const shift = L.point((p.left - p.right) / 2, (p.top - p.bottom) / 2);
    this.map.flyTo(this.map.unproject(target.subtract(shift), zoom), zoom, { duration, easeLinearity: 0.2 });
  }

  flyToSite(i) {
    const s = this.sites[i];
    this.flyToPoint([s.lat, s.lon], 12.5);
    this.markers[i].openTooltip();
  }

  flyToLeg(i, j) {
    this.map.flyToBounds(L.latLngBounds(this.leg(i, j)), { ...this.padding(), duration: 1.3, maxZoom: 10.5, easeLinearity: 0.2 });
  }

  zoomIn() { this.map.zoomIn(); }
  zoomOut() { this.map.zoomOut(); }
  // zmiana rozmiaru w trakcie lotu kamery psuje stan Leafletu (NaN) — najpierw zatrzymaj animację
  invalidate() {
    this.map.stop();
    this.map.invalidateSize({ pan: false });
  }

  // ---------- dane ----------

  setData(state, metric) {
    this.sites = state.sites;
    this.metric = metric;
    this.road = state.matrices.road;
    this.matrix = state.matrices[metric] ?? state.matrices.haversine;
    this.legCache = new Map();
    this.bestKey = null;
    this.routeLayer.clearLayers();
    this.pillLayer.clearLayers();
    this.markerLayer.clearLayers();
    this.markers = this.sites.map((s, i) => {
      const m = L.marker([s.lat, s.lon], { icon: this.icon(s, "", "idle"), zIndexOffset: 1000, riseOnHover: true });
      m.label = "";
      m.bindTooltip(
        `<b>${esc(s.name)}</b><br><span class="sub">${esc(s.landmark)}, ${esc(s.city)}<br>UNESCO nr ${s.unesco_id} · wpis ${s.year} · kryteria ${esc(s.criteria)}<br>${s.lat.toFixed(4)}° N, ${s.lon.toFixed(4)}° E</span>`,
        { className: "tip", direction: "top", offset: [0, -18] },
      );
      m.on("click", () => this.flyToSite(i));
      m.addTo(this.markerLayer);
      return m;
    });
  }

  icon(site, label, kind) {
    const tag = kind === "start" ? '<span class="tag">START</span>' : "";
    return L.divIcon({
      className: "",
      html: `<div class="stop-marker ${kind}${kind === "start" ? " pulse" : ""}"><div class="pin">${label}</div><div class="label">${tag}${esc(site.city)}</div></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }

  // Geometria odcinka i→j: drogi z OSRM (pełna albo uproszczona) lub łuk koła wielkiego.
  leg(i, j, detail = "full") {
    const key = `${i}-${j}-${detail}`;
    if (!this.legCache.has(key)) {
      let pts;
      if (this.metric === "road" && this.road) {
        const source = detail === "full" ? this.road.geometry_full ?? this.road.geometry : this.road.geometry;
        const g = source[`${Math.min(i, j)}-${Math.max(i, j)}`];
        pts = i < j ? g : [...g].reverse();
      } else {
        const a = this.sites[i], b = this.sites[j];
        pts = greatCircle([a.lat, a.lon], [b.lat, b.lon]);
      }
      this.legCache.set(key, pts);
    }
    return this.legCache.get(key);
  }

  routeLines(route, detail = "full") {
    const lines = [];
    for (let k = 0; k < route.length - 1; k++) lines.push({ from: route[k], to: route[k + 1], pts: this.leg(route[k], route[k + 1], detail) });
    return lines;
  }

  // ---------- rysowanie ----------

  drawBest(start, genes, { animate = true } = {}) {
    const key = `${this.metric}|${start}|${genes.join(",")}`;
    if (key === this.bestKey) return false;
    this.bestKey = key;

    // stara trasa płynnie znika
    const old = this.routeLayer;
    old.eachLayer((l) => l.getElement?.()?.classList.add("fading"));
    setTimeout(() => old.remove(), 480);
    this.pillLayer.clearLayers();

    this.routeLayer = L.layerGroup().addTo(this.map);
    const route = routeOf(start, genes);
    const lines = this.routeLines(route);
    const full = lines.flatMap(({ pts }, k) => (k ? pts.slice(1) : pts));

    const opts = { lineCap: "round", lineJoin: "round", interactive: false };
    const casing = L.polyline(full, { ...opts, className: "route-casing", weight: 10, opacity: 1 }).addTo(this.routeLayer);
    const main = L.polyline(full, { ...opts, className: "route-main", weight: 6, opacity: 1 }).addTo(this.routeLayer);
    const flow = L.polyline(full, { ...opts, className: "route-flow", weight: 2.4 }).addTo(this.routeLayer);

    // szerokie, niewidoczne linie do podpowiedzi nad każdym odcinkiem
    lines.forEach(({ from, to, pts }, k) => {
      const d = this.matrix.distance_km[from][to];
      const t = this.metric === "road" ? ` · ${hhmm(this.road.duration_min[from][to])}` : "";
      L.polyline(pts, { weight: 18, opacity: 0, className: "route-hit" })
        .bindTooltip(`<b>${k + 1}. ${esc(this.sites[from].city)} → ${esc(this.sites[to].city)}</b><br><span class="sub">${km(d)}${t}</span>`, { className: "tip", sticky: true })
        .on("click", () => this.flyToLeg(from, to))
        .addTo(this.routeLayer);
      const mid = pts[Math.floor(pts.length / 2)];
      L.marker(mid, {
        interactive: false,
        icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<span class="leg-pill" style="animation-delay:${animate ? 450 + k * 70 : 0}ms">${num(d, 0)} km</span>` }),
      }).addTo(this.pillLayer);
    });

    if (animate) {
      drawIn(casing);
      const a = drawIn(main);
      if (a) a.finished.then(() => flow.getElement()?.classList.add("on")).catch(() => {});
      else flow.getElement()?.classList.add("on");
    } else {
      flow.getElement()?.classList.add("on");
    }

    // numery kolejności — ikonę zmieniamy tylko gdy numer się zmienił (wtedy znacznik „podskakuje”)
    route.slice(0, -1).forEach((siteIdx, order) => {
      const label = order === 0 ? "S" : String(order);
      const m = this.markers[siteIdx];
      if (m.label !== label) {
        m.label = label;
        m.setIcon(this.icon(this.sites[siteIdx], label, order === 0 ? "start" : "stop"));
      }
    });
    return true;
  }

  drawGhosts(start, genesList) {
    this.ghostLayer.clearLayers();
    const counts = new Map();
    for (const g of genesList) counts.set(g.join(","), (counts.get(g.join(",")) ?? 0) + 1);
    const total = genesList.length || 1;
    for (const [key, count] of counts) {
      const genes = key.split(",").map(Number);
      const full = this.routeLines(routeOf(start, genes), "simple").flatMap(({ pts }, k) => (k ? pts.slice(1) : pts));
      L.polyline(full, { className: "ghost-route", weight: 1.5, opacity: 0.1 + 0.35 * (count / total), interactive: false }).addTo(this.ghostLayer);
    }
  }

  drawPreview(start, genes) {
    this.previewLayer.clearLayers();
    if (!genes) return;
    const full = this.routeLines(routeOf(start, genes)).flatMap(({ pts }, k) => (k ? pts.slice(1) : pts));
    const line = L.polyline(full, { className: "preview-route", weight: 4, opacity: 0.95, dashArray: "8 8", lineCap: "round", interactive: false }).addTo(this.previewLayer);
    line.getElement()?.animate([{ opacity: 0 }, { opacity: 0.95 }], { duration: 250 });
  }
}
