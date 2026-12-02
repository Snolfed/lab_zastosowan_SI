// Widok „Dane AI”: źródło danych, wyniki weryfikacji, rozmowa z Gemini i historia logów.

import { icon } from "./icons.js";
import { api, esc, modal, num, toast } from "./util.js";

const STATUS_LABEL = { ok: "zgodne", warn: "uwaga", fail: "błąd", "n/a": "niesprawdzone" };
const pill = (s, text = STATUS_LABEL[s] ?? s) => `<span class="pill ${s}">${s === "ok" ? icon("check", 14) : ""}${text}</span>`;
const dist = (d) => (d == null ? "—" : d < 1 ? `${Math.round(d * 1000)} m` : `${num(d, 2)} km`);

function providerName(src) {
  return src.provider === "gemini" ? `Gemini (${src.model})` : src.provider === "claude" ? `Claude (${src.model})` : src.model;
}

// Kto wybrał obiekty: AI sama (prompt z aplikacji) czy prompt zmieniony ręcznie.
export function selectionName(sel) {
  return { ai: "losowo wybrała AI", prompt: "prompt zmieniony ręcznie" }[sel?.method] ?? "nieznany";
}

export function sourceChip(state) {
  const v = state.verification ?? [];
  const ok = (src) => v.filter((x) => x[src]?.status === "ok").length;
  const part = (label, src) => `<span class="${ok(src) === v.length ? "ok" : ""}">${label} ${ok(src)}/${v.length}</span>`;
  const name = { gemini: "Gemini", claude: "Claude" }[state.source.provider] ?? state.source.model; // pełna nazwa modelu jest w panelu
  return `<span>${esc(name)}, ${part("Wikidata", "wikidata")}, ${part("OSM", "nominatim")}</span>`; // jeden element, bo przycisk ma flex z odstępem
}

// Porównanie rozmów z AI (dane z /api/ai/compare). Każdy model sam wybrał obiekty, więc porównujemy wybór
// i to, ile podanych punktów potwierdziły Wikidata i OpenStreetMap (Nominatim).
export function compareAITable(answers) {
  if (answers.length < 2) return `<p class="hint">Porównanie pojawi się, gdy będą co najmniej dwie rozmowy z AI.</p>`;
  const ok = (a, key) => a.sites.filter((s) => s[key] === "ok").length;
  const farthest = (a) => Math.max(...a.sites.map((s) => s.wikidata_km ?? 0));
  const rows = answers
    .map((a) => `<tr><th scope="row">${esc(providerName(a))}<span class="row-meta">${esc(a.timestamp.slice(0, 10))}, ${a.accepted ? "przyjęta" : "odrzucona"}</span></th>
      <td class="cities">${a.sites.map((s) => esc(s.city)).join(", ")}</td>
      <td>${ok(a, "wikidata")}/${a.sites.length}</td><td>${ok(a, "nominatim")}/${a.sites.length}</td><td>${dist(farthest(a))}</td></tr>`)
    .join("");
  const ids = answers.map((a) => new Set(a.sites.map((s) => s.unesco_id)));
  const common = answers[0].sites.filter((s) => ids.every((set) => set.has(s.unesco_id))).map((s) => s.city);
  return `<div class="table-box"><table class="compare ai-compare">
      <thead><tr><td></td><th scope="col">Wybrane obiekty</th><th scope="col">Wikidata</th><th scope="col">OSM</th><th scope="col">Najdalej od Wikidata</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="hint">Wszystkie modele wybrały: ${common.length ? esc(common.join(", ")) : "nic wspólnego"}.</p>`;
}

export class AIPanel {
  constructor(el, { onDataChanged }) {
    this.el = el;
    this.onDataChanged = onDataChanged;
    this.lastReply = null;
  }

  async render(state) {
    this.state = state;
    const src = state.source;
    const ver = Object.fromEntries((state.verification ?? []).map((v) => [v.id, v]));
    this.el.innerHTML = `
      <div class="card">
        <h3>Źródło danych</h3>
        <dl class="kv">
          <dt>Model AI</dt><dd>${esc(providerName(src))}</dd>
          <dt>Wybór obiektów</dt><dd>${esc(selectionName(src.selection))}</dd>
          <dt>Pozyskano</dt><dd>${esc(src.timestamp)}</dd>
          <dt>Log rozmowy</dt><dd>logs/${esc(src.log)}</dd>
        </dl>
        <button class="btn plain" data-log="${esc(src.log)}">Pokaż rozmowę</button>
      </div>

      <div class="card">
        <h3>Obiekty i niezależna weryfikacja</h3>
        <ul class="rows">
          ${state.sites
            .map((s) => {
              const v = ver[s.id] ?? { wikidata: {}, nominatim: {}, status: "n/a" };
              const wd = v.wikidata, nm = v.nominatim;
              return `<li>
                <div class="row-top"><span>${esc(s.name)}</span>${pill(v.status)}</div>
                <div class="row-meta">${esc(s.landmark)}, ${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}</div>
                <div class="row-meta">UNESCO nr ${s.unesco_id}, ${s.year}, kryteria ${esc(s.criteria)}</div>
                <div class="row-actions row-meta">
                  <span title="${esc(wd.label ?? wd.note ?? "")}">${wd.qid ? `<a href="https://www.wikidata.org/wiki/${wd.qid}" target="_blank" rel="noopener">Wikidata ${wd.qid}</a>` : "Wikidata"}: ${dist(wd.distance_km)}</span>
                  <span title="${esc(nm.found ?? nm.note ?? "")}">Nominatim: ${dist(nm.distance_km)}</span>
                </div>
                ${wd.year_ok === false ? `<div class="err">Rok w Wikidata: ${esc(wd.year)}</div>` : ""}
              </li>`;
            })
            .join("")}
        </ul>
        <p class="hint">Wikidata: czy numer wpisu istnieje, czy zgadza się rok wpisu i położenie. Nominatim (OpenStreetMap): odległość
        współrzędnych od AI do wskazanego punktu reprezentatywnego. Progi OK: ≤ 2 km (Wikidata), ≤ 1 km (Nominatim).
        „Uwaga” przy Nominatim zwykle znaczy, że OpenStreetMap nie znalazł opisowej nazwy punktu (np. „Rynek Wielki z ratuszem”),
        a nie że dane są błędne. Błędne dane mają status „błąd” i nie są używane.</p>
      </div>

      <div class="card">
        <h3>Porównanie modeli AI</h3>
        <div id="ai-compare"><span class="spinner"></span></div>
        <p class="hint">Ten sam prompt, różne modele: każdy sam wybrał obiekty. Wikidata i OSM: ile podanych punktów potwierdziło
        każde źródło. Najdalej: największa odległość punktu od AI od punktu w Wikidata.</p>
      </div>

      <div class="card" id="gemini-card">
        <h3>Zapytaj Gemini</h3>
        ${state.gemini.configured ? this.geminiForm() : this.geminiSetup()}
        <div id="gemini-result"></div>
      </div>

      <div class="card">
        <h3>Historia rozmów z AI</h3>
        <div id="log-list"><span class="spinner"></span></div>
      </div>`;

    this.el.querySelectorAll("[data-log]").forEach((b) => (b.onclick = () => this.showLog(b.dataset.log)));
    if (state.gemini.configured) this.wireGemini();
    if (this.lastReply) this.showReply(this.lastReply);
    this.renderLogs();
    api("/api/ai/compare")
      .then((groups) => (this.el.querySelector("#ai-compare").innerHTML = compareAITable(groups)))
      .catch((e) => (this.el.querySelector("#ai-compare").innerHTML = `<p class="err">${esc(e.message)}</p>`));
  }

  geminiSetup() {
    return `<p>Klucz API nie jest skonfigurowany. Aby pobrać dane na żywo:</p>
      <ol class="setup">
        <li>Wygeneruj darmowy klucz w <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</li>
        <li>Skopiuj <code>.env.example</code> do <code>.env</code> i wklej klucz jako <code>GEMINI_API_KEY</code>.</li>
        <li>Zrestartuj serwer (<code>.venv/bin/python app.py</code>).</li>
      </ol>`;
  }

  geminiForm() {
    return `<div class="row">
        <select id="gemini-model" aria-label="Model Gemini"><option>ładowanie modeli…</option></select>
        <button class="btn primary" id="gemini-go" disabled>Pobierz dane</button>
      </div>
      <details><summary>Prompt wysyłany do modelu (można edytować)</summary>
        <textarea id="gemini-prompt" aria-label="Prompt wysyłany do modelu"></textarea>
        <details><summary>Instrukcja systemowa i schemat JSON</summary><pre id="gemini-system"></pre></details>
      </details>`;
  }

  async wireGemini() {
    const select = this.el.querySelector("#gemini-model");
    const go = this.el.querySelector("#gemini-go"); // wyłączony, dopóki nie ma listy modeli
    const [models, prompt] = await Promise.all([
      api("/api/ai/models").catch((e) => ({ error: e.message })),
      api("/api/ai/prompt").catch((e) => ({ error: e.message })),
    ]);
    if (prompt.error) return toast(prompt.error);
    this.el.querySelector("#gemini-prompt").value = this.promptDraft ?? prompt.prompt;
    this.el.querySelector("#gemini-prompt").oninput = (e) => (this.promptDraft = e.target.value);
    this.el.querySelector("#gemini-system").textContent = prompt.system + "\n\n" + JSON.stringify(prompt.schema, null, 2);
    if (models.error) {
      select.innerHTML = `<option>błąd: ${esc(models.error)}</option>`;
      return;
    }
    const preferred = this.modelChoice ?? models.default;
    select.innerHTML = models.models
      .map((m) => `<option value="${esc(m.id)}" ${m.id === preferred ? "selected" : ""}>${esc(m.label)} — ${esc(m.id)}</option>`)
      .join("");
    select.onchange = () => (this.modelChoice = select.value);
    go.onclick = () => this.fetchGemini();
    go.disabled = false;
  }

  async fetchGemini() {
    const btn = this.el.querySelector("#gemini-go");
    const out = this.el.querySelector("#gemini-result");
    btn.disabled = true;
    out.innerHTML = `<p><span class="spinner"></span> Rozmowa z Gemini, potem weryfikacja w Wikidata i Nominatim (ok. 10–60 s)…</p>`;
    try {
      const reply = await api("/api/ai/fetch", {
        method: "POST",
        body: { model: this.el.querySelector("#gemini-model").value, prompt: this.el.querySelector("#gemini-prompt").value },
      });
      this.lastReply = reply;
      if (reply.accepted) {
        toast("Gemini zwrócił poprawne dane — zapisano je i przeliczono odległości.", "info");
        await this.onDataChanged();
      } else {
        this.showReply(reply);
        this.renderLogs();
      }
    } catch (e) {
      out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    } finally {
      btn.disabled = false;
    }
  }

  showReply(r) {
    const out = this.el.querySelector("#gemini-result");
    if (!out) return;
    const usage = r.usage ?? {};
    out.innerHTML = `
      <p class="${r.accepted ? "okmsg" : "err"}">${r.accepted ? "✓ Dane zaakceptowane" : "✗ Dane odrzucone"} — ${esc(r.model_version)},
      ${r.elapsed_s} s, tokeny: ${usage.promptTokenCount ?? "?"} → ${usage.candidatesTokenCount ?? "?"}${usage.thoughtsTokenCount ? ` (+${usage.thoughtsTokenCount} myślenia)` : ""}</p>
      ${r.validation_errors?.length ? `<ul class="err">${r.validation_errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
      ${r.thoughts ? `<details open><summary>Tok myślenia Gemini</summary><pre>${esc(r.thoughts)}</pre></details>` : ""}
      <details><summary>Surowa odpowiedź JSON</summary><pre>${esc(r.response_text)}</pre></details>
      <p class="hint">Zapisano: logs/${esc(r.log)}</p>`;
  }

  async renderLogs() {
    const box = this.el.querySelector("#log-list");
    try {
      const logs = await api("/api/ai/logs");
      box.innerHTML = `<ul class="rows">${logs
        .map((l) => {
          const used = l.file === this.state.source.log;
          return `<li>
            <div class="row-top"><span>${esc(l.provider)}, ${esc(l.model)}</span>${l.accepted ? pill("ok", used ? "w użyciu" : "poprawne") : pill("fail", "odrzucone")}</div>
            <div class="row-meta">Obiekty: ${esc(selectionName(l.selection))}</div>
            <div class="row-actions"><span class="row-meta">${esc(l.timestamp)}</span>
              <button class="btn plain" data-show="${esc(l.file)}">Pokaż</button>
              ${l.accepted && !used ? `<button class="btn" data-apply="${esc(l.file)}">Użyj</button>` : ""}</div>
          </li>`;
        })
        .join("")}</ul>`;
      box.querySelectorAll("[data-show]").forEach((b) => (b.onclick = () => this.showLog(b.dataset.show)));
      box.querySelectorAll("[data-apply]").forEach(
        (b) =>
          (b.onclick = async () => {
            b.disabled = true;
            try {
              await api(`/api/ai/logs/${encodeURIComponent(b.dataset.apply)}/apply`, { method: "POST" });
              await this.onDataChanged();
            } catch (e) {
              toast(e.message);
              b.disabled = false;
            }
          }),
      );
    } catch (e) {
      box.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  }

  async showLog(name) {
    let log;
    try {
      log = await api(`/api/ai/logs/${encodeURIComponent(name)}`);
    } catch (e) {
      toast(e.message);
      return;
    }
    modal(`
      <h3>Rozmowa z AI — ${esc(log.provider)} · ${esc(log.model)}</h3>
      <dl class="kv"><dt>Czas</dt><dd>${esc(log.timestamp)}</dd><dt>Plik</dt><dd>logs/${esc(name)}</dd>
      <dt>Wybór obiektów</dt><dd>${esc(selectionName(log.selection))}${log.selection?.note ? `. ${esc(log.selection.note)}` : ""}</dd>
      ${log.note ? `<dt>Uwagi</dt><dd>${esc(log.note)}</dd>` : ""}</dl>
      <h4 class="muted">Instrukcja systemowa</h4><pre>${esc(log.system_prompt)}</pre>
      <h4 class="muted">Prompt użytkownika</h4><pre>${esc(log.prompt)}</pre>
      ${log.thoughts ? `<h4 class="muted">Tok myślenia modelu</h4><pre>${esc(log.thoughts)}</pre>` : ""}
      <h4 class="muted">Odpowiedź modelu</h4><pre>${esc(log.response_text)}</pre>
      ${log.validation_errors?.length ? `<h4 class="err">Błędy walidacji</h4><pre>${esc(log.validation_errors.join("\n"))}</pre>` : ""}`);
  }
}
