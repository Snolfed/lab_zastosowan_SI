// Zakładka „Dane AI”: źródło danych, wyniki weryfikacji, rozmowa z Gemini i historia logów.

import { icon } from "./icons.js";
import { api, esc, modal, num, toast } from "./util.js";

const STATUS_LABEL = { ok: "OK", warn: "UWAGA", fail: "BŁĄD", "n/a": "—" };
const pill = (s) => `<span class="pill ${s}">${STATUS_LABEL[s] ?? s}</span>`;
const dist = (d) => (d == null ? "—" : d < 1 ? `${Math.round(d * 1000)} m` : `${num(d, 2)} km`);

function providerName(src) {
  return src.provider === "gemini" ? `Gemini (${src.model})` : src.provider === "claude" ? `Claude (${src.model})` : src.model;
}

export function sourceChip(state) {
  const v = state.verification ?? [];
  const ok = v.filter((x) => x.status === "ok").length;
  return `${icon("sparkles", 14)}${esc(providerName(state.source))} · <span class="${ok === v.length ? "ok" : ""}">zweryfikowane ${ok}/${v.length}</span>`;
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
        <h4>Źródło danych <button class="btn tiny ghost" data-log="${esc(src.log)}">pokaż rozmowę</button></h4>
        <dl class="kv">
          <dt>Model AI</dt><dd>${esc(providerName(src))}</dd>
          <dt>Pozyskano</dt><dd>${esc(src.timestamp)}</dd>
          <dt>Log rozmowy</dt><dd>logs/${esc(src.log)}</dd>
        </dl>
      </div>

      <div class="card">
        <h4>Obiekty i niezależna weryfikacja</h4>
        <table class="data">
          <thead><tr><th>Obiekt</th><th>UNESCO</th><th>Wikidata</th><th>Nominatim</th><th></th></tr></thead>
          <tbody>
            ${state.sites
              .map((s) => {
                const v = ver[s.id] ?? { wikidata: {}, nominatim: {}, status: "n/a" };
                const wd = v.wikidata, nm = v.nominatim;
                return `<tr>
                  <td><div class="site-name">${esc(s.name)}</div>
                      <div class="site-sub">${esc(s.landmark)} · ${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}</div></td>
                  <td class="num">nr ${s.unesco_id}<br>${s.year} ${esc(s.criteria)}</td>
                  <td class="num" title="${esc(wd.label ?? wd.note ?? "")}">${wd.qid ? `<a href="https://www.wikidata.org/wiki/${wd.qid}" target="_blank" rel="noopener">${wd.qid}</a>` : "—"}<br>Δ ${dist(wd.distance_km)} ${wd.year_ok === false ? "<br><span class='err'>rok ≠ " + wd.year + "</span>" : ""}</td>
                  <td class="num" title="${esc(nm.found ?? nm.note ?? "")}">Δ ${dist(nm.distance_km)}</td>
                  <td>${pill(v.status)}</td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
        <p class="hint">Wikidata: czy numer wpisu istnieje, czy zgadza się rok wpisu i położenie. Nominatim (OpenStreetMap): odległość
        współrzędnych od AI do wskazanego punktu reprezentatywnego. Progi OK: ≤ 2 km (Wikidata), ≤ 1 km (Nominatim).</p>
      </div>

      <div class="card" id="gemini-card">
        <h4>Zapytaj Gemini</h4>
        ${state.gemini.configured ? this.geminiForm() : this.geminiSetup()}
        <div id="gemini-result"></div>
      </div>

      <div class="card">
        <h4>Historia rozmów z AI</h4>
        <div id="log-list"><span class="spinner"></span></div>
      </div>`;

    this.el.querySelectorAll("[data-log]").forEach((b) => (b.onclick = () => this.showLog(b.dataset.log)));
    if (state.gemini.configured) this.wireGemini();
    if (this.lastReply) this.showReply(this.lastReply);
    this.renderLogs();
  }

  geminiSetup() {
    return `<p>Klucz API nie jest skonfigurowany. Aby pobrać dane na żywo:</p>
      <ol style="margin:6px 0 0 18px;padding:0;font-size:12.5px;line-height:1.7">
        <li>Wygeneruj darmowy klucz w <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</li>
        <li>Skopiuj <code>.env.example</code> do <code>.env</code> i wklej klucz jako <code>GEMINI_API_KEY</code>.</li>
        <li>Zrestartuj serwer (<code>.venv/bin/python app.py</code>).</li>
      </ol>`;
  }

  geminiForm() {
    return `<div class="row">
        <select id="gemini-model"><option>ładowanie modeli…</option></select>
        <button class="btn magenta" id="gemini-go" disabled>✦ Pobierz dane</button>
      </div>
      <details><summary>Prompt wysyłany do modelu (można edytować)</summary>
        <textarea id="gemini-prompt"></textarea>
        <details><summary>Instrukcja systemowa i schemat JSON</summary><pre id="gemini-system"></pre></details>
      </details>`;
  }

  async wireGemini() {
    const select = this.el.querySelector("#gemini-model");
    const go = this.el.querySelector("#gemini-go"); // wyłączony, dopóki nie ma listy modeli
    const [models, prompt] = await Promise.all([api("/api/ai/models").catch((e) => ({ error: e.message })), api("/api/ai/prompt")]);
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
      box.innerHTML = `<table class="data"><tbody>${logs
        .map(
          (l) => `<tr>
            <td><div class="site-name">${esc(l.provider)} · ${esc(l.model)}</div><div class="site-sub">${esc(l.timestamp)}</div></td>
            <td>${l.accepted ? '<span class="pill ok">poprawne</span>' : '<span class="pill fail">odrzucone</span>'}
                ${l.file === this.state.source.log ? '<span class="pill ok">w użyciu</span>' : ""}</td>
            <td class="num"><button class="btn tiny ghost" data-show="${esc(l.file)}">pokaż</button>
              ${l.accepted && l.file !== this.state.source.log ? `<button class="btn tiny" data-apply="${esc(l.file)}">użyj</button>` : ""}</td>
          </tr>`,
        )
        .join("")}</tbody></table>`;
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
      ${log.note ? `<dt>Uwagi</dt><dd>${esc(log.note)}</dd>` : ""}</dl>
      <h4 class="muted">Instrukcja systemowa</h4><pre>${esc(log.system_prompt)}</pre>
      <h4 class="muted">Prompt użytkownika</h4><pre>${esc(log.prompt)}</pre>
      ${log.thoughts ? `<h4 class="muted">Tok myślenia modelu</h4><pre>${esc(log.thoughts)}</pre>` : ""}
      <h4 class="muted">Odpowiedź modelu</h4><pre>${esc(log.response_text)}</pre>
      ${log.validation_errors?.length ? `<h4 class="err">Błędy walidacji</h4><pre>${esc(log.validation_errors.join("\n"))}</pre>` : ""}`);
  }
}
