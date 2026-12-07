"use strict";
(() => {
  const C = window.CANDIDATES;
  const byId = Object.fromEntries(C.map((c) => [c.id, c]));
  const NEED = { 1: 15, 2: 5, 3: 1 };
  const ROUND_NAME = { 1: "Top 15", 2: "Top 5", 3: "Miss France" };
  const POLL_MS = 3000;

  const S = {
    token: localStorage.getItem("mf_token") || null,
    st: null, raw: "", tab: "jouer", filter: "",
    draft: null, draftRound: null, // pronos en cours
    mj: new Set(), mjKey: null,    // résultats en cours de saisie
  };

  const $ = (s, el = document) => el.querySelector(s);
  const app = $("#app");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  // ---------- accès Supabase ----------
  const configured = () => /^https?:\/\/.+/.test(window.SUPABASE_URL || "") && !/XXXX/.test(window.SUPABASE_URL) && !/COLLE/.test(window.SUPABASE_KEY || "");
  async function api(fn, args) {
    const key = window.SUPABASE_KEY;
    const headers = { apikey: key, "Content-Type": "application/json" };
    if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key; // ancienne clé "anon"
    const r = await fetch(window.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + fn, { method: "POST", headers, body: JSON.stringify(args) });
    const txt = await r.text();
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch { /* réponse non JSON */ }
    if (!r.ok) throw new Error((data && data.message) || "Erreur réseau (" + r.status + ")");
    return data;
  }

  function toast(msg, bad) {
    const t = $("#toast");
    t.textContent = msg; t.className = "toast" + (bad ? " bad" : ""); t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2600);
  }

  // ---------- état dérivé ----------
  const phase = () => S.st.phase;
  const openRound = () => (phase() % 2 === 1 && phase() < 7 ? (phase() + 1) / 2 : null);
  const closedRound = () => (phase() % 2 === 0 ? phase() / 2 : null);
  const isMaster = () => S.st.master_id === S.st.me;
  const players = () => S.st.players;
  const pname = (id) => (players().find((p) => p.id === id) || {}).prenom || "?";
  const picksOf = (pid, round) => { const p = S.st.picks.find((x) => x.player === pid && x.round === round); return p ? p.ids : null; };
  const submitted = (pid, round) => S.st.submitted.some((x) => x.player === pid && x.round === round);
  const res = () => S.st.results;
  const allowed = (round) => (round === 1 ? C.map((c) => c.id) : round === 2 ? res().top15 : res().top5);

  // mode "live" : manches 1, 2, 3 ; mode "avant" : top 15 de la manche 1 + ⭐ (4) + 👑 (5)
  function scores(mode = "live") {
    const r = res();
    const [k2, k3] = mode === "avant" ? [4, 5] : [2, 3];
    const rows = players().map((p) => {
      const p1 = picksOf(p.id, 1) || [], p2 = picksOf(p.id, k2) || [], p3 = picksOf(p.id, k3) || [];
      const h1 = r.top15.length ? p1.filter((x) => r.top15.includes(x)).length : 0;
      const h2 = r.top5.length ? p2.filter((x) => r.top5.includes(x)).length : 0;
      const w = r.winner != null && p3[0] === r.winner;
      return { id: p.id, prenom: p.prenom, h1, h2, w, total: h1 + 3 * h2 + (w ? 10 : 0) };
    });
    rows.sort((a, b) => b.total - a.total || (b.w - a.w) || b.h2 - a.h2 || a.prenom.localeCompare(b.prenom));
    rows.forEach((row, i) => {
      const prev = rows[i - 1];
      row.rank = prev && prev.total === row.total && prev.w === row.w && prev.h2 === row.h2 ? prev.rank : i + 1;
    });
    return rows;
  }

  // ---------- éléments communs ----------
  function photo(c, cls = "ph") {
    return `<img class="${cls}" src="${esc(c.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ini="${esc(c.nom.split(" ").map((w) => w[0]).join("").slice(0, 2))}">`;
  }
  // remplace une photo qui ne charge pas par les initiales
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (img.tagName !== "IMG" || !img.dataset.ini) return;
    const d = document.createElement("div");
    d.className = img.className + " fallback"; d.textContent = img.dataset.ini;
    img.replaceWith(d);
  }, true);

  function tagFor(id) {
    const r = res();
    if (r.winner === id) return "👑 Miss France";
    if (r.top5.includes(id)) return "Top 5";
    if (r.top15.includes(id)) return "Top 15";
    return "";
  }

  function card(c, { selected, out, info = true, mark = "" }) {
    const tag = tagFor(c.id);
    return `<button class="miss${selected ? " sel" : ""}${out ? " out" : ""}" data-id="${c.id}">
      ${photo(c)}
      ${mark ? `<span class="mark">${mark}</span>` : ""}
      ${info ? `<span class="info" data-info="${c.id}">i</span>` : ""}
      ${tag ? `<span class="tag">${esc(tag)}</span>` : ""}
      <div class="cap"><div class="reg">${esc(c.region)}</div><div class="nm">${esc(c.nom)}</div></div>
    </button>`;
  }

  function gridHTML(selectedSet, allowedIds, markOf = () => "") {
    const f = S.filter.trim().toLowerCase();
    let list = C.filter((c) => !f || (c.nom + " " + c.region + " " + c.ville).toLowerCase().includes(f));
    if (allowedIds) list = [...list.filter((c) => allowedIds.includes(c.id)), ...list.filter((c) => !allowedIds.includes(c.id))];
    return `<div class="toolbar"><input id="search" type="search" placeholder="Rechercher une miss ou une région" value="${esc(S.filter)}"></div>
      <div class="grid">${list.map((c) => card(c, { selected: selectedSet.has(c.id), out: allowedIds && !allowedIds.includes(c.id), mark: markOf(c.id) })).join("")}</div>`;
  }

  function showFiche(id, actionLabel, onAction) {
    const c = byId[id];
    const m = $("#modal");
    const pics = [c.photo, ...(c.extra || [])];
    const more = "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(`Miss ${c.region} 2027 ${c.nom}`);
    m.innerHTML = `<div class="sheet">
      <button class="x" id="m-x" aria-label="Fermer">✕</button>
      <div class="gal">${pics.map((u) => photo({ ...c, photo: u }, "")).join("")}</div>
      ${pics.length > 1 ? `<div class="muted" style="text-align:center;margin-top:6px">← glisse pour voir les ${pics.length} photos →</div>` : ""}
      <div class="body">
        <div class="muted">Miss ${esc(c.region)}</div>
        <h2 style="margin-top:4px">${esc(c.nom)}</h2>
        <dl>
          <dt>Âge</dt><dd>${esc(c.age)} ans</dd>
          <dt>Taille</dt><dd>${esc(c.taille)}</dd>
          <dt>Ville</dt><dd>${esc(c.ville)}</dd>
          ${c.metier ? `<dt>Métier</dt><dd>${esc(c.metier)}</dd>` : ""}
          ${tagFor(c.id) ? `<dt>Résultat</dt><dd>${esc(tagFor(c.id))}</dd>` : ""}
        </dl>
        <p><a class="morepics" href="${esc(more)}" target="_blank" rel="noopener">📸 Plus de photos de ${esc(c.nom.split(" ")[0])}</a></p>
        <div class="row">
          ${actionLabel ? `<button class="btn" id="m-act">${esc(actionLabel)}</button>` : ""}
          <button class="btn ghost" id="m-close">Fermer</button>
        </div>
      </div></div>`;
    m.hidden = false;
    $("#m-close").onclick = () => (m.hidden = true);
    $("#m-x").onclick = () => (m.hidden = true);
    m.onclick = (e) => { if (e.target === m) m.hidden = true; };
    if (actionLabel) $("#m-act").onclick = () => { m.hidden = true; onAction(); };
  }

  function confirmBox(html, okLabel, onOk, danger) {
    const m = $("#modal");
    m.innerHTML = `<div class="sheet"><div class="body">${html}
      <div class="row" style="margin-top:14px"><button class="btn ${danger ? "danger" : ""}" id="c-ok">${esc(okLabel)}</button>
      <button class="btn ghost" id="c-no">Annuler</button></div></div></div>`;
    m.hidden = false;
    $("#c-no").onclick = () => (m.hidden = true);
    m.onclick = (e) => { if (e.target === m) m.hidden = true; };
    $("#c-ok").onclick = async () => { m.hidden = true; await onOk(); };
  }

  function bar(html) {
    let b = $("#bar");
    if (!html) { if (b) b.remove(); document.body.classList.remove("has-bar"); return; }
    if (!b) { b = document.createElement("div"); b.id = "bar"; b.className = "bar"; document.body.appendChild(b); }
    b.innerHTML = html; document.body.classList.add("has-bar");
    return b;
  }

  // ---------- écrans de connexion ----------
  function renderSetup() {
    $("#tabs").hidden = true; $("#banner").hidden = true; bar(null);
    app.innerHTML = `<div class="form card">
      <h2>Créer la partie</h2>
      <p class="muted">Aucune partie n'existe encore. Tu en deviens le maître du jeu.</p>
      <label>Ton prénom</label><input id="f-prenom" maxlength="30" autocomplete="given-name">
      <label>Ton code perso (4 chiffres, pour te reconnecter)</label><input id="f-pin" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <label>Code de la partie (4 chiffres, à donner aux invités)</label><input id="f-code" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <button class="btn full" id="f-go">Créer la partie</button>
      <div class="err" id="f-err"></div></div>`;
    $("#f-go").onclick = async () => {
      try {
        const r = await api("mf_create_game", { p_code: $("#f-code").value.trim(), p_prenom: $("#f-prenom").value, p_pin: $("#f-pin").value.trim() });
        localStorage.setItem("mf_code", $("#f-code").value.trim());
        login(r.token);
      } catch (e) { $("#f-err").textContent = e.message; }
    };
  }

  function renderJoin() {
    $("#tabs").hidden = true; $("#banner").hidden = true; bar(null);
    const code = new URLSearchParams(location.search).get("code") || "";
    app.innerHTML = `<div class="form card">
      <h2>Rejoindre la soirée 👑</h2>
      <p class="muted">Déjà inscrit ? Mets le même prénom et le même code perso pour retrouver tes pronos.</p>
      <label>Code de la partie</label><input id="f-code" inputmode="numeric" maxlength="4" pattern="[0-9]*" value="${esc(code)}">
      <label>Ton prénom</label><input id="f-prenom" maxlength="30" autocomplete="given-name">
      <label>Ton code perso (4 chiffres, à retenir)</label><input id="f-pin" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <button class="btn full" id="f-go">C'est parti</button>
      <div class="err" id="f-err"></div></div>`;
    if (code) $("#f-prenom").focus();
    $("#f-go").onclick = async () => {
      try {
        const r = await api("mf_join", { p_code: $("#f-code").value.trim(), p_prenom: $("#f-prenom").value, p_pin: $("#f-pin").value.trim() });
        localStorage.setItem("mf_code", $("#f-code").value.trim());
        history.replaceState(null, "", location.pathname);
        login(r.token);
      } catch (e) { $("#f-err").textContent = e.message; }
    };
  }

  function login(token) {
    S.token = token; localStorage.setItem("mf_token", token);
    S.raw = ""; S.draft = null; S.draftRound = null; S.tab = "jouer";
    refresh();
  }
  function logout() {
    localStorage.removeItem("mf_token"); S.token = null; S.st = null; S.raw = "";
    $("#who").textContent = ""; refresh();
  }

  // ---------- onglet Jouer ----------
  function renderRound1() {
    if (S.draftRound !== 1 || !S.draft) {
      S.draftRound = 1; S.step = 1;
      S.draft = new Set(picksOf(S.st.me, 1) || []);
      S.star = new Set(picksOf(S.st.me, 4) || []);
      S.crown = (picksOf(S.st.me, 5) || [])[0] ?? null;
    }
    const step = S.step;
    const markOf = (id) => (S.crown === id ? "👑" : S.star.has(id) ? "⭐" : "");
    const sel = step === 1 ? S.draft : step === 2 ? S.star : new Set(S.crown != null ? [S.crown] : []);
    const al = step === 1 ? null : step === 2 ? [...S.draft] : [...S.star];
    const steps = [["1", "Mes 15"], ["2", "⭐ Mon top 5"], ["3", "👑 Ma Miss"]];
    app.innerHTML = `<div class="steps">${steps.map(([n, t]) => `<button data-step="${n}" class="${+n === step ? "on" : ""}">${t}</button>`).join("")}</div>
      <p class="muted" style="margin:8px 2px 0">${step === 1 ? "Choisis tes 15 demi-finalistes. C'est aussi ton Top 15 pour le classement en direct."
        : step === 2 ? "Facultatif, pour le classement « Avant l'émission » : marque 5 de tes 15 comme finalistes."
        : "Facultatif : parmi tes 5, ta Miss France d'avant l'émission."}</p>` + gridHTML(sel, al, markOf);
    const m15 = picksOf(S.st.me, 1), m5 = picksOf(S.st.me, 4) || [], mW = (picksOf(S.st.me, 5) || [])[0] ?? null;
    const same = m15 && m15.length === S.draft.size && m15.every((x) => S.draft.has(x))
      && m5.length === S.star.size && m5.every((x) => S.star.has(x)) && mW === S.crown;
    const earlyOk = (S.star.size === 0 || S.star.size === 5) && (S.crown == null || S.star.size === 5);
    // bouton : valide l'étape en cours puis passe à la suivante
    const next = step === 1 ? 2 : step === 2 && S.star.size === 5 ? 3 : null;
    const ready = step === 1 ? S.draft.size === 15 : step === 2 ? S.star.size === 0 || S.star.size === 5 : true;
    const label = next === 2 ? "Valider → ⭐" : next === 3 ? "Valider → 👑" : "Valider";
    const b = bar(`<span class="count">${S.draft.size}/15 · ⭐ ${S.star.size}/5 · 👑 ${S.crown != null ? 1 : 0}/1</span>
      <span class="muted">${same ? "✓ Enregistré" : S.star.size && S.star.size < 5 ? "⭐ 5 ou aucune" : m15 ? "Modifié" : ""}</span>
      <button class="btn" id="b-go" ${ready && S.draft.size === 15 && (!same || next) ? "" : "disabled"}>${label}</button>`);
    $("#b-go", b).onclick = async () => {
      try {
        if (!same) {
          await api("mf_submit", { p_token: S.token, p_round: 1, p_ids: [...S.draft] });
          if (earlyOk) await api("mf_submit_early", { p_token: S.token, p_top5: [...S.star], p_winner: S.crown });
        }
        if (next) {
          S.step = next; S.filter = "";
          toast(next === 2 ? "Top 15 enregistré ✓ Choisis maintenant tes ⭐ 5 finalistes (facultatif)" : "Top 5 enregistré ✓ Et ta 👑 Miss France ?");
        } else toast("Prono enregistré ✓");
        S.raw = ""; await refresh(); renderJouer(); scrollTo(0, 0);
      } catch (e) { toast(e.message, true); }
    };
    app.querySelectorAll(".steps button").forEach((x) => (x.onclick = () => { S.step = +x.dataset.step; renderJouer(); scrollTo(0, 0); }));
    wireGrid((id) => {
      if (step === 1) {
        if (S.draft.has(id)) { S.draft.delete(id); S.star.delete(id); if (S.crown === id) S.crown = null; }
        else if (S.draft.size >= 15) return toast("Déjà 15 choisies : retire-en une d'abord.", true);
        else S.draft.add(id);
      } else if (step === 2) {
        if (!S.draft.has(id)) return showFiche(id);
        if (S.star.has(id)) { S.star.delete(id); if (S.crown === id) S.crown = null; }
        else if (S.star.size >= 5) return toast("Déjà 5 ⭐ : retire-en une d'abord.", true);
        else S.star.add(id);
      } else {
        if (!S.star.has(id)) return showFiche(id);
        S.crown = S.crown === id ? null : id;
      }
      renderJouer();
    });
  }

  function renderJouer() {
    const r = openRound();
    if (r === 1) return renderRound1();
    if (r) {
      if (S.draftRound !== r || !S.draft) {
        S.draftRound = r;
        S.draft = new Set(picksOf(S.st.me, r) || []);
      }
      const need = NEED[r], al = allowed(r);
      app.innerHTML = gridHTML(S.draft, r === 1 ? null : al);
      const mine = picksOf(S.st.me, r);
      const same = mine && mine.length === S.draft.size && mine.every((x) => S.draft.has(x));
      const b = bar(`<span class="count">${S.draft.size} / ${need}</span>
        <span class="muted">${same ? "✓ Prono enregistré" : mine ? "Modifié, pense à valider" : ""}</span>
        <button class="btn" id="b-go" ${S.draft.size === need && !same ? "" : "disabled"}>Valider</button>`);
      $("#b-go", b).onclick = async () => {
        try { await api("mf_submit", { p_token: S.token, p_round: r, p_ids: [...S.draft] }); toast("Prono enregistré ✓"); S.raw = ""; refresh(); }
        catch (e) { toast(e.message, true); }
      };
      wireGrid((id) => {
        if (!al.includes(id)) return showFiche(id);
        if (need === 1) S.draft = new Set([id]);
        else if (S.draft.has(id)) S.draft.delete(id);
        else if (S.draft.size >= need) return toast(`Déjà ${need} choisies : retire-en une d'abord.`, true);
        else S.draft.add(id);
        renderJouer();
      });
    } else {
      bar(null);
      const shown = new Set();
      for (const rr of [1, 2, 3]) (picksOf(S.st.me, rr) || []).forEach((x) => shown.add(x));
      const last = closedRound() || 3;
      const mine = new Set(picksOf(S.st.me, last) || []);
      const st5 = picksOf(S.st.me, 4) || [], stW = (picksOf(S.st.me, 5) || [])[0];
      app.innerHTML = gridHTML(mine.size ? mine : shown, null, (id) => (id === stW ? "👑" : st5.includes(id) ? "⭐" : ""));
      wireGrid((id) => showFiche(id));
    }
  }

  function wireGrid(onTap) {
    const s = $("#search");
    if (s) s.oninput = () => { S.filter = s.value; const pos = s.selectionStart; render(); const s2 = $("#search"); s2.focus(); s2.setSelectionRange(pos, pos); };
    app.querySelectorAll(".miss").forEach((el) => {
      el.onclick = (e) => {
        const id = +el.dataset.id;
        if (e.target.dataset.info) return showFiche(id);
        onTap(id);
      };
    });
  }

  // ---------- onglet Classement ----------
  function renderClassement() {
    bar(null);
    const r = res(), o = openRound(), tv = document.body.classList.contains("tv");
    const boardHTML = (mode) => {
      const rows = scores(mode);
      return { rows, html: `<ol class="board" data-mode="${mode}">${rows.map((x) => `<li class="${x.id === S.st.me ? "me" : ""}">
        <span class="rk">${x.rank}</span>
        <span><b></b>${mode === "live" && o ? (submitted(x.id, o) ? ' <span class="muted">✓ a joué</span>' : ' <span class="muted">⏳</span>') : ""}
          ${mode === "avant" && !submitted(x.id, 4) ? ' <span class="muted">(pas de ⭐)</span>' : ""}
          <div class="det">Top 15 : ${r.top15.length ? x.h1 + "/15" : "–"} · Top 5 : ${r.top5.length ? x.h2 + "/5" : "–"} · Miss : ${r.winner != null ? (x.w ? "✓" : "✗") : "–"}</div></span>
        <span class="pts">${x.total} pt${x.total > 1 ? "s" : ""}</span></li>`).join("")}</ol>` };
    };
    const modes = tv ? ["live", "avant"] : [S.board || "live"];
    const title = { live: "🎬 En direct", avant: "🔮 Avant l'émission" };
    const boards = modes.map((m) => ({ m, ...boardHTML(m) }));
    const fin = phase() === 7 && r.winner != null;
    app.innerHTML = (fin && tv ? `<div class="card">${finaleHTML()}</div>` : "")
      + (fin && !tv ? `<button class="btn full" id="see-finale" style="margin-top:12px">🏆 Voir les résultats et les podiums</button>` : "")
      + (tv ? "" : `<div class="steps"><button data-board="live" class="${modes[0] === "live" ? "on" : ""}">${title.live}</button>
        <button data-board="avant" class="${modes[0] === "avant" ? "on" : ""}">${title.avant}</button></div>`)
      + `<div class="${tv ? "boards" : ""}">${boards.map((x) => `<div>${tv ? `<h2>${title[x.m]}</h2>` : ""}${x.html}</div>`).join("")}</div>
      <p class="muted">${modes[0] === "avant" && !tv ? "Avant l'émission : ton Top 15, tes ⭐ et ta 👑 choisis avant la fermeture de la manche 1. " : ""}Barème : 1 pt par demi-finaliste, 3 pts par finaliste, 10 pts pour la Miss France. Égalité départagée par la gagnante, puis le top 5.</p>
      <button class="btn ghost" id="tv">📺 Mode télé</button>`;
    // prénoms insérés en texte brut
    boards.forEach((x) => app.querySelectorAll(`.board[data-mode="${x.m}"] li b`).forEach((b, i) => (b.textContent = x.rows[i].prenom)));
    fillNames(app);
    if ($("#see-finale")) $("#see-finale").onclick = showFinale;
    app.querySelectorAll("[data-board]").forEach((x) => (x.onclick = () => { S.board = x.dataset.board; renderClassement(); }));
    $("#tv").onclick = () => {
      document.body.classList.add("tv");
      if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
      render();
    };
    if (document.body.classList.contains("tv")) {
      $("#tv").remove();
      const x = document.createElement("button");
      x.className = "btn ghost tvexit"; x.textContent = "✕";
      x.onclick = () => { document.body.classList.remove("tv"); if (document.fullscreenElement) document.exitFullscreen(); render(); };
      app.appendChild(x);
    }
  }

  // ---------- onglet Pronos ----------
  function renderPronos() {
    bar(null);
    const r = res(), o = openRound();
    let html = "";
    if (o) {
      html += `<div class="card"><b>Manche ${ROUND_NAME[o]} en cours.</b> Les pronos seront dévoilés à la fermeture.
        <div class="mini" id="who-played"></div></div>`;
    }
    for (const rr of [3, 2, 1]) {
      if (phase() < rr * 2) continue;
      const ref = rr === 1 ? r.top15 : rr === 2 ? r.top5 : r.winner != null ? [r.winner] : [];
      html += `<h2>${ROUND_NAME[rr]}</h2>`;
      for (const p of players()) {
        const ids = picksOf(p.id, rr);
        html += `<div class="card"><b class="pn" data-pid="${esc(p.id)}"></b>
          ${ids ? `<div class="mini">${ids.map((id) => `<span class="chip ${ref.length ? (ref.includes(id) ? "ok" : "ko") : ""}">${esc(byId[id].region)}</span>`).join("")}</div>`
                : `<div class="muted">Pas de prono</div>`}</div>`;
      }
    }
    if (phase() >= 2) {
      html += `<h2>🔮 Avant l'émission</h2>`;
      for (const p of players()) {
        const s5 = picksOf(p.id, 4), w = (picksOf(p.id, 5) || [])[0];
        const cls = (id, ref) => (ref.length ? (ref.includes(id) ? "ok" : "ko") : "");
        html += `<div class="card"><b class="pn" data-pid="${esc(p.id)}"></b>
          ${s5 ? `<div class="mini">${s5.map((id) => `<span class="chip ${cls(id, r.top5)}">${id === w ? "👑" : "⭐"} ${esc(byId[id].region)}</span>`).join("")}</div>`
               : `<div class="muted">Pas de prono d'avant-émission</div>`}</div>`;
      }
    }
    if (!html) html = `<p class="muted">Rien à voir pour l'instant.</p>`;
    app.innerHTML = html;
    app.querySelectorAll(".pn").forEach((b) => (b.textContent = pname(b.dataset.pid)));
    const wp = $("#who-played");
    if (wp) players().forEach((p) => {
      const s = document.createElement("span");
      s.className = "chip" + (submitted(p.id, o) ? " ok" : "");
      s.textContent = (submitted(p.id, o) ? "✓ " : "⏳ ") + p.prenom;
      wp.appendChild(s);
    });
  }

  // ---------- onglet Maître du jeu ----------
  function renderMJ() {
    if (!isMaster()) { S.tab = "jouer"; return render(); }
    const o = openRound(), c = closedRound(), done = phase() === 7;
    let html = "";
    if (o) {
      const n = players().filter((p) => submitted(p.id, o)).length;
      html += `<div class="card"><h3>Manche ${ROUND_NAME[o]} ouverte</h3>
        <p>${n} joueur(s) sur ${players().length} ont validé.</p>
        <p class="muted">Ferme les pronos quand l'annonce commence à la télé.</p>
        <button class="btn" id="mj-close">🔒 Fermer les pronos</button></div>`;
      bar(null);
    } else if (c || done) {
      const round = done ? 3 : c;
      const key = phase() + ":" + round;
      if (S.mjKey !== key) {
        S.mjKey = key;
        S.mj = new Set(round === 1 ? res().top15 : round === 2 ? res().top5 : res().winner != null ? [res().winner] : []);
        if (!done) S.mj = new Set();
      }
      html += `<div class="card"><h3>${done ? "Corriger la gagnante si besoin" : "Saisis le " + ROUND_NAME[round] + " officiel"}</h3>
        <p class="muted">Touche ${NEED[round] === 1 ? "la gagnante" : "les " + NEED[round] + " candidates annoncées"}, puis valide.</p>
        ${!done ? `<button class="btn ghost" id="mj-reopen">↩︎ Rouvrir la manche</button>` : ""}</div>`;
      html += gridHTML(S.mj, round === 1 ? null : allowed(round));
      const b = bar(`<span class="count">${S.mj.size} / ${NEED[round]}</span>
        <button class="btn" id="mj-go" ${S.mj.size === NEED[round] ? "" : "disabled"}>Valider les résultats</button>`);
      $("#mj-go", b).onclick = () => confirmBox(
        `<h3>Confirmer ${ROUND_NAME[round]} ?</h3><div class="mini">${[...S.mj].map((id) => `<span class="chip">${esc(byId[id].region)}</span>`).join("")}</div>
         <p class="muted">${round < 3 ? "La manche suivante s'ouvrira aussitôt." : "Le classement final s'affiche pour tous."}</p>`,
        "Valider", async () => {
          try {
            await api("mf_results", { p_token: S.token, p_ids: [...S.mj] }); toast("Résultats enregistrés ✓");
            S.tab = round === 3 ? "classement" : "jouer"; S.filter = ""; S.raw = ""; await refresh(); scrollTo(0, 0);
          }
          catch (e) { toast(e.message, true); }
        });
    }
    html += `<div class="card"><h3>Inviter</h3>
      <p class="muted">Le lien et le QR code préremplissent le code de partie : l'invité n'a plus qu'à taper son prénom et son code perso.</p>
      <div id="inv-need" class="row" hidden><input id="inv-code" inputmode="numeric" maxlength="4" placeholder="Code de partie" style="flex:1;width:auto">
        <button class="btn ghost" id="inv-ok">OK</button></div>
      <p><code id="mj-link" style="word-break:break-all"></code></p>
      <div class="row" id="inv-btns"><button class="btn" id="inv-share">📤 Partager</button><button class="btn ghost" id="inv-copy">📋 Copier le lien</button></div>
      <div id="qr" style="margin-top:12px"></div></div>
      <div class="card"><h3>Passer la main</h3>
      <select id="mj-who">${players().map((p) => `<option value="${esc(p.id)}"></option>`).join("")}</select>
      <button class="btn ghost" style="margin-top:10px" id="mj-give">Confier le rôle de maître du jeu</button></div>
      <div class="card"><h3>Code de partie</h3><div class="row"><input id="mj-code" inputmode="numeric" maxlength="4" placeholder="Nouveau code" style="flex:1;width:auto">
      <button class="btn ghost" id="mj-setcode">Changer</button></div></div>
      <div class="card"><h3>Remise à zéro</h3><p class="muted">Pour repartir de zéro après la partie test : efface tous les pronos et résultats.</p>
      <label class="row" style="margin:8px 0"><input type="checkbox" id="mj-drop" style="width:auto"> Effacer aussi les joueurs (sauf toi)</label>
      <button class="btn danger" id="mj-reset">Remettre à zéro</button></div>`;
    app.innerHTML = html;

    const showInvite = () => {
      const code = localStorage.getItem("mf_code") || "";
      const ok = /^[0-9]{4}$/.test(code);
      $("#inv-need").hidden = ok; $("#inv-btns").hidden = !ok;
      const link = location.origin + location.pathname + (ok ? "?code=" + code : "");
      $("#mj-link").textContent = ok ? link : "Indique le code de partie pour générer le lien d'invitation.";
      $("#qr").innerHTML = "";
      if (!ok) return;
      drawQR(link);
      $("#inv-copy").onclick = async () => {
        try { await navigator.clipboard.writeText(link); toast("Lien copié ✓"); } catch { toast("Copie impossible, sélectionne le lien à la main", true); }
      };
      $("#inv-share").onclick = async () => {
        const data = { title: "Pronos Miss France 2027", text: "Viens faire tes pronos pour Miss France 2027 👑", url: link };
        if (navigator.share) { try { await navigator.share(data); } catch { /* partage annulé */ } }
        else $("#inv-copy").click();
      };
      if (!navigator.share) $("#inv-share").hidden = true;
    };
    $("#inv-ok").onclick = () => {
      const v = $("#inv-code").value.trim();
      if (!/^[0-9]{4}$/.test(v)) return toast("Le code doit faire 4 chiffres", true);
      localStorage.setItem("mf_code", v); showInvite();
    };
    showInvite();
    app.querySelectorAll("#mj-who option").forEach((op, i) => (op.textContent = players()[i].prenom + (players()[i].id === S.st.me ? " (toi)" : "")));
    $("#mj-who").value = S.st.me;

    if ($("#mj-close")) $("#mj-close").onclick = () => confirmBox(`<h3>Fermer les pronos ?</h3><p>Plus personne ne pourra modifier ses choix pour cette manche.</p>`,
      "Fermer", async () => { try { await api("mf_close", { p_token: S.token }); S.raw = ""; await refresh(); } catch (e) { toast(e.message, true); } });
    if ($("#mj-reopen")) $("#mj-reopen").onclick = async () => { try { await api("mf_reopen", { p_token: S.token }); S.raw = ""; await refresh(); } catch (e) { toast(e.message, true); } };
    if (c || done) wireGrid((id) => {
      const round = done ? 3 : c, al = allowed(round);
      if (!al.includes(id)) return;
      if (NEED[round] === 1) S.mj = new Set([id]);
      else if (S.mj.has(id)) S.mj.delete(id);
      else if (S.mj.size < NEED[round]) S.mj.add(id);
      renderMJ();
    });
    $("#mj-give").onclick = () => {
      const pid = $("#mj-who").value;
      if (pid === S.st.me) return;
      confirmBox(`<h3>Confier le rôle à ${esc(pname(pid))} ?</h3><p class="muted">Tu ne verras plus cet onglet, sauf s'il ou elle te le rend.</p>`, "Confier",
        async () => { try { await api("mf_set_master", { p_token: S.token, p_player: pid }); S.tab = "jouer"; S.raw = ""; await refresh(); } catch (e) { toast(e.message, true); } });
    };
    $("#mj-setcode").onclick = async () => {
      try { await api("mf_set_code", { p_token: S.token, p_code: $("#mj-code").value.trim() }); toast("Code changé ✓"); localStorage.setItem("mf_code", $("#mj-code").value.trim()); $("#mj-code").value = ""; renderMJ(); }
      catch (e) { toast(e.message, true); }
    };
    $("#mj-reset").onclick = () => {
      const drop = $("#mj-drop").checked;
      confirmBox(`<h3>Tout remettre à zéro ?</h3><p>Tous les pronos et résultats seront effacés${drop ? ", ainsi que tous les joueurs sauf toi" : ""}. C'est définitif.</p>`,
        "Remettre à zéro", async () => {
          try { await api("mf_reset", { p_token: S.token, p_drop_players: drop }); S.draft = null; S.draftRound = null; S.mjKey = null; toast("Partie remise à zéro"); S.raw = ""; await refresh(); }
          catch (e) { toast(e.message, true); }
        }, true);
    };
  }

  // QR code généré dans le navigateur (bibliothèque chargée à la demande)
  function drawQR(text) {
    const box = $("#qr");
    box.dataset.text = text;
    const draw = () => {
      try {
        const q = window.qrcode(0, "M"); q.addData(text); q.make();
        const box = $("#qr"); if (!box) return;
        box.innerHTML = `<div style="background:#fff;display:inline-block;padding:10px;border-radius:10px">${q.createSvgTag(5, 0)}</div>`;
      } catch { /* QR indisponible */ }
    };
    if (window.qrcode) return draw();
    if (drawQR.loading) return;
    drawQR.loading = true;
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";
    s.onload = () => { const b = $("#qr"); if (b && b.dataset.text) { text = b.dataset.text; draw(); } };
    document.head.appendChild(s);
  }

  // ---------- confettis ----------
  function confetti() {
    const cv = $("#confetti"), ctx = cv.getContext("2d");
    cv.width = innerWidth; cv.height = innerHeight;
    const cols = ["#e7c26a", "#f6e3a8", "#ffffff", "#ff8fb1", "#8fd3ff"];
    const ps = Array.from({ length: 180 }, () => ({
      x: Math.random() * cv.width, y: -20 - Math.random() * cv.height, r: 4 + Math.random() * 6,
      vy: 2 + Math.random() * 3, vx: -1.5 + Math.random() * 3, a: Math.random() * 6, c: cols[(Math.random() * cols.length) | 0],
    }));
    const t0 = performance.now();
    (function step(t) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const p of ps) {
        p.y += p.vy; p.x += p.vx; p.a += 0.1;
        ctx.fillStyle = p.c; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
      }
      if (t - t0 < 5000) requestAnimationFrame(step); else ctx.clearRect(0, 0, cv.width, cv.height);
    })(t0);
  }
  const MEDAL = { 1: "🥇", 2: "🥈", 3: "🥉" };
  // podium : les 3 premiers rangs (ex æquo compris)
  function podiumHTML(mode) {
    const rows = scores(mode).filter((x) => x.rank <= 3);
    return `<ol class="podium">${rows.map((x) => `<li class="${x.id === S.st.me ? "me" : ""}"><span class="md">${MEDAL[x.rank]}</span>
      <b class="pp" data-pid="${esc(x.id)}"></b><span class="pts">${x.total} pts</span></li>`).join("")}</ol>`;
  }
  function fillNames(root) { root.querySelectorAll(".pp").forEach((b) => (b.textContent = pname(b.dataset.pid))); }

  function finaleHTML() {
    const w = byId[res().winner];
    const mine = picksOf(S.st.me, 3), early = picksOf(S.st.me, 5);
    const found = [mine && mine[0] === w.id ? "en direct" : "", early && early[0] === w.id ? "avant l'émission" : ""].filter(Boolean);
    return `<div class="finale">
      <div class="muted">Miss France 2027</div>
      <div class="fw">${photo(w, "")}</div>
      <h2 style="margin:8px 0 0">👑 ${esc(w.nom)}</h2><div class="muted">Miss ${esc(w.region)}</div>
      ${found.length ? `<p class="yay">🎉 Tu l'avais trouvée ${found.join(" et ")} !</p>` : ""}
      <div class="pods">
        <div><h3>🎬 Classement en direct</h3>${podiumHTML("live")}</div>
        <div><h3>🔮 Classement avant l'émission</h3>${podiumHTML("avant")}</div>
      </div></div>`;
  }

  function showFinale() {
    const m = $("#modal");
    m.innerHTML = `<div class="sheet"><button class="x" id="m-x" aria-label="Fermer">✕</button><div class="body">${finaleHTML()}
      <button class="btn full" id="f-board">Voir le classement complet</button></div></div>`;
    fillNames(m);
    m.hidden = false;
    const close = () => (m.hidden = true);
    $("#m-x").onclick = close;
    m.onclick = (e) => { if (e.target === m) close(); };
    $("#f-board").onclick = () => { S.tab = "classement"; close(); };
    confetti();
  }

  function maybeCelebrate() {
    const w = res().winner;
    if (w == null || phase() !== 7) return;
    const key = "mf_finale_" + w + "_" + S.st.me;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
    if (!document.body.classList.contains("tv")) showFinale(); else confetti();
  }

  // ---------- rendu général ----------
  function bannerText() {
    const o = openRound(), c = closedRound(), r = res();
    if (phase() === 7) return `👑 Miss France 2027 : <b>${esc(byId[r.winner].nom)}</b>, Miss ${esc(byId[r.winner].region)}`;
    if (o) {
      const done = submitted(S.st.me, o);
      if (o === 1) return `🎯 Avant l'émission : choisis ton <b>Top 15</b>, et si tu veux tes ⭐ 5 finalistes et ta 👑 Miss. ${done ? "✓ Enregistré, modifiable jusqu'à la fermeture." : ""}`;
      const prev = ` <button class="lnk" data-goto="pronos">👀 Pronos de la manche ${o - 1}</button>`;
      return `🎯 Manche ${o}/3 ouverte : choisis ${o === 3 ? "ta <b>Miss France</b>" : "ton <b>" + ROUND_NAME[o] + "</b>"}${o > 1 ? " parmi les qualifiées" : ""}. ${done ? "✓ Prono enregistré, modifiable jusqu'à la fermeture." : ""}${prev}`;
    }
    return `🔒 Manche ${c}/3 fermée : en attente des résultats officiels. <button class="lnk" data-goto="pronos">👀 Voir qui a choisi quoi</button>`;
  }

  function render() {
    if (!S.st) return;
    if (!S.st.exists) return renderSetup();
    if (!S.st.auth) return renderJoin();
    $("#tabs").hidden = false;
    $("#tab-mj").hidden = !isMaster();
    $("#who").innerHTML = "";
    const n = document.createElement("span"); n.textContent = pname(S.st.me) + (isMaster() ? " · 🎬 MJ" : "");
    const out = document.createElement("a"); out.href = "#"; out.textContent = "changer"; out.style.cssText = "color:var(--or);margin-left:8px";
    out.onclick = (e) => { e.preventDefault(); logout(); };
    $("#who").append(n, out);
    const bn = $("#banner"); bn.hidden = false; bn.innerHTML = bannerText();
    if (phase() === 7) bn.innerHTML += ` <button class="lnk" data-goto="finale">🏆 Résultats</button>`;
    bn.querySelectorAll("[data-goto]").forEach((x) => (x.onclick = () => {
      if (x.dataset.goto === "finale") return showFinale();
      S.tab = x.dataset.goto; S.filter = ""; render(); scrollTo(0, 0);
    }));
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
    const focused = document.activeElement && document.activeElement.id === "search" ? document.activeElement.selectionStart : null;
    const y = scrollY;
    ({ jouer: renderJouer, classement: renderClassement, pronos: renderPronos, mj: renderMJ })[S.tab]();
    if (focused !== null && $("#search")) { const s = $("#search"); s.focus({ preventScroll: true }); s.setSelectionRange(focused, focused); }
    scrollTo(0, y);
    maybeCelebrate();
  }

  async function refresh() {
    if (!configured()) {
      app.innerHTML = `<div class="card form"><h2>Configuration manquante</h2><p>Renseigne l'URL et la clé publique Supabase dans <code>config.js</code>.</p></div>`;
      return;
    }
    try {
      const st = await api("mf_state", { p_token: S.token });
      const raw = JSON.stringify(st);
      if (raw === S.raw) return; // rien de neuf : on ne redessine pas (garde le focus et le défilement)
      const prevPhase = S.st && S.st.phase;
      S.raw = raw; S.st = st;
      if (st.auth === false && S.token) { localStorage.removeItem("mf_token"); S.token = null; }
      if (prevPhase && st.phase !== prevPhase && st.phase % 2 === 1 && st.phase < 7) toast("🎯 Nouvelle manche ouverte !");
      if ($("#modal").hidden || !S.st.auth) render();
    } catch (e) {
      if (!S.st) app.innerHTML = `<div class="card form"><h2>Connexion impossible</h2><p class="muted"></p></div>`, ($("#app .muted").textContent = e.message);
    }
  }

  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; S.filter = ""; render(); scrollTo(0, 0); }));
  // la fenêtre de fiche fermée, on rattrape un éventuel rafraîchissement manqué
  new MutationObserver(() => { if ($("#modal").hidden && S.st) render(); }).observe($("#modal"), { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#modal").hidden = true; });
  setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  refresh();
})();
