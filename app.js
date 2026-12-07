"use strict";
(() => {
  const C = window.CANDIDATES;
  const byId = Object.fromEntries(C.map((c) => [c.id, c]));
  const NEED = { 1: 15, 2: 5, 3: 1 };
  const ROUND_NAME = { 1: "Top 15", 2: "Top 5", 3: "Miss France" };
  const BAREME = "1 pt par Miss du Top 15 trouvée, 3 pts par Miss du Top 5, 10 pts pour la Miss France. Égalité départagée par la Miss France, puis le Top 5.";
  const POLL_MS = 3000;
  const AUTOSAVE_MS = 1200;

  const S = {
    token: localStorage.getItem("mf_token") || null,
    st: null, raw: "", tab: "jouer", filter: "", showOut: false,
    draft: null, draftRound: null, star: new Set(), crown: null, step: 1, // pronos en cours
    mj: new Set(), mjKey: null, fix: null,                                // résultats en cours de saisie
    saving: false, saveTimer: null,
  };

  const $ = (s, el = document) => el.querySelector(s);
  const app = $("#app");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const first = (c) => c.nom.split(" ")[0];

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
    if (!r.ok) {
      if (r.status === 404 && fn === "mf_fix_results") throw new Error("Mise à jour de la base à faire : colle migration-correction-resultats.sql dans Supabase.");
      throw new Error((data && data.message) || "Erreur réseau (" + r.status + ")");
    }
    return data;
  }

  function toast(msg, bad) {
    const t = $("#toast");
    t.textContent = msg; t.className = "toast" + (bad ? " bad" : ""); t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), bad ? 4000 : 2600);
  }

  // bouton occupé pendant un appel : pas de double envoi
  async function busy(btn, fn, label = "Enregistrement…") {
    if (!btn || btn.dataset.busy) return;
    const txt = btn.innerHTML;
    btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = label;
    try { await fn(); }
    catch (e) { toast(e.message, true); }
    finally { if (btn.isConnected) { delete btn.dataset.busy; btn.disabled = false; btn.innerHTML = txt; } }
  }

  // ---------- état dérivé ----------
  const phase = () => S.st.phase;
  const openRound = () => (phase() % 2 === 1 && phase() < 7 ? (phase() + 1) / 2 : null);
  const closedRound = () => (phase() % 2 === 0 ? phase() / 2 : null);
  const isMaster = () => String(S.st.master_id) === String(S.st.me);
  const isMe = (id) => String(id) === String(S.st.me);
  const players = () => S.st.players;
  const pname = (id) => (players().find((p) => String(p.id) === String(id)) || {}).prenom || "?";
  const picksOf = (pid, round) => { const p = S.st.picks.find((x) => String(x.player) === String(pid) && x.round === round); return p ? p.ids : null; };
  const submitted = (pid, round) => S.st.submitted.some((x) => String(x.player) === String(pid) && x.round === round);
  const res = () => S.st.results;
  const allowed = (round) => (round === 1 ? C.map((c) => c.id) : round === 2 ? res().top15 : res().top5);
  const sameSet = (arr, set) => !!arr && arr.length === set.size && arr.every((x) => set.has(x));
  const isTV = () => document.body.classList.contains("tv");

  // mode "live" : manches 1, 2, 3 ; mode "avant" (paris d'avance) : top 15 de la manche 1 + ⭐ (4) + 👑 (5)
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

  // ---------- brouillons gardés sur le téléphone ----------
  const draftKey = (r) => `mf_draft_${S.st.me}_${r}`;
  function saveDraftLocal(r) {
    const v = r === 1 ? { d: [...S.draft], s: [...S.star], c: S.crown } : { d: [...S.draft] };
    try { localStorage.setItem(draftKey(r), JSON.stringify(v)); } catch { /* stockage plein */ }
  }
  function loadDraftLocal(r) { try { return JSON.parse(localStorage.getItem(draftKey(r)) || "null"); } catch { return null; } }
  const clearDraftLocal = (r) => localStorage.removeItem(draftKey(r));

  // ---------- éléments communs ----------
  // photo avec initiales en fond : si l'image ne charge pas, les initiales restent visibles
  function photo(c, cls = "") {
    const ini = c.nom.split(/[\s-]/).map((w) => w[0]).join("").slice(0, 2);
    return `<span class="phw ${cls}"><span class="ini" aria-hidden="true">${esc(ini)}</span><img src="${esc(c.photo)}" alt="Photo de ${esc(c.nom)}" loading="lazy" referrerpolicy="no-referrer"></span>`;
  }
  document.addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.closest(".phw")) e.target.hidden = true; }, true);

  function tagFor(id) {
    const r = res();
    if (r.winner === id) return "👑 Miss France";
    if (r.top5.includes(id)) return "Top 5";
    if (r.top15.includes(id)) return "Top 15";
    return "";
  }

  function card(c, { selected, out, mark = "", hideTag = "", win = false }) {
    const tag = tagFor(c.id);
    const showTag = tag && tag !== hideTag;
    return `<div class="cell${win ? " win" : ""}${out ? " out" : ""}">
      <button class="miss${selected ? " sel" : ""}" data-id="${c.id}" aria-pressed="${selected ? "true" : "false"}">
        ${photo(c, "ph")}
        ${mark ? `<span class="mark" aria-label="${mark === "👑" ? "Ta Miss" : "Ton Top 5"}">${mark}</span>` : ""}
        <span class="cap">${showTag ? `<span class="tag">${esc(tag)}</span>` : ""}<span class="reg">${esc(c.region)}</span><span class="nm">${esc(c.nom)}</span></span>
      </button>
      <button class="info" data-info="${c.id}" aria-label="Fiche de ${esc(c.nom)}"><span aria-hidden="true">i</span></button>
    </div>`;
  }

  // grille : candidates autorisées d'abord, éliminées repliées
  function gridHTML(selectedSet, allowedIds, { markOf = () => "", hideTag = "", order = null } = {}) {
    const f = S.filter.trim().toLowerCase();
    const options = allowedIds ? allowedIds.length : C.length;
    const withSearch = options > 15;
    let list = order ? order.map((id) => byId[id]) : C;
    if (withSearch && f) list = list.filter((c) => (c.nom + " " + c.region + " " + c.ville).toLowerCase().includes(f));
    const ok = allowedIds ? list.filter((c) => allowedIds.includes(c.id)) : list;
    const out = allowedIds ? list.filter((c) => !allowedIds.includes(c.id)) : [];
    const big = allowedIds && allowedIds.length <= 5;
    const winId = phase() === 7 ? res().winner : null;
    return `${withSearch ? `<div class="toolbar"><input id="search" type="search" aria-label="Rechercher" placeholder="Rechercher une Miss ou une région" value="${esc(S.filter)}"></div>` : ""}
      ${ok.length ? `<div class="grid${big ? " big" : ""}">${ok.map((c) => card(c, { selected: selectedSet.has(c.id), mark: markOf(c.id), hideTag, win: c.id === winId && !!order })).join("")}</div>`
        : `<p class="empty">Aucune Miss pour « ${esc(S.filter)} ». <button class="lnk" id="clear-search">Effacer la recherche</button></p>`}
      ${out.length ? `<button class="lnk outtoggle" id="out-toggle">${S.showOut ? "Masquer les éliminées" : `Voir les éliminées (${out.length})`}</button>
        ${S.showOut ? `<div class="grid">${out.map((c) => card(c, { selected: false, out: true, mark: markOf(c.id) })).join("")}</div>` : ""}` : ""}`;
  }

  // ---------- fenêtres (dialogue accessible) ----------
  let lastFocus = null;
  function openModal(html, label) {
    const m = $("#modal");
    lastFocus = document.activeElement;
    m.innerHTML = html;
    m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", label);
    m.hidden = false;
    m.onclick = (e) => { if (e.target === m) closeModal(); };
    const f = m.querySelector("[data-autofocus]") || m.querySelector("button");
    if (f) f.focus({ preventScroll: true });
    return m;
  }
  function closeModal() {
    const m = $("#modal");
    if (m.hidden) return;
    m.hidden = true;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  }
  document.addEventListener("keydown", (e) => {
    const m = $("#modal");
    if (e.key === "Escape") { if (!m.hidden) closeModal(); else if (isTV()) exitTV(); return; }
    if (e.key === "Tab" && !m.hidden) { // focus gardé dans la fenêtre
      const els = [...m.querySelectorAll("button, a[href], input, select")].filter((x) => !x.disabled && x.offsetParent);
      if (!els.length) return;
      const a = els[0], z = els[els.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });

  function showFiche(id, actionLabel, onAction) {
    const c = byId[id];
    const pics = [c.photo, ...(c.extra || [])];
    const more = "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(`Miss ${c.region} 2027 ${c.nom}`);
    const m = openModal(`<div class="sheet">
      <button class="x" id="m-x" aria-label="Fermer">✕</button>
      <div class="gal">${pics.map((u) => photo({ ...c, photo: u })).join("")}</div>
      ${pics.length > 1 ? `<div class="muted" style="text-align:center;margin-top:6px">← glisse pour voir les ${pics.length} photos →</div>` : ""}
      <div class="body">
        <div class="kick">Miss ${esc(c.region)}</div>
        <h2 style="margin-top:2px">${esc(c.nom)}</h2>
        <dl>
          <dt>Âge</dt><dd>${esc(c.age)} ans</dd>
          <dt>Taille</dt><dd>${esc(c.taille)}</dd>
          <dt>Ville</dt><dd>${esc(c.ville)}</dd>
          ${c.metier ? `<dt>Métier</dt><dd>${esc(c.metier)}</dd>` : ""}
          ${tagFor(c.id) ? `<dt>Résultat</dt><dd>${esc(tagFor(c.id))}</dd>` : ""}
        </dl>
        <p><a class="morepics" href="${esc(more)}" target="_blank" rel="noopener">📸 Plus de photos de ${esc(first(c))}</a></p>
        <div class="row">
          ${actionLabel ? `<button class="btn" id="m-act" data-autofocus>${esc(actionLabel)}</button>` : ""}
          <button class="btn ghost" id="m-close">Fermer</button>
        </div>
      </div></div>`, "Fiche de " + c.nom);
    $("#m-close", m).onclick = closeModal;
    $("#m-x", m).onclick = closeModal;
    if (actionLabel) $("#m-act", m).onclick = () => { closeModal(); onAction(); };
  }

  function confirmBox(html, okLabel, onOk, danger) {
    const m = openModal(`<div class="sheet"><div class="body">${html}
      <div class="row" style="margin-top:14px"><button class="btn ${danger ? "danger" : ""}" id="c-ok">${esc(okLabel)}</button>
      <button class="btn ghost" id="c-no" ${danger ? "data-autofocus" : ""}>Annuler</button></div></div></div>`, okLabel);
    $("#c-no", m).onclick = closeModal;
    $("#c-ok", m).onclick = (e) => busy(e.currentTarget, async () => { await onOk(); closeModal(); }, "Un instant…");
  }

  function bar(html) {
    let b = $("#bar");
    if (!html) { if (b) b.remove(); document.body.classList.remove("has-bar"); return; }
    if (!b) { b = document.createElement("div"); b.id = "bar"; b.className = "bar"; document.body.appendChild(b); }
    b.innerHTML = html; document.body.classList.add("has-bar");
    return b;
  }

  // ---------- écrans de connexion ----------
  function connectForm(btn, fn) {
    busy(btn, async () => {
      try { await fn(); }
      catch (e) {
        $("#f-err").textContent = e.message;
        const field = /prénom/i.test(e.message) ? "#f-prenom" : /code perso|pin/i.test(e.message) ? "#f-pin" : /partie/i.test(e.message) ? "#f-code" : null;
        if (field && $(field)) $(field).focus();
      }
    }, "Connexion…");
  }

  function renderSetup() {
    $("#tabs").hidden = true; $("#banner").hidden = true; bar(null);
    app.innerHTML = `<div class="form card">
      <h2>Créer la partie</h2>
      <p class="muted">Aucune partie n'existe encore. Tu en deviens le maître du jeu.</p>
      <label for="f-prenom">Ton prénom</label><input id="f-prenom" maxlength="30" autocomplete="given-name">
      <label for="f-pin">Ton code perso (4 chiffres, pour te reconnecter)</label><input id="f-pin" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <label for="f-code">Code de la partie (4 chiffres, à donner aux invités)</label><input id="f-code" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <button class="btn full" id="f-go">Créer la partie</button>
      <div class="err" id="f-err" role="alert"></div></div>`;
    $("#f-go").onclick = (e) => connectForm(e.currentTarget, async () => {
      const r = await api("mf_create_game", { p_code: $("#f-code").value.trim(), p_prenom: $("#f-prenom").value, p_pin: $("#f-pin").value.trim() });
      localStorage.setItem("mf_code", $("#f-code").value.trim());
      login(r.token, $("#f-pin").value.trim());
    });
  }

  function renderJoin() {
    $("#tabs").hidden = true; $("#banner").hidden = true; bar(null);
    const code = new URLSearchParams(location.search).get("code") || "";
    app.innerHTML = `<div class="form card">
      <h2>Rejoindre la soirée 👑</h2>
      <p class="muted">Déjà inscrit ? Mets le même prénom et le même code perso pour retrouver tes pronos.</p>
      <label for="f-code">Code de la partie</label><input id="f-code" inputmode="numeric" maxlength="4" pattern="[0-9]*" value="${esc(code)}">
      <label for="f-prenom">Ton prénom</label><input id="f-prenom" maxlength="30" autocomplete="given-name">
      <label for="f-pin">Ton code perso (4 chiffres, à retenir)</label><input id="f-pin" inputmode="numeric" maxlength="4" pattern="[0-9]*">
      <button class="btn full" id="f-go">C'est parti</button>
      <div class="err" id="f-err" role="alert"></div></div>`;
    if (code) $("#f-prenom").focus();
    $("#f-go").onclick = (e) => connectForm(e.currentTarget, async () => {
      const r = await api("mf_join", { p_code: $("#f-code").value.trim(), p_prenom: $("#f-prenom").value, p_pin: $("#f-pin").value.trim() });
      localStorage.setItem("mf_code", $("#f-code").value.trim());
      history.replaceState(null, "", location.pathname);
      login(r.token, $("#f-pin").value.trim());
    });
  }

  function login(token, pin) {
    S.token = token; localStorage.setItem("mf_token", token);
    if (pin) localStorage.setItem("mf_pin", pin);
    S.raw = ""; S.draft = null; S.draftRound = null; S.tab = "jouer";
    refresh();
  }
  function logout() {
    localStorage.removeItem("mf_token"); S.token = null; S.st = null; S.raw = "";
    $("#who").textContent = ""; refresh();
  }
  function askLogout() {
    const pin = localStorage.getItem("mf_pin");
    confirmBox(`<h3>Se déconnecter ?</h3>
      <p>Pour revenir, il te faudra ton prénom <b>${esc(pname(S.st.me))}</b> et ton code perso${pin ? ` : <b class="pin">${esc(pin)}</b>` : ""}.</p>
      <p class="muted">Tes pronos restent enregistrés.</p>`, "Se déconnecter", async () => logout());
  }

  // ---------- enregistrement des pronos (bouton ou automatique) ----------
  function needsSave(r) {
    if (r === 1) {
      const m15 = picksOf(S.st.me, 1), m5 = picksOf(S.st.me, 4) || [], mW = (picksOf(S.st.me, 5) || [])[0] ?? null;
      return !(sameSet(m15, S.draft) && sameSet(m5, S.star) && mW === S.crown);
    }
    return !sameSet(picksOf(S.st.me, r), S.draft);
  }
  const earlyOk = () => (S.star.size === 0 || S.star.size === 5) && (S.crown == null || S.star.size === 5);
  const complete = (r) => (r === 1 ? S.draft.size === 15 && earlyOk() : S.draft.size === NEED[r]);

  async function saveRound(r) {
    S.saving = true; updateBar();
    try {
      if (r === 1) {
        const m15 = picksOf(S.st.me, 1);
        if (!sameSet(m15, S.draft)) await api("mf_submit", { p_token: S.token, p_round: 1, p_ids: [...S.draft] });
        await api("mf_submit_early", { p_token: S.token, p_top5: [...S.star], p_winner: S.crown });
      } else await api("mf_submit", { p_token: S.token, p_round: r, p_ids: [...S.draft] });
      clearDraftLocal(r);
      S.raw = ""; await refresh(true);
    } finally { S.saving = false; updateBar(); }
  }

  // après chaque choix : brouillon gardé sur le téléphone, et envoi automatique dès que le prono est complet
  function afterTap(r) {
    saveDraftLocal(r);
    clearTimeout(S.saveTimer);
    if (complete(r) && needsSave(r)) {
      S.saveTimer = setTimeout(() => { if (openRound() === r && complete(r) && needsSave(r)) saveRound(r).catch((e) => toast(e.message, true)); }, AUTOSAVE_MS);
    }
    renderJouer();
  }

  function statusText(r) {
    if (S.saving) return "Enregistrement…";
    const missing = (r === 1 ? 15 : NEED[r]) - S.draft.size;
    if (!needsSave(r)) return "✓ Enregistré, modifiable jusqu'à la fermeture";
    if (missing > 0) return `Pas encore validé · il en manque ${missing}`;
    if (r === 1 && !earlyOk()) return "Bonus : 5 ⭐ ou aucune";
    return "Pas encore validé";
  }
  // met à jour la barre sans redessiner la grille
  function updateBar() {
    const st = $("#bar .status"); const o = S.st && openRound();
    if (st && o) st.textContent = statusText(o);
  }

  // ---------- onglet Jouer ----------
  function initDraft(r) {
    if (S.draftRound === r && S.draft) return;
    S.draftRound = r; S.step = 1; S.showOut = false;
    const local = loadDraftLocal(r);
    S.draft = new Set(local ? local.d : picksOf(S.st.me, r) || []);
    if (r === 1) {
      S.star = new Set(local ? local.s : picksOf(S.st.me, 4) || []);
      S.crown = local ? local.c : (picksOf(S.st.me, 5) || [])[0] ?? null;
    }
  }

  function introCard() {
    const key = "mf_intro_" + S.st.me;
    if (localStorage.getItem(key)) return "";
    const o = openRound(), late = (o && o > 1) || (!o && phase() > 1 && !picksOf(S.st.me, 1));
    const at = o || closedRound() || 3;
    return `<div class="card intro" id="intro"><h3>Comment ça marche</h3>
      <p>Trois manches qui suivent l'émission : le <b>Top 15</b> (1 pt par Miss trouvée), le <b>Top 5</b> (3 pts chacune) et la <b>Miss France</b> (10 pts). Tes choix restent cachés jusqu'à la fermeture de chaque manche.</p>
      ${late && phase() < 7 ? `<p class="hl">Tu arrives en manche ${at}/3 : la manche 1 est passée, mais tu peux encore marquer jusqu'à ${at <= 2 ? "25" : "10"} pts avec ${at <= 2 ? "le Top 5 et la Miss France" : "la Miss France"}.</p>` : ""}
      <button class="btn ghost" id="intro-ok">Compris</button></div>`;
  }
  function wireIntro() {
    const b = $("#intro-ok");
    if (b) b.onclick = () => { localStorage.setItem("mf_intro_" + S.st.me, "1"); $("#intro").remove(); };
  }

  function renderRound1() {
    initDraft(1);
    const saved15 = picksOf(S.st.me, 1);
    if (!saved15 && S.step > 1) S.step = 1;
    const step = S.step;
    const markOf = (id) => (S.crown === id ? "👑" : S.star.has(id) ? "⭐" : "");
    const sel = step === 1 ? S.draft : step === 2 ? S.star : new Set(S.crown != null ? [S.crown] : []);
    const al = step === 1 ? null : step === 2 ? [...S.draft] : [...S.star];
    const steps = [["1", "Mon Top 15"], ["2", "Bonus ⭐ Top 5"], ["3", "Bonus 👑 Miss"]];
    const hint = step === 1 ? "Choisis ton Top 15 : 1 pt par Miss qui y sera vraiment."
      : step === 2 ? "Bonus facultatif, compté dans le classement « Paris d'avance » : parie dès maintenant sur 5 de tes 15."
      : "Bonus facultatif : parmi tes 5, ta Miss France.";
    app.innerHTML = introCard()
      + (saved15 ? `<div class="steps" role="tablist">${steps.map(([n, t]) => `<button data-step="${n}" role="tab" aria-selected="${+n === step}" class="${+n === step ? "on" : ""}" ${n === "3" && S.star.size !== 5 ? "disabled" : ""}>${t}</button>`).join("")}</div>` : "")
      + `<p class="hint">${hint}</p>` + gridHTML(sel, al, { markOf });
    wireIntro();
    const count = step === 1 ? `${S.draft.size} / 15` : step === 2 ? `⭐ ${S.star.size} / 5` : `👑 ${S.crown != null ? 1 : 0} / 1`;
    const dirty = needsSave(1);
    const ready = complete(1);
    const next = !dirty && step === 1 ? 2 : !dirty && step === 2 && S.star.size === 5 ? 3 : null;
    const label = dirty ? "Valider" : next ? "Bonus →" : "Valider";
    const b = bar(`<span class="count">${count}</span><span class="status">${statusText(1)}</span>
      <button class="btn" id="b-go" ${(dirty && ready) || next ? "" : "disabled"}>${label}</button>`);
    $("#b-go", b).onclick = (e) => {
      if (!dirty && next) { S.step = next; S.filter = ""; renderJouer(); scrollTo(0, 0); return; }
      clearTimeout(S.saveTimer);
      busy(e.currentTarget, async () => {
        await saveRound(1);
        if (step === 1) { S.step = 2; S.filter = ""; toast("Top 15 enregistré ✓ Bonus facultatif : ⭐ 5 finalistes"); }
        else if (step === 2 && S.star.size === 5) { S.step = 3; toast("Bonus enregistré ✓ Et ta 👑 Miss ?"); }
        else toast("Prono enregistré ✓");
        renderJouer(); scrollTo(0, 0);
      });
    };
    app.querySelectorAll(".steps button").forEach((x) => (x.onclick = () => { S.step = +x.dataset.step; S.filter = ""; renderJouer(); scrollTo(0, 0); }));
    const tap = (id) => {
      if (step === 1) {
        if (S.draft.has(id)) { S.draft.delete(id); S.star.delete(id); if (S.crown === id) S.crown = null; }
        else if (S.draft.size >= 15) return toast("Déjà 15 choisies : retire-en une d'abord.", true);
        else S.draft.add(id);
      } else if (step === 2) {
        if (S.star.has(id)) { S.star.delete(id); if (S.crown === id) S.crown = null; }
        else if (S.star.size >= 5) return toast("Déjà 5 ⭐ : retire-en une d'abord.", true);
        else S.star.add(id);
      } else S.crown = S.crown === id ? null : id;
      afterTap(1);
    };
    const actionFor = (id) => {
      if (!al || al.includes(id)) return [sel.has(id) ? "Retirer" : "Choisir", () => tap(id)];
      return [];
    };
    wireGrid((id) => (al && !al.includes(id) ? showFiche(id) : tap(id)), actionFor);
  }

  function renderJouer() {
    const r = openRound();
    if (r === 1) return renderRound1();
    if (r) {
      initDraft(r);
      const need = NEED[r], al = allowed(r);
      app.innerHTML = introCard() + `<p class="hint">${r === 2 ? "Choisis 5 Miss parmi le Top 15 : 3 pts chacune." : "Choisis ta Miss France parmi le Top 5 : 10 pts."}</p>`
        + gridHTML(S.draft, al, { hideTag: ROUND_NAME[r - 1] });
      wireIntro();
      const dirty = needsSave(r);
      const b = bar(`<span class="count">${S.draft.size} / ${need}</span><span class="status">${statusText(r)}</span>
        <button class="btn" id="b-go" ${S.draft.size === need && dirty ? "" : "disabled"}>Valider</button>`);
      $("#b-go", b).onclick = (e) => { clearTimeout(S.saveTimer); busy(e.currentTarget, async () => { await saveRound(r); toast("Prono enregistré ✓"); }); };
      const tap = (id) => {
        if (need === 1) S.draft = new Set(S.draft.has(id) ? [] : [id]);
        else if (S.draft.has(id)) S.draft.delete(id);
        else if (S.draft.size >= need) return toast(`Déjà ${need} choisies : retire-en une d'abord.`, true);
        else S.draft.add(id);
        afterTap(r);
      };
      wireGrid((id) => (al.includes(id) ? tap(id) : showFiche(id)),
        (id) => (al.includes(id) ? [S.draft.has(id) ? "Retirer" : "Choisir", () => tap(id)] : []));
    } else {
      bar(null);
      const rr = res();
      const st5 = picksOf(S.st.me, 4) || [], stW = (picksOf(S.st.me, 5) || [])[0];
      const markOf = (id) => (id === stW ? "👑" : st5.includes(id) ? "⭐" : "");
      if (phase() === 7) {
        // fin : la gagnante en tête, puis le Top 5, le Top 15 et les autres
        const order = [rr.winner, ...rr.top5.filter((x) => x !== rr.winner), ...rr.top15.filter((x) => !rr.top5.includes(x)), ...C.map((c) => c.id).filter((x) => !rr.top15.includes(x))];
        const mine = new Set(picksOf(S.st.me, 3) || []);
        app.innerHTML = gridHTML(mine, null, { markOf, order });
      } else {
        const last = closedRound();
        const mine = new Set(picksOf(S.st.me, last) || []);
        app.innerHTML = `<p class="hint">Manche fermée. Tes choix sont encadrés ; les résultats arrivent dès que le maître du jeu les saisit.</p>` + gridHTML(mine, null, { markOf });
      }
      wireGrid((id) => showFiche(id));
    }
  }

  function wireGrid(onTap, actionFor) {
    const s = $("#search");
    if (s) s.oninput = () => { S.filter = s.value; const pos = s.selectionStart; render(); const s2 = $("#search"); if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); } };
    const cs = $("#clear-search");
    if (cs) cs.onclick = () => { S.filter = ""; render(); };
    const ot = $("#out-toggle");
    if (ot) ot.onclick = () => { S.showOut = !S.showOut; render(); };
    app.querySelectorAll(".cell").forEach((cell) => {
      const btn = cell.querySelector(".miss"), id = +btn.dataset.id;
      btn.onclick = () => onTap(id);
      cell.querySelector(".info").onclick = () => { const a = actionFor ? actionFor(id) : []; showFiche(id, a[0], a[1]); };
    });
  }

  // ---------- onglet Classement ----------
  function whoPlayedHTML(round) {
    return `<div class="mini who-played">${players().map((p) => `<span class="chip ${submitted(p.id, round) ? "ok" : ""}">${submitted(p.id, round) ? "✓" : "⏳"} <b class="pn" data-pid="${esc(p.id)}"></b></span>`).join("")}</div>`;
  }

  function renderClassement() {
    bar(null);
    const r = res(), o = openRound(), tv = isTV();
    const noPoints = !r.top15.length;
    const boardHTML = (mode) => {
      const rows = scores(mode);
      return `<ol class="board" data-mode="${mode}">${rows.map((x) => `<li class="${isMe(x.id) && !tv ? "me" : ""}">
        <span class="rk">${x.rank}</span>
        <span class="pl"><b class="pn" data-pid="${esc(x.id)}"></b>${mode === "live" && o ? (submitted(x.id, o) ? ' <span class="muted">✓ a joué</span>' : ' <span class="muted">⏳</span>') : ""}
          ${mode === "avant" && !submitted(x.id, 4) ? ' <span class="muted">sans bonus</span>' : ""}
          <span class="det">Top 15 : ${r.top15.length ? x.h1 + "/15" : "–"} · Top 5 : ${r.top5.length ? x.h2 + "/5" : "–"} · Miss : ${r.winner != null ? (x.w ? "✓" : "✗") : "–"}</span></span>
        <span class="pts">${x.total}<small> pt${x.total > 1 ? "s" : ""}</small></span></li>`).join("")}</ol>`;
    };
    const title = { live: "🎬 En direct", avant: "🔮 Paris d'avance" };
    const fin = phase() === 7 && r.winner != null;
    let html = "";
    if (tv) {
      const waitRound = o || 1;
      if (noPoints) {
        html = `<div class="tvwait"><h1>Pronos Miss France 2027</h1><p class="kick">Manche ${waitRound}/3 · ${ROUND_NAME[waitRound]}</p>${whoPlayedHTML(waitRound)}<p class="muted">${BAREME}</p></div>`;
      } else {
        html = `<div class="boards${fin ? " fin" : ""}">${fin ? `<div class="finale-col">${finaleHTML(true)}</div>` : ""}
          ${["live", "avant"].map((m) => `<div><h2>${title[m]}</h2>${boardHTML(m)}</div>`).join("")}</div>`;
      }
    } else {
      const mode = S.board || "live";
      html = (fin ? `<button class="btn full" id="see-finale" style="margin-top:12px">🏆 Voir les résultats et les podiums</button>` : "")
        + `<div class="steps" role="tablist">${["live", "avant"].map((m) => `<button data-board="${m}" role="tab" aria-selected="${m === mode}" class="${m === mode ? "on" : ""}">${title[m]}</button>`).join("")}</div>`
        + (noPoints
          ? `<div class="card"><h3>Pas encore de points</h3><p class="muted">Les points arrivent dès que le maître du jeu saisit le Top 15 officiel.</p>${o ? `<p>Qui a joué la manche ${ROUND_NAME[o]} :</p>${whoPlayedHTML(o)}` : ""}</div>`
          : boardHTML(mode))
        + `<p class="muted">${mode === "avant" ? "Paris d'avance : ton Top 15 et tes bonus ⭐ et 👑, choisis avant la fermeture de la manche 1. " : ""}Barème : ${BAREME}</p>
        <button class="btn ghost" id="tv">📺 Mode télé</button>`;
    }
    app.innerHTML = html;
    fillNames(app);
    if ($("#see-finale")) $("#see-finale").onclick = showFinale;
    app.querySelectorAll("[data-board]").forEach((x) => (x.onclick = () => { S.board = x.dataset.board; renderClassement(); }));
    if ($("#tv")) $("#tv").onclick = enterTV;
    if (tv) {
      const x = document.createElement("button");
      x.className = "tvexit"; x.textContent = "✕"; x.setAttribute("aria-label", "Quitter le mode télé");
      x.onclick = exitTV;
      app.appendChild(x);
    }
  }
  function enterTV() {
    document.body.classList.add("tv");
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    render(); scrollTo(0, 0);
  }
  function exitTV() {
    document.body.classList.remove("tv");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    render();
  }
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && isTV()) exitTV(); });

  // ---------- onglet Pronos ----------
  function renderPronos() {
    bar(null);
    const r = res(), o = openRound();
    const rank = Object.fromEntries(scores("live").map((x, i) => [String(x.id), i]));
    const ordered = [...players()].sort((a, b) => (isMe(b.id) - isMe(a.id)) || rank[String(a.id)] - rank[String(b.id)]);
    const chip = (id, ref, prefix = "") => `<span class="chip ${ref.length ? (ref.includes(id) ? "ok" : "ko") : ""}">${prefix}${esc(first(byId[id]))} <small>${esc(byId[id].region)}</small></span>`;
    const block = (p, ids, ref, total, extra = "") => {
      const hits = ref.length && ids ? ids.filter((x) => ref.includes(x)).length : null;
      const sum = !ids ? "pas de prono" : hits != null ? `${hits}/${total} trouvée${hits > 1 ? "s" : ""}` : `${ids.length} choix`;
      return `<details class="pcard" ${isMe(p.id) ? "open" : ""}><summary><b class="pn" data-pid="${esc(p.id)}"></b>${isMe(p.id) ? " (toi)" : ""}<span class="sum">${sum}</span></summary>
        ${ids ? `<div class="mini">${extra || ids.map((id) => chip(id, ref)).join("")}</div>` : ""}</details>`;
    };
    let html = "";
    if (o) html += `<div class="card"><b>Manche ${ROUND_NAME[o]} en cours.</b> Les pronos seront dévoilés à la fermeture.${whoPlayedHTML(o)}</div>`;
    for (const rr of [3, 2, 1]) {
      if (phase() < rr * 2) continue;
      const ref = rr === 1 ? r.top15 : rr === 2 ? r.top5 : r.winner != null ? [r.winner] : [];
      html += `<h2>${ROUND_NAME[rr]}</h2>` + ordered.map((p) => block(p, picksOf(p.id, rr), ref, NEED[rr])).join("");
    }
    if (phase() >= 2) {
      html += `<h2>🔮 Paris d'avance</h2>`;
      html += ordered.map((p) => {
        const s5 = picksOf(p.id, 4), w = (picksOf(p.id, 5) || [])[0];
        return block(p, s5, r.top5, 5, s5 ? s5.map((id) => chip(id, r.top5, id === w ? "👑 " : "⭐ ")).join("") : "");
      }).join("");
    }
    if (!html) html = `<p class="empty">Rien à voir pour l'instant.</p>`;
    app.innerHTML = html;
    fillNames(app);
  }

  // ---------- onglet Maître du jeu ----------
  function resultEntryHTML(round, title, help) {
    return `<div class="card"><h3>${title}</h3><p class="muted">${help}</p>
      <div class="picked" aria-live="polite">${S.mj.size ? [...S.mj].map((id, i) => `<button class="chip pick" data-unpick="${id}" aria-label="Retirer ${esc(byId[id].nom)}">${round > 1 || S.mj.size > 1 ? `<i>${i + 1}</i> ` : ""}${esc(first(byId[id]))} <small>${esc(byId[id].region)}</small> ✕</button>`).join("") : `<span class="muted">Aucune Miss cochée.</span>`}</div></div>`
      + gridHTML(S.mj, round === 1 ? null : round === 2 ? res().top15 : res().top5, { hideTag: round > 1 ? ROUND_NAME[round - 1] : "" });
  }

  function renderMJ() {
    if (!isMaster()) { S.tab = "jouer"; return render(); }
    const o = openRound(), c = closedRound(), done = phase() === 7;
    let html = "";
    let entry = null; // { round, rpc }
    if (S.fix) {
      const round = S.fix, key = "fix:" + round;
      if (S.mjKey !== key) { S.mjKey = key; S.mj = new Set(round === 1 ? res().top15 : res().top5); S.showOut = false; }
      html += `<div class="card"><button class="btn ghost" id="fix-cancel">← Annuler la correction</button></div>`
        + resultEntryHTML(round, `Corriger le ${ROUND_NAME[round]}`, `Retire la Miss en trop, coche la bonne, puis enregistre. Les points sont recalculés pour tout le monde.`);
      entry = { round, label: "Enregistrer la correction" };
    } else if (o) {
      const missing = players().filter((p) => !submitted(p.id, o));
      html += `<div class="card"><h3>Manche ${ROUND_NAME[o]} ouverte</h3>
        <p>${players().length - missing.length} joueur(s) sur ${players().length} ont validé.</p>
        ${missing.length ? `<p class="muted">Pas encore validé : <span id="mj-missing"></span></p>` : ""}
        <p class="muted">Ferme les pronos quand l'annonce commence à la télé.</p>
        <button class="btn" id="mj-close">🔒 Fermer les pronos</button></div>`;
      bar(null);
    } else if (c || done) {
      const round = done ? 3 : c;
      const key = phase() + ":" + round;
      if (S.mjKey !== key) { S.mjKey = key; S.mj = new Set(done ? [res().winner] : []); S.showOut = false; }
      html += resultEntryHTML(round, done ? "Corriger la Miss France si besoin" : "Saisis le " + ROUND_NAME[round] + " officiel",
        `Touche ${NEED[round] === 1 ? "la gagnante" : "les " + NEED[round] + " Miss au fur et à mesure de l'annonce"}, puis valide.`)
        + (!done ? `<button class="btn ghost" id="mj-reopen" style="margin-top:14px">↩︎ Rouvrir la manche</button>` : "");
      entry = { round, label: "Valider les résultats" };
    }
    if (!S.fix && phase() > 2) {
      html += `<div class="card"><h3>Une erreur de saisie ?</h3><div class="row">
        <button class="btn ghost" data-fix="1">Corriger le Top 15</button>
        ${phase() > 4 ? `<button class="btn ghost" data-fix="2">Corriger le Top 5</button>` : ""}</div></div>`;
    }
    html += `<div class="card"><h3>Inviter</h3>
      <p class="muted">Le lien et le QR code préremplissent le code de partie : l'invité n'a plus qu'à taper son prénom et son code perso.</p>
      <div id="inv-need" class="row" hidden><input id="inv-code" inputmode="numeric" maxlength="4" aria-label="Code de partie" placeholder="Code de partie" style="flex:1;width:auto">
        <button class="btn ghost" id="inv-ok">OK</button></div>
      <p class="linkbox" id="mj-link"></p>
      <div class="row" id="inv-btns"><button class="btn" id="inv-share">📤 Partager</button><button class="btn ghost" id="inv-copy">📋 Copier le lien</button></div>
      <div id="qr" style="margin-top:12px"></div></div>
      <details class="card settings"><summary>Réglages de la partie</summary>
      <h3>Passer la main</h3>
      <select id="mj-who" aria-label="Nouveau maître du jeu">${players().map((p) => `<option value="${esc(p.id)}"></option>`).join("")}</select>
      <button class="btn ghost" style="margin-top:10px" id="mj-give">Confier le rôle de maître du jeu</button>
      <h3>Code de partie</h3><div class="row"><input id="mj-code" inputmode="numeric" maxlength="4" aria-label="Nouveau code de partie" placeholder="Nouveau code" style="flex:1;width:auto">
      <button class="btn ghost" id="mj-setcode">Changer</button></div>
      <h3>Remise à zéro</h3><p class="muted">Pour repartir de zéro après la partie test : efface tous les pronos et résultats.</p>
      <label class="check"><input type="checkbox" id="mj-drop"> Effacer aussi les joueurs (sauf toi)</label>
      <button class="btn danger" id="mj-reset">Remettre à zéro</button></details>`;
    const settingsOpen = $(".settings") && $(".settings").open;
    app.innerHTML = html;
    if (settingsOpen) $(".settings").open = true;
    if ($("#mj-missing")) $("#mj-missing").textContent = players().filter((p) => !submitted(p.id, o)).map((p) => p.prenom).join(", ");

    if (entry) {
      const { round, label } = entry;
      const b = bar(`<span class="count">${S.mj.size} / ${NEED[round]}</span>
        <button class="btn" id="mj-go" ${S.mj.size === NEED[round] ? "" : "disabled"}>${label}</button>`);
      $("#mj-go", b).onclick = () => confirmBox(
        `<h3>${S.fix ? "Corriger" : "Confirmer"} le ${ROUND_NAME[round]} ?</h3><div class="mini">${[...S.mj].map((id) => `<span class="chip">${esc(first(byId[id]))} <small>${esc(byId[id].region)}</small></span>`).join("")}</div>
         <p class="muted">${S.fix ? "Les points de tout le monde seront recalculés." : round < 3 ? "La manche suivante s'ouvrira aussitôt." : "Le classement final s'affiche pour tous."}</p>`,
        S.fix ? "Corriger" : "Valider", async () => {
          if (S.fix) {
            await api("mf_fix_results", { p_token: S.token, p_round: round, p_ids: [...S.mj] });
            toast("Correction enregistrée ✓"); S.fix = null; S.mjKey = null;
          } else {
            await api("mf_results", { p_token: S.token, p_ids: [...S.mj] }); toast("Résultats enregistrés ✓");
            S.tab = round === 3 ? "classement" : "jouer";
          }
          S.filter = ""; S.raw = ""; await refresh(true); scrollTo(0, 0);
        });
      app.querySelectorAll("[data-unpick]").forEach((x) => (x.onclick = () => { S.mj.delete(+x.dataset.unpick); renderMJ(); }));
      wireGrid((id) => {
        const al = allowed(round);
        if (!al.includes(id)) return showFiche(id);
        if (NEED[round] === 1) S.mj = new Set([id]);
        else if (S.mj.has(id)) S.mj.delete(id);
        else if (S.mj.size < NEED[round]) S.mj.add(id);
        else return toast(`Déjà ${NEED[round]} cochées : retire-en une d'abord.`, true);
        renderMJ();
      });
    }
    app.querySelectorAll("[data-fix]").forEach((x) => (x.onclick = () => { S.fix = +x.dataset.fix; S.mjKey = null; S.filter = ""; renderMJ(); scrollTo(0, 0); }));
    if ($("#fix-cancel")) $("#fix-cancel").onclick = () => { S.fix = null; S.mjKey = null; renderMJ(); };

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
    app.querySelectorAll("#mj-who option").forEach((op, i) => (op.textContent = players()[i].prenom + (isMe(players()[i].id) ? " (toi)" : "")));
    $("#mj-who").value = S.st.me;

    if ($("#mj-close")) $("#mj-close").onclick = () => {
      const missing = players().filter((p) => !submitted(p.id, o)).map((p) => esc(p.prenom));
      confirmBox(`<h3>Fermer les pronos ?</h3><p>Plus personne ne pourra modifier ses choix pour cette manche.</p>
        ${missing.length ? `<p class="hl">Pas encore validé : ${missing.join(", ")}.</p>` : `<p class="muted">Tout le monde a validé.</p>`}`,
        "Fermer", async () => { await api("mf_close", { p_token: S.token }); S.raw = ""; await refresh(true); });
    };
    if ($("#mj-reopen")) $("#mj-reopen").onclick = (e) => busy(e.currentTarget, async () => { await api("mf_reopen", { p_token: S.token }); S.raw = ""; await refresh(true); }, "Un instant…");
    $("#mj-give").onclick = () => {
      const pid = $("#mj-who").value;
      if (isMe(pid)) return toast("Choisis un autre joueur.", true);
      confirmBox(`<h3>Confier le rôle à ${esc(pname(pid))} ?</h3><p class="muted">Tu ne verras plus cet onglet, sauf s'il ou elle te le rend.</p>`, "Confier",
        async () => { await api("mf_set_master", { p_token: S.token, p_player: pid }); S.tab = "jouer"; S.raw = ""; await refresh(true); });
    };
    $("#mj-setcode").onclick = (e) => busy(e.currentTarget, async () => {
      const v = $("#mj-code").value.trim();
      await api("mf_set_code", { p_token: S.token, p_code: v }); toast("Code changé ✓"); localStorage.setItem("mf_code", v); $("#mj-code").value = ""; renderMJ();
    }, "Un instant…");
    $("#mj-reset").onclick = () => {
      const drop = $("#mj-drop").checked;
      confirmBox(`<h3>Tout remettre à zéro ?</h3><p>Tous les pronos et résultats seront effacés${drop ? ", ainsi que tous les joueurs sauf toi" : ""}. C'est définitif.</p>`,
        "Remettre à zéro", async () => {
          await api("mf_reset", { p_token: S.token, p_drop_players: drop }); S.draft = null; S.draftRound = null; S.mjKey = null; S.fix = null;
          Object.keys(localStorage).filter((k) => k.startsWith("mf_draft_")).forEach((k) => localStorage.removeItem(k));
          toast("Partie remise à zéro"); S.raw = ""; await refresh(true);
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
        box.innerHTML = `<div class="qr">${q.createSvgTag(5, 0)}</div>`;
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

  // ---------- confettis (or, ivoire, champagne) ----------
  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = $("#confetti"), ctx = cv.getContext("2d");
    cv.width = innerWidth; cv.height = innerHeight;
    const cols = ["#c9a45c", "#ecd9a6", "#f4efe6", "#a7803b", "#f0dca5"];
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
    return `<ol class="podium">${rows.map((x) => `<li class="${isMe(x.id) ? "me" : ""}"><span class="md">${MEDAL[x.rank]}</span>
      <b class="pn" data-pid="${esc(x.id)}"></b><span class="pts">${x.total} pts</span></li>`).join("")}</ol>`;
  }
  function fillNames(root) { root.querySelectorAll(".pn").forEach((b) => (b.textContent = pname(b.dataset.pid))); }

  function finaleHTML(tv) {
    const w = byId[res().winner];
    const mine = picksOf(S.st.me, 3), early = picksOf(S.st.me, 5);
    const found = [mine && mine[0] === w.id ? "en direct" : "", early && early[0] === w.id ? "dans tes paris d'avance" : ""].filter(Boolean);
    const me = scores("live").find((x) => isMe(x.id));
    const n = players().length;
    const place = me ? `${me.rank === 1 ? "1re" : me.rank + "e"} sur ${n} · ${me.total} pt${me.total > 1 ? "s" : ""}` : "";
    return `<div class="finale">
      <div class="kick">Miss France 2027</div>
      <div class="fw">${photo(w)}</div>
      <h2>👑 ${esc(w.nom)}</h2><div class="kick">Miss ${esc(w.region)}</div>
      ${tv ? "" : `${found.length ? `<p class="yay">🎉 Tu l'avais trouvée ${found.join(" et ")} !</p>` : `<p class="yay soft">Pas cette fois pour la couronne.</p>`}
      ${place ? `<p class="place">Tu finis <b>${place}</b> en direct.</p>` : ""}
      <div class="pods">
        <div><h3>🎬 Classement en direct</h3>${podiumHTML("live")}</div>
        <div><h3>🔮 Paris d'avance</h3>${podiumHTML("avant")}</div>
      </div>`}</div>`;
  }

  function showFinale() {
    const m = openModal(`<div class="sheet"><button class="x" id="m-x" aria-label="Fermer">✕</button><div class="body">${finaleHTML(false)}
      <button class="btn full" id="f-board">Voir le classement complet</button></div></div>`, "Résultats");
    fillNames(m);
    $("#m-x", m).onclick = closeModal;
    $("#f-board", m).onclick = () => { S.tab = "classement"; closeModal(); };
    confetti();
  }

  function maybeCelebrate() {
    const w = res().winner;
    if (w == null || phase() !== 7) return;
    const key = "mf_finale_" + w + "_" + S.st.me;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
    if (!isTV()) showFinale(); else confetti();
  }

  // ---------- rendu général ----------
  function bannerText() {
    const o = openRound(), c = closedRound(), r = res();
    if (phase() === 7) return `<span>👑 <b>${esc(byId[r.winner].nom)}</b>, Miss ${esc(byId[r.winner].region)}</span> <button class="lnk" data-goto="finale">🏆 Résultats</button>`;
    if (o) {
      const done = submitted(S.st.me, o);
      const what = o === 1 ? "ton Top 15" : o === 2 ? "ton Top 5 parmi le Top 15" : "ta Miss France parmi le Top 5";
      return `<span>Manche ${o}/3 · ${what}${done ? " · ✓" : ""}</span>${o > 1 ? ` <button class="lnk" data-goto="pronos">👀 Pronos</button>` : ""}`;
    }
    return `<span>🔒 Manche ${c}/3 fermée · résultats en attente</span> <button class="lnk" data-goto="pronos">👀 Qui a choisi quoi</button>`;
  }

  function render() {
    if (!S.st) return;
    if (!S.st.exists) return renderSetup();
    if (!S.st.auth) return renderJoin();
    $("#tabs").hidden = false;
    $("#tab-mj").hidden = !isMaster();
    $("#who").innerHTML = "";
    const n = document.createElement("span"); n.textContent = pname(S.st.me) + (isMaster() ? " 🎬" : ""); if (isMaster()) n.title = "Maître du jeu";
    const out = document.createElement("button"); out.className = "lnk out"; out.textContent = "Se déconnecter";
    out.onclick = askLogout;
    $("#who").append(n, out);
    const bn = $("#banner"); bn.hidden = false; bn.innerHTML = bannerText();
    bn.querySelectorAll("[data-goto]").forEach((x) => (x.onclick = () => {
      if (x.dataset.goto === "finale") return showFinale();
      S.tab = x.dataset.goto; S.filter = ""; render(); scrollTo(0, 0);
    }));
    document.querySelectorAll(".tabs button").forEach((b) => { b.classList.toggle("on", b.dataset.tab === S.tab); b.setAttribute("aria-current", b.dataset.tab === S.tab ? "page" : "false"); });
    const focused = document.activeElement && document.activeElement.id === "search" ? document.activeElement.selectionStart : null;
    const y = scrollY;
    ({ jouer: renderJouer, classement: renderClassement, pronos: renderPronos, mj: renderMJ })[S.tab]();
    if (focused !== null && $("#search")) { const s = $("#search"); s.focus({ preventScroll: true }); s.setSelectionRange(focused, focused); }
    scrollTo(0, y);
    maybeCelebrate();
  }

  async function refresh(force) {
    if (!configured()) {
      app.innerHTML = `<div class="card form"><h2>Configuration manquante</h2><p>Renseigne l'URL et la clé publique Supabase dans <code>config.js</code>.</p></div>`;
      return;
    }
    try {
      const st = await api("mf_state", { p_token: S.token });
      const raw = JSON.stringify(st);
      if (raw === S.raw && !force) return; // rien de neuf : on ne redessine pas (garde le focus et le défilement)
      const prevPhase = S.st && S.st.phase;
      S.raw = raw; S.st = st;
      if (st.auth === false && S.token) { localStorage.removeItem("mf_token"); S.token = null; }
      if (prevPhase && st.phase !== prevPhase) {
        S.showOut = false;
        if (st.phase % 2 === 1 && st.phase < 7) toast("🎯 Nouvelle manche ouverte !");
        else if (st.phase % 2 === 0 && S.draftRound === st.phase / 2 && S.draft && needsSave(S.draftRound)) toast("🔒 Manche fermée : ton dernier choix n'était pas complet.", true);
      }
      if ($("#modal").hidden || !S.st.auth) render();
    } catch (e) {
      if (!S.st) app.innerHTML = `<div class="card form"><h2>Connexion impossible</h2><p class="muted"></p></div>`, ($("#app .muted").textContent = e.message);
    }
  }

  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; S.filter = ""; S.showOut = false; render(); scrollTo(0, 0); }));
  // la fenêtre fermée, on rattrape un éventuel rafraîchissement manqué
  new MutationObserver(() => { if ($("#modal").hidden && S.st) render(); }).observe($("#modal"), { attributes: true, attributeFilter: ["hidden"] });
  setInterval(() => { if (!document.hidden && !S.saving) refresh(); }, POLL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  refresh();
})();
