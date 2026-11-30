// Formatowanie liczb po polsku, zapytania do API i drobne pomocniki DOM.

const NBSP = " ";

export function km(x, digits = 1) {
  return x.toLocaleString("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + NBSP + "km";
}

export function num(x, digits = 1) {
  return x.toLocaleString("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function hhmm(minutes) {
  const total = Math.round(minutes); // najpierw zaokrąglenie, inaczej 119,7 min dawało „1 h 60 min”
  return `${Math.floor(total / 60)}${NBSP}h${NBSP}${String(total % 60).padStart(2, "0")}${NBSP}min`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join("; ") : data.detail;
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return data;
}

let toastTimer;
export function toast(message, kind = "error", ms = 6000) {
  const el = $("#toast");
  el.className = "toast glass" + (kind === "info" ? " info" : "");
  el.hidden = false;
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

export function modal(html) {
  $("#modal-body").innerHTML = html;
  $("#modal").showModal();
}

// Podmienia listę przycisków, nie gubiąc miejsca, w którym jest fokus klawiatury.
export function swapHTML(el, html) {
  const at = [...el.querySelectorAll("button")].indexOf(document.activeElement);
  el.innerHTML = html;
  if (at >= 0) el.querySelectorAll("button")[at]?.focus({ preventScroll: true });
}

// Trasa: start → geny → start.
export function routeOf(start, genes) {
  return [start, ...genes, start];
}

export function abbr(name) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[łŁ]/g, "L")
    .slice(0, 3)
    .toUpperCase();
}
