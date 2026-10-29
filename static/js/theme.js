// Motyw jasny / ciemny. Domyślnie jak w systemie; wybór użytkownika zapamiętywany w localStorage.

const KEY = "evo-route-theme";
const MODES = ["auto", "light", "dark"];
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set();

function stored() {
  const forced = new URLSearchParams(location.search).get("theme"); // ?theme=light|dark — bez zapisywania
  if (MODES.includes(forced)) return forced;
  try {
    const v = localStorage.getItem(KEY);
    return MODES.includes(v) ? v : "auto";
  } catch {
    return "auto";
  }
}

let mode = stored();

export function resolvedTheme() {
  return mode === "auto" ? (media.matches ? "dark" : "light") : mode;
}

export function themeMode() {
  return mode;
}

function apply() {
  const root = document.documentElement;
  root.classList.add("theme-switching"); // płynne przejście kolorów tylko w trakcie zmiany
  root.dataset.theme = resolvedTheme();
  root.dataset.themeMode = mode;
  clearTimeout(apply.timer);
  apply.timer = setTimeout(() => root.classList.remove("theme-switching"), 650);
  listeners.forEach((fn) => fn(resolvedTheme()));
}

export function cycleTheme() {
  mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  try {
    if (mode === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {
    /* tryb prywatny — wybór działa do odświeżenia strony */
  }
  apply();
  return mode;
}

export function onThemeChange(fn) {
  listeners.add(fn);
}

media.addEventListener("change", () => mode === "auto" && apply());
document.documentElement.dataset.theme = resolvedTheme();
document.documentElement.dataset.themeMode = mode;
