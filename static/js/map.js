// Mapa Leaflet: obiekty, najlepsza trasa pokolenia, „duchy” populacji i podgląd osobnika.

import { esc, km, hhmm, routeOf } from "./util.js";

// Standardowe kafelki OSM; ciemny wygląd daje filtr CSS na warstwie .dark-tiles.
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · trasy: <a href="https://project-osrm.org/">OSRM</a>';

// Punkty pośrednie na łuku koła wielkiego (dla metryki „linia prosta”).
function greatCircle(a, b, steps = 24) {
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

export class RouteMap {
  constructor(el) {
    this.map = L.map(el, { zoomControl: true, attributionControl: true, preferCanvas: false }).setView([52, 19.4], 6);
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19, className: "dark-tiles" }).addTo(this.map);
    this.ghostLayer = L.layerGroup().addTo(this.map);
    this.bestLayer = L.layerGroup().addTo(this.map);
    this.previewLayer = L.layerGroup().addTo(this.map);
    this.markerLayer = L.layerGroup().addTo(this.map);
    this.markers = [];
  }

  setData(state, metric) {
    this.sites = state.sites;
    this.metric = metric;
    this.road = state.matrices.road;
    this.matrix = state.matrices[metric] ?? state.matrices.haversine;
    this.legCache = new Map();
    this.markerLayer.clearLayers();
    this.markers = this.sites.map((s, i) => {
      const m = L.marker([s.lat, s.lon], { icon: this.icon(s, "·", false), zIndexOffset: 1000 });
      m.bindTooltip(
        `<b>${esc(s.name)}</b><br>${esc(s.landmark)}, ${esc(s.city)}<br>UNESCO nr ${s.unesco_id} · ${s.year} · ${esc(s.criteria)}<br>${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`,
        { className: "tip", direction: "top", offset: [0, -14] },
      );
      m.addTo(this.markerLayer);
      return m;
    });
    this.map.fitBounds(L.latLngBounds(this.sites.map((s) => [s.lat, s.lon])).pad(0.18));
  }

  icon(site, label, isStart) {
    return L.divIcon({
      className: "",
      html: `<div class="site-marker${isStart ? " start" : ""}"><div class="ring">${label}</div><div class="name">${esc(site.city)}</div></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }

  // Geometria odcinka i→j: drogi z OSRM albo łuk koła wielkiego.
  leg(i, j) {
    const key = `${i}-${j}`;
    if (!this.legCache.has(key)) {
      let pts;
      if (this.metric === "road" && this.road) {
        const g = this.road.geometry[`${Math.min(i, j)}-${Math.max(i, j)}`];
        pts = i < j ? g : [...g].reverse();
      } else {
        const a = this.sites[i], b = this.sites[j];
        pts = greatCircle([a.lat, a.lon], [b.lat, b.lon]);
      }
      this.legCache.set(key, pts);
    }
    return this.legCache.get(key);
  }

  routeLines(route) {
    const lines = [];
    for (let k = 0; k < route.length - 1; k++) lines.push({ from: route[k], to: route[k + 1], pts: this.leg(route[k], route[k + 1]) });
    return lines;
  }

  drawBest(start, genes) {
    this.bestLayer.clearLayers();
    const route = routeOf(start, genes);
    for (const { from, to, pts } of this.routeLines(route)) {
      const d = this.matrix.distance_km[from][to];
      const t = this.metric === "road" ? ` · ${hhmm(this.road.duration_min[from][to])}` : "";
      L.polyline(pts, { color: "#3ee6ff", weight: 10, opacity: 0.12, interactive: false }).addTo(this.bestLayer);
      L.polyline(pts, { color: "#3ee6ff", weight: 3.5, opacity: 0.95 })
        .bindTooltip(`${esc(this.sites[from].city)} → ${esc(this.sites[to].city)}<br><b>${km(d)}</b>${t}`, { className: "tip", sticky: true })
        .addTo(this.bestLayer);
      L.polyline(pts, { color: "#e9fcff", weight: 1.6, opacity: 0.9, className: "route-flow", interactive: false }).addTo(this.bestLayer);
    }
    // numery kolejności na znacznikach
    route.slice(0, -1).forEach((siteIdx, order) => {
      this.markers[siteIdx].setIcon(this.icon(this.sites[siteIdx], order === 0 ? "S" : order, order === 0));
    });
  }

  drawGhosts(start, genesList) {
    this.ghostLayer.clearLayers();
    const counts = new Map();
    for (const g of genesList) counts.set(g.join(","), (counts.get(g.join(",")) ?? 0) + 1);
    const total = genesList.length;
    for (const [key, count] of counts) {
      const genes = key.split(",").map(Number);
      for (const { pts } of this.routeLines(routeOf(start, genes))) {
        L.polyline(pts, { color: "#8aa4c8", weight: 1.3, opacity: 0.08 + 0.35 * (count / total), interactive: false }).addTo(this.ghostLayer);
      }
    }
  }

  drawPreview(start, genes) {
    this.previewLayer.clearLayers();
    if (!genes) return;
    for (const { pts } of this.routeLines(routeOf(start, genes))) {
      L.polyline(pts, { color: "#ffb547", weight: 3, opacity: 0.95, dashArray: "6 7", interactive: false }).addTo(this.previewLayer);
    }
  }

  invalidate() {
    this.map.invalidateSize();
  }
}
