/* Smart Farm PBL Studio: renders phases.js, stores each team's work in localStorage,
   exports a Markdown report, and offers a facilitator view with the agenda and a timer. */
(() => {
  const S = window.STUDIO;
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) n.setAttribute(k, v);
    }
    kids.flat().forEach((c) => n.append(c instanceof Node ? c : document.createTextNode(c)));
    return n;
  };
  const KEY = "pbl-studio-v1";

  // ---------- storage ----------
  let store = JSON.parse(localStorage.getItem(KEY) || "null") || { current: "Team 1", teams: { "Team 1": {} } };
  const save = () => localStorage.setItem(KEY, JSON.stringify(store));
  const data = () => (store.teams[store.current] ||= {});
  const val = (phase, field) => (data()[phase] || {})[field];
  const setVal = (phase, field, v) => { (data()[phase] ||= {})[field] = v; save(); queue(store.current, phase, field); };

  // ---------- shared sync (all devices see the same teams) ----------
  // Every canvas field is saved to /api/teams (Postgres) a moment after typing stops, and each device
  // pulls changes every few seconds. If the server is unreachable, work stays in this browser and is sent later.
  const API = "/api/teams";
  let shared = false, since = null, firstPull = true, firstPullJustDone = false, pushTimer = null, dirtyRender = false;
  const pending = new Map();
  const unsynced = new Set(); // teams made here that the server has not confirmed yet
  const ck = (t, p, f) => JSON.stringify([t, p, f]);
  const hasContent = (v) => v != null && (Array.isArray(v) ? v.some((x) => (Array.isArray(x) ? x.some(Boolean) : x && (x.text ?? x))) : typeof v === "object" ? Object.keys(v).length > 0 : String(v).trim() !== "");
  const post = (body) => fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  function setStatus(st) {
    const h = $("#syncHint");
    if (!h) return;
    h.textContent = { shared: "✓ Saved and shared with all devices.", saving: "Saving…", offline: "Offline: saved on this device, will share when back online.", local: "Work is saved automatically in this browser." }[st];
  }
  function queue(t, p, f) {
    pending.set(ck(t, p, f), [t, p, f]);
    if (shared) setStatus("saving");
    clearTimeout(pushTimer);
    pushTimer = setTimeout(flush, 700);
  }
  async function flush() {
    if (!shared) return;
    const items = [...pending.values()];
    pending.clear();
    let failed = false;
    for (const [t, p, f] of items) {
      try { await post({ action: "set", team: t, phase: p, field: f, value: ((store.teams[t] || {})[p] || {})[f] ?? null }); }
      catch { failed = true; if (!pending.has(ck(t, p, f))) pending.set(ck(t, p, f), [t, p, f]); }
    }
    if (failed) { setStatus("offline"); clearTimeout(pushTimer); pushTimer = setTimeout(flush, 5000); }
    else if (!pending.size) setStatus("shared");
  }
  const isEditing = () => { const a = document.activeElement; return a && a !== document.body && $("#main").contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); };
  function softRender() {
    const a = document.activeElement;
    const k = isEditing() && a.dataset.k;
    if (isEditing() && !k) { dirtyRender = true; renderTeams(); renderNav(); return; } // e.g. registration form
    const sel = k && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null;
    render(true);
    if (k) {
      const b = document.querySelector(`[data-k="${CSS.escape(k)}"]`);
      if (b) { b.focus({ preventScroll: true }); if (sel) try { b.setSelectionRange(...sel); } catch {} }
    }
  }
  const focusedField = () => { const a = document.activeElement; return isEditing() && a.dataset.k ? a.dataset.k.split("|").slice(0, 2) : null; };
  document.addEventListener("focusout", () => setTimeout(() => { if (dirtyRender && !isEditing()) { dirtyRender = false; render(true); } }, 300));
  async function pull() {
    let d;
    try {
      const r = await fetch(API + (since ? "?since=" + encodeURIComponent(since) : ""), { cache: "no-store" });
      if (r.status === 503 || r.status === 404) { shared = false; setStatus("local"); return; }
      if (!r.ok) throw new Error("HTTP " + r.status);
      d = await r.json();
    } catch { if (shared) setStatus("offline"); return; }
    shared = true;
    let changed = false;
    for (const t of d.teams) if (!store.teams[t]) { store.teams[t] = {}; changed = true; }
    for (const c of d.cells) {
      if (pending.has(ck(c.team, c.phase, c.field))) continue; // our newer edit is still on its way
      const ff = focusedField();
      if (ff && c.team === store.current && ff[0] === c.phase && ff[1] === c.field) continue; // being typed here right now
      const ph = ((store.teams[c.team] ||= {})[c.phase] ||= {});
      if (JSON.stringify(ph[c.field]) !== JSON.stringify(c.value)) { ph[c.field] = c.value; changed = true; }
    }
    if (firstPull) {
      firstPull = false; firstPullJustDone = true;
      // send up anything that so far only lived in this browser
      const sTeams = new Set(d.teams), sCells = new Set(d.cells.map((c) => ck(c.team, c.phase, c.field)));
      for (const [t, td] of Object.entries(store.teams)) {
        if (!sTeams.has(t)) { unsynced.add(t); post({ action: "create", team: t }).then(() => unsynced.delete(t)).catch(() => {}); }
        for (const [p, pd] of Object.entries(td || {})) for (const f of Object.keys(pd || {}))
          if (!sCells.has(ck(t, p, f)) && hasContent(pd[f])) queue(t, p, f);
      }
    }
    if (Array.isArray(d.all) && !firstPullJustDone) {
      // a facilitator deleted a team: drop it here too (unless it was just made here and is still uploading)
      const all = new Set(d.all);
      for (const t of Object.keys(store.teams)) {
        if (all.has(t) || unsynced.has(t) || [...pending.values()].some(([pt]) => pt === t)) continue;
        delete store.teams[t]; changed = true;
      }
      if (!store.teams[store.current]) store.current = Object.keys(store.teams)[0] || ((store.teams["Team 1"] = {}), "Team 1");
    }
    firstPullJustDone = false;
    since = d.now;
    save();
    if (changed) softRender();
    setStatus(pending.size ? "saving" : "shared");
  }
  setInterval(() => { if (document.visibilityState === "visible") pull(); }, 8000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pull(); });

  let view = location.hash.slice(1) || S.phases[0].id;

  // ---------- header / nav ----------
  $("#title").textContent = S.title;
  function renderTeams() {
    const sel = $("#teamSel");
    sel.innerHTML = "";
    Object.keys(store.teams).forEach((t) => sel.append(el("option", { value: t, ...(t === store.current ? { selected: "" } : {}) }, t)));
  }
  $("#teamSel").addEventListener("change", (e) => { store.current = e.target.value; save(); render(); });
  $("#newTeam").addEventListener("click", () => {
    const name = prompt("Team name?", `Team ${Object.keys(store.teams).length + 1}`);
    if (!name) return;
    const n = name.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!n) return;
    store.teams[n] ||= {};
    store.current = n;
    save(); renderTeams(); render();
    unsynced.add(n);
    if (shared) post({ action: "create", team: n }).then(() => { unsynced.delete(n); setStatus("shared"); }).catch(() => setStatus("offline"));
  });
  $("#facBtn").addEventListener("click", () => go(view === "facilitator" ? S.phases[0].id : "facilitator"));

  function progress(phase) {
    const d = data()[phase.id] || {};
    const filled = phase.fields.filter((f) => {
      const v = d[f.id];
      if (!v) return false;
      if (Array.isArray(v)) return v.some((x) => (Array.isArray(x) ? x.some(Boolean) : x && (x.text ?? x)));
      if (typeof v === "object") return Object.keys(v).length > 0;
      return String(v).trim() !== "";
    }).length;
    return filled / phase.fields.length;
  }

  function renderNav() {
    const nav = $("#nav");
    nav.innerHTML = "";
    S.phases.forEach((p, i) => {
      const pct = Math.round(progress(p) * 100);
      nav.append(el("a", { href: "#" + p.id, class: "step" + (view === p.id ? " on" : ""), title: `${pct}% filled` },
        el("span", { class: "n" }, String(i + 1)), el("span", { class: "ic" }, p.icon), el("span", { class: "nm" }, p.name),
        el("span", { class: "bar" }, el("i", { style: `width:${pct}%` }))));
    });
  }

  // ---------- field renderers ----------
  function field(phase, f) {
    const wrap = el("div", { class: "field" }, el("label", { class: "fl" }, f.label));
    const v = val(phase.id, f.id);
    if (f.type === "text") {
      wrap.append(el("input", { "data-k": `${phase.id}|${f.id}`, value: v || "", placeholder: f.placeholder || "", oninput: (e) => setVal(phase.id, f.id, e.target.value) }));
    } else if (f.type === "textarea") {
      const ta = el("textarea", { "data-k": `${phase.id}|${f.id}`, rows: f.rows || 4, placeholder: f.placeholder || "", oninput: (e) => setVal(phase.id, f.id, e.target.value) });
      ta.value = v || "";
      wrap.append(ta);
    } else if (f.type === "list") {
      const ta = el("textarea", { "data-k": `${phase.id}|${f.id}`, rows: 4, placeholder: "One item per line", oninput: (e) => setVal(phase.id, f.id, e.target.value.split("\n")) });
      ta.value = (v || []).join("\n");
      wrap.append(ta);
    } else if (f.type === "table") {
      const rows = v || JSON.parse(JSON.stringify(f.rows || [f.columns.map(() => "")]));
      const table = el("table", { class: "grid" }, el("thead", {}, el("tr", {}, f.columns.map((c) => el("th", {}, c)))));
      const tb = el("tbody");
      const draw = () => {
        tb.innerHTML = "";
        rows.forEach((r, ri) => tb.append(el("tr", {}, r.map((cell, ci) => {
          const fixed = f.fixed && ci === 0 && ri < (f.rows || []).length;
          const ta = el("textarea", { "data-k": `${phase.id}|${f.id}|${ri}|${ci}`, rows: 2, ...(fixed ? { readonly: "", class: "fixed" } : {}),
            oninput: (e) => { rows[ri][ci] = e.target.value; setVal(phase.id, f.id, rows); } });
          ta.value = cell;
          return el("td", {}, ta);
        }))));
      };
      draw();
      table.append(tb);
      wrap.append(table, el("button", { type: "button", class: "ghost small", onclick: () => { rows.push(f.columns.map(() => "")); setVal(phase.id, f.id, rows); draw(); } }, "+ row"));
    } else if (f.type === "vote") {
      const items = v || [];
      const list = el("ul", { class: "votes" });
      const draw = () => {
        list.innerHTML = "";
        [...items].map((it, i) => [it, i]).sort((a, b) => b[0].votes - a[0].votes).forEach(([it, i]) => list.append(el("li", {},
          el("span", { class: "dots" }, [0, 1, 2, 3, 4, 5].map((k) => el("button", { type: "button", class: "dot" + (k < it.votes ? " on" : ""),
            "aria-label": `${k + 1} votes`, onclick: () => { it.votes = it.votes === k + 1 ? k : k + 1; setVal(phase.id, f.id, items); draw(); } }))),
          el("span", { class: "it" }, it.text),
          el("button", { type: "button", class: "x", "aria-label": "remove", onclick: () => { items.splice(i, 1); setVal(phase.id, f.id, items); draw(); } }, "×"))));
      };
      const input = el("input", { "data-k": `${phase.id}|${f.id}|new`, placeholder: "Add an idea and press Enter" });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && input.value.trim()) { items.push({ text: input.value.trim(), votes: 0 }); input.value = ""; setVal(phase.id, f.id, items); draw(); }
      });
      draw();
      wrap.append(input, list);
    } else if (f.type === "rating") {
      const r = v || {};
      wrap.append(el("table", { class: "rating" }, el("tbody", {}, f.items.map((item, i) => el("tr", {}, el("td", {}, item),
        el("td", { class: "scale" }, [1, 2, 3, 4].map((n) => el("label", {},
          el("input", { type: "radio", name: `${phase.id}-${f.id}-${i}`, value: n, ...(r[i] == n ? { checked: "" } : {}),
            onchange: () => { r[i] = n; setVal(phase.id, f.id, r); } }), " " + n))))))));
    }
    return wrap;
  }

  // ---------- views ----------
  function renderPhase(p) {
    const idx = S.phases.indexOf(p);
    const slot = S.agenda.find((a) => a.phase === p.id);
    const links = (p.links || []).map((k) => el("a", { class: "applink", href: S.apps[k], target: "_blank", rel: "noopener" },
      { twin: "🌐 Open the digital twin", chatbot: "💬 Open the chatbot", sensors: "📡 Sensor simulator repo" }[k]));
    return el("section", { class: "phase" },
      el("div", { class: "phead" },
        el("div", {}, el("p", { class: "kicker" }, `Phase ${idx + 1} · ${p.dt}${slot ? ` · ${slot.time}, ${slot.min} min` : ""}`),
          el("h2", {}, `${p.icon} ${p.name}`), el("p", { class: "goal" }, p.goal)),
        el("div", { class: "dq" }, el("b", {}, "Driving question"), el("p", {}, S.drivingQuestion))),
      p.id === "launch" ? registerCard() : "",
      el("div", { class: "cols" },
        el("div", { class: "card" }, el("h3", {}, "Activities"), el("ol", {}, p.activities.map((a) => el("li", {}, a))),
          links.length ? el("div", { class: "links" }, links) : "",
          el("p", { class: "deliv" }, el("b", {}, "Deliverable: "), p.deliverable)),
        el("div", { class: "card canvas" }, el("h3", {}, `Team canvas · ${store.current}`), p.fields.map((f) => field(p, f)))),
      el("div", { class: "pager no-print" },
        idx > 0 ? el("a", { href: "#" + S.phases[idx - 1].id }, "← " + S.phases[idx - 1].name) : el("span"),
        idx < S.phases.length - 1 ? el("a", { href: "#" + S.phases[idx + 1].id }, S.phases[idx + 1].name + " →") : el("span")));
  }

  // ---------- participant registration (launch page) ----------
  // Sent to /api/register and kept server-side; only the organiser can read it (admin.html + passcode).
  const REG = "pbl-registered";
  let regNode = null;
  function fillTeamSelect(sel) {
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = "";
    sel.append(el("option", { value: "" }, "Not decided yet"));
    Object.keys(store.teams).forEach((t) => sel.append(el("option", { value: t }, t)));
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "";
  }
  function registerCard() {
    if (regNode && regNode.isConnected === false && !localStorage.getItem(REG)) { fillTeamSelect(regNode.querySelector("select[name=team]")); return regNode; }
    regNode = buildRegisterCard();
    return regNode;
  }
  function buildRegisterCard() {
    const done = localStorage.getItem(REG);
    const card = el("div", { class: "card reg", id: "register" });
    if (done) {
      card.append(el("p", { class: "regdone" }, `✅ Thank you, ${done}. You are registered for the workshop.`),
        el("button", { type: "button", class: "ghost small", onclick: () => { localStorage.removeItem(REG); regNode = null; card.replaceWith(registerCard()); } },
          "Register another person on this device"));
      return card;
    }
    const inp = (name, label, attrs = {}) => el("label", { class: "regf" }, el("span", {}, label),
      el("input", { name, required: "", maxlength: "160", ...attrs }));
    const msg = el("p", { class: "regmsg", role: "status" });
    const form = el("form", { class: "regform", novalidate: "" },
      el("div", { class: "regrow" },
        inp("name", "Full name", { autocomplete: "name" }),
        inp("email", "Email", { type: "email", autocomplete: "email", inputmode: "email" }),
        inp("position", "Job position", { autocomplete: "organization-title", placeholder: "e.g. Lecturer, Student, Teacher" }),
        inp("university", "University or institution", { autocomplete: "organization" }),
        el("label", { class: "regf" }, el("span", {}, "Your team"), (() => { const s = el("select", { name: "team" }); fillTeamSelect(s); return s; })())),
      el("input", { name: "website", tabindex: "-1", autocomplete: "off", class: "hp", "aria-hidden": "true" }),
      el("label", { class: "consent" }, el("input", { type: "checkbox", name: "consent", required: "" }),
        el("span", {}, "I agree that the workshop organisers keep my name, email, job position and university to follow up on this workshop (sending materials, certificates and next steps). It is only seen by the organisers and not shared with others. You can ask to have it deleted at any time.")),
      el("button", { type: "submit" }, "Register"), msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const body = Object.fromEntries(["name", "email", "position", "university", "website"].map((k) => [k, String(f.get(k) || "").trim()]));
      body.consent = f.get("consent") === "on";
      body.team = String(f.get("team") || "");
      if (!body.name || !body.email || !body.position || !body.university) { msg.textContent = "Please fill in all four fields."; return; }
      if (!body.consent) { msg.textContent = "Please tick the consent box."; return; }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true; msg.textContent = "Sending…";
      try {
        const r = await fetch("/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Could not register. Please try again.");
        localStorage.setItem(REG, body.name);
        regNode = null;
        card.replaceWith(registerCard());
      } catch (err) { msg.textContent = err.message; btn.disabled = false; }
    });
    card.append(el("h3", {}, "📝 Register for the workshop"),
      el("p", { class: "hint" }, "One minute, once per person. Jisajili: jina, barua pepe, kazi na chuo."), form);
    return card;
  }

  let timer = null;
  function renderFacilitator() {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const rows = S.agenda.map((a) => {
      const [h, m] = a.time.split(":").map(Number);
      const start = h * 60 + m, live = mins >= start && mins < start + a.min;
      const p = S.phases.find((x) => x.id === a.phase);
      return el("tr", { class: live ? "live" : "" }, el("td", {}, a.time), el("td", {}, `${a.min} min`),
        el("td", {}, p ? el("a", { href: "#" + p.id }, `${p.icon} ${p.name}`) : a.label),
        el("td", {}, p ? p.deliverable : ""),
        el("td", {}, p ? el("button", { type: "button", class: "small", onclick: () => startTimer(a.min, p.name) }, "Start timer") : ""));
    });
    const teams = Object.entries(store.teams).map(([name, d]) => el("tr", {}, el("td", {}, name),
      S.phases.map((p) => { const keep = store.current; store.current = name; const pct = Math.round(progress(p) * 100); store.current = keep;
        return el("td", { class: "pct", style: `--p:${pct}%` }, pct ? pct + "%" : "–"); }),
      el("td", {}, el("button", { type: "button", class: "ghost small del", onclick: () => deleteTeam(name) }, "Delete"))));
    return el("section", { class: "phase" },
      el("h2", {}, "Facilitator view"),
      el("div", { id: "timer", class: "timer" }, el("span", { id: "tlabel" }, "No timer running"), el("b", { id: "tclock" }, "--:--"),
        el("button", { type: "button", class: "ghost small", onclick: () => { clearInterval(timer); $("#tclock").textContent = "--:--"; $("#tlabel").textContent = "No timer running"; } }, "Stop")),
      el("div", { class: "card" }, el("h3", {}, "Agenda"), el("table", { class: "agenda" },
        el("thead", {}, el("tr", {}, ["Time", "Length", "Phase", "Deliverable", ""].map((h) => el("th", {}, h)))), el("tbody", {}, rows))),
      el("div", { class: "card" }, el("h3", {}, "Team progress (all devices)"), el("table", { class: "agenda" },
        el("thead", {}, el("tr", {}, el("th", {}, "Team"), S.phases.map((p) => el("th", { title: p.name }, p.icon)), el("th", {}, ""))), el("tbody", {}, teams)),
        el("p", { class: "hint" }, "Teams and canvases are shared: every laptop and phone sees the same teams."),
        el("div", { class: "delbar" }, el("label", {}, "Admin passcode (needed to delete a team) ",
          el("input", { type: "password", id: "delPass", autocomplete: "off", value: sessionStorage.getItem(PASS) || "",
            oninput: (e) => sessionStorage.setItem(PASS, e.target.value.trim()) })),
          el("span", { id: "delMsg", class: "hint" }))));
  }

  const PASS = "pbl-admin-pass"; // same key as admin.html, kept only for this browser tab
  async function deleteTeam(name) {
    const msg = $("#delMsg"), pass = sessionStorage.getItem(PASS) || "";
    if (!pass) { msg.textContent = "Type the admin passcode first."; $("#delPass").focus(); return; }
    if (!confirm(`Delete team "${name}" and all of its work on every device?\n\nThis cannot be undone.`)) return;
    msg.textContent = "Deleting…";
    try {
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json", "x-admin-passcode": pass }, body: JSON.stringify({ action: "delete", team: name }) });
      if (r.status === 401) { msg.textContent = "Wrong passcode."; return; }
      if (!r.ok) throw new Error();
      for (const k of [...pending.keys()]) if (JSON.parse(k)[0] === name) pending.delete(k);
      unsynced.delete(name);
      delete store.teams[name];
      if (store.current === name) store.current = Object.keys(store.teams)[0] || ((store.teams["Team 1"] = {}), "Team 1");
      save(); render(true);
      $("#delMsg").textContent = `Deleted "${name}".`;
    } catch { msg.textContent = shared ? "Could not delete, please try again." : "Deleting needs the shared database (offline now)."; }
  }

  function startTimer(min, name) {
    clearInterval(timer);
    const end = Date.now() + min * 60000;
    $("#tlabel").textContent = name;
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      const t = $("#tclock");
      if (!t) return clearInterval(timer);
      t.textContent = `${String(Math.floor(left / 60000)).padStart(2, "0")}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
      t.classList.toggle("late", left < 5 * 60000);
      if (!left) clearInterval(timer);
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function render(keepScroll) {
    renderTeams();
    renderNav();
    const main = $("#main");
    main.innerHTML = "";
    const p = S.phases.find((x) => x.id === view);
    main.append(view === "facilitator" || !p ? renderFacilitator() : renderPhase(p));
    $("#facBtn").textContent = view === "facilitator" ? "Back to phases" : "Facilitator view";
    if (!keepScroll) window.scrollTo(0, 0);
  }
  function go(id) { location.hash = id; }
  addEventListener("hashchange", () => { view = location.hash.slice(1) || S.phases[0].id; render(); });
  document.addEventListener("input", () => renderNav());

  // ---------- export / import ----------
  function download(name, text, type) {
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a); a.click(); a.remove();
  }
  function markdown() {
    const d = data();
    const out = [`# ${store.current}: ${S.title}`, "", `_Generated ${new Date().toLocaleString()}_`, "", `> **Driving question:** ${S.drivingQuestion}`, ""];
    S.phases.forEach((p) => {
      out.push(`## ${p.icon} ${p.name}`, "");
      p.fields.forEach((f) => {
        const v = (d[p.id] || {})[f.id];
        if (!v || (Array.isArray(v) && !v.length)) return;
        out.push(`**${f.label}**`, "");
        if (f.type === "list") out.push(...v.filter(Boolean).map((x) => `- ${x}`));
        else if (f.type === "vote") out.push(...[...v].sort((a, b) => b.votes - a.votes).map((x) => `- ${x.text} (${x.votes} votes)`));
        else if (f.type === "table") out.push(`| ${f.columns.join(" | ")} |`, `|${f.columns.map(() => " --- ").join("|")}|`, ...v.map((r) => `| ${r.map((c) => (c || "").replace(/\n/g, " ")).join(" | ")} |`));
        else if (f.type === "rating") out.push(...f.items.map((it, i) => `- ${it}: **${v[i] ?? "–"}** / 4`));
        else out.push(String(v));
        out.push("");
      });
    });
    return out.join("\n");
  }
  const slug = () => store.current.replace(/[^\w-]+/g, "-").toLowerCase();
  $("#exportMd").addEventListener("click", () => download(`${slug()}-report.md`, markdown(), "text/markdown"));
  $("#exportJson").addEventListener("click", () => download(`${slug()}.json`, JSON.stringify({ team: store.current, data: data() }, null, 2), "application/json"));
  $("#importJson").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const t = obj.team || f.name;
      store.teams[t] = obj.data || {};
      store.current = t;
      save(); render();
      for (const [p, pd] of Object.entries(store.teams[t])) for (const k of Object.keys(pd || {})) queue(t, p, k);
    } catch { alert("This file is not a team file from the studio."); }
    e.target.value = "";
  });
  $("#printBtn").addEventListener("click", () => print());

  render();
  pull();
})();
