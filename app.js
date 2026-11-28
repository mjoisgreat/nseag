(function () {
  "use strict";

  const REACTS = { poo: "Point of order!", clap: "👏 Applause", quorum: "Quorum?", coffee: "☕ Coffee break", second: "I second!" };
  const KINDS = ["Motion", "Amendment", "Point of Order", "Very Serious Proposal"];
  const CHOICE = { for: "For", against: "Against", abstain: "Abstain" };
  const MAX_ITEMS = 3, QUORUM = 3;
  const $ = (id) => document.getElementById(id);
  const BASE = location.origin + location.pathname.replace(/index\.html$/, "");

  const S = {
    sb: null, hall: null, uid: null, consented: false, busy: false,
    motions: new Map(), mine: {}, loaded: false, sort: "new", muted: false,
    view: "floor", motionId: null, kind: "Motion", installEvt: null,
  };

  /* ---------- helpers ---------- */
  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val);
    } catch (e) {}
    return null;
  }
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k === "html") n.innerHTML = attrs[k]; // only used with static, trusted icon markup
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    for (const c of kids) if (c != null) n.append(c);
    return n;
  }
  const ICON_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>';
  const str = (v, max) => (typeof v === "string" ? v : "").slice(0, max);
  const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s || "");
  function ago(iso) {
    const t = Date.parse(iso); if (!t) return "";
    const s = Math.max(0, ((Date.now() - t) / 1000) | 0);
    if (s < 60) return "just now"; if (s < 3600) return ((s / 60) | 0) + " min ago";
    if (s < 86400) return ((s / 3600) | 0) + " h ago"; return ((s / 86400) | 0) + " d ago";
  }
  function showBanner(text, warn) { const b = $("banner"); b.textContent = text || ""; b.className = "banner" + (warn ? " warn" : ""); b.hidden = !text; }
  function setMsg(id, text, kind) { const m = $(id); m.textContent = text || ""; m.className = "msg" + (kind ? " " + kind : ""); }
  let toastT = null;
  function toast(text) {
    const t = $("toast"); t.hidden = true; void t.offsetWidth;
    t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2000);
  }
  function buzz(ms) { if (navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} }
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- sound ---------- */
  S.muted = store("nseag-muted") === "1";
  let ac = null;
  function gavel() {
    if (!S.muted) try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.12);
      g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.2);
    } catch (e) {}
    document.querySelectorAll(".gavel").forEach((g) => { g.classList.remove("hit"); void g.offsetWidth; g.classList.add("hit"); });
  }
  function syncSound() { $("soundSwitch").setAttribute("aria-checked", String(!S.muted)); }
  syncSound();
  $("soundSwitch").addEventListener("click", () => { S.muted = !S.muted; store("nseag-muted", S.muted ? "1" : "0"); syncSound(); if (!S.muted) gavel(); });

  /* ---------- navigation (hash routes: #floor, #propose, #me, #motion-<id>) ---------- */
  function routeFromHash() {
    const h = location.hash.slice(1);
    if (h.startsWith("motion-") && isUuid(h.slice(7))) return { view: "motion", id: h.slice(7) };
    if (h === "propose" || h === "me") return { view: h, id: null };
    return { view: "floor", id: null };
  }
  function go(hash) { if (location.hash !== "#" + hash) location.hash = hash; else applyRoute(); }
  function applyRoute() {
    const r = routeFromHash();
    const prev = S.view;
    S.view = r.view; S.motionId = r.id;
    ["floor", "propose", "me", "motion"].forEach((v) => { $("view-" + v).hidden = v !== r.view; });
    document.querySelectorAll(".tab").forEach((t) => {
      const on = t.dataset.tab === r.view || (r.view === "motion" && t.dataset.tab === "floor");
      if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
    });
    $("backBtn").hidden = r.view !== "motion";
    $("brand").hidden = r.view === "motion";
    $("fab").hidden = r.view === "propose";
    closeReact();
    if (prev !== r.view) window.scrollTo({ top: 0, behavior: "auto" });
    if (r.view === "propose") setTimeout(() => { if (S.view === "propose") $("ptitle").focus({ preventScroll: true }); }, 300);
    render();
  }
  window.addEventListener("hashchange", applyRoute);
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", async () => {
    const tab = t.dataset.tab;
    if (tab === "propose" && !(await ensureMember())) return;
    go(tab === "floor" ? "floor" : tab);
  }));
  $("backBtn").addEventListener("click", () => { if (history.length > 1 && S.cameFromApp) history.back(); else go("floor"); });
  window.addEventListener("scroll", () => { $("appbar").classList.toggle("scrolled", window.scrollY > 4); }, { passive: true });

  /* ---------- welcome card ---------- */
  $("welcome").hidden = store("nseag-welcomed") === "1";
  $("welcomeClose").addEventListener("click", () => { store("nseag-welcomed", "1"); $("welcome").hidden = true; });

  /* ---------- form ---------- */
  $("ptitle").addEventListener("input", () => { $("titleCount").textContent = $("ptitle").value.length + "/80"; });
  $("ptext").addEventListener("input", () => { $("textCount").textContent = $("ptext").value.length + "/400"; });
  $("nick").value = str(store("nseag-nick"), 24);
  document.querySelectorAll("#kinds button").forEach((b) => b.addEventListener("click", () => {
    S.kind = b.dataset.kind;
    document.querySelectorAll("#kinds button").forEach((x) => { const on = x === b; x.setAttribute("aria-pressed", String(on)); x.setAttribute("aria-checked", String(on)); });
  }));

  /* ---------- sheets ---------- */
  function openSheet(name) { $(name + "Scrim").hidden = false; $(name + "Sheet").hidden = false; document.body.style.overflow = "hidden"; }
  function closeSheet(name) { $(name + "Scrim").hidden = true; $(name + "Sheet").hidden = true; document.body.style.overflow = ""; }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("consentSheet").hidden) closeConsent(false);
    if (!$("shareSheet").hidden) closeSheet("share");
    if (!$("iosSheet").hidden) closeSheet("ios");
    closeReact();
  });

  /* ---------- consent + anonymous sign-in ---------- */
  let consentResolve = null;
  function askConsent() {
    openSheet("consent"); setMsg("consentMsg", "");
    setTimeout(() => $("consentYes").focus(), 60);
    return new Promise((res) => { consentResolve = res; });
  }
  function closeConsent(result) { closeSheet("consent"); if (consentResolve) { consentResolve(result); consentResolve = null; } }
  $("consentNo").addEventListener("click", () => closeConsent(false));
  $("consentScrim").addEventListener("click", () => closeConsent(false));
  $("consentYes").addEventListener("click", async () => {
    $("consentYes").disabled = true; setMsg("consentMsg", "Taking your seat…");
    try {
      if (!S.uid) {
        const { data, error } = await S.sb.auth.signInAnonymously();
        if (error) throw error;
        S.uid = data.user.id;
      }
      const { error: cErr } = await S.sb.from("consents").upsert({ user_id: S.uid }, { onConflict: "user_id" });
      if (cErr) throw cErr;
      S.consented = true; closeConsent(true); toast("Welcome, delegate!"); gavel(); render();
    } catch (e) {
      setMsg("consentMsg", "Couldn't join right now. Check your connection and try again.", "err");
    }
    $("consentYes").disabled = false;
  });
  async function ensureMember() {
    if (!S.sb) { toast("The assembly isn't connected yet."); return false; }
    if (S.uid && S.consented) return true;
    return askConsent();
  }

  /* ---------- sharing ---------- */
  const motionUrl = (id) => BASE + "?m=" + encodeURIComponent(id);
  let shareData = null;
  function openShare(kind, m) {
    const url = kind === "motion" ? motionUrl(m.id) : BASE;
    const text = kind === "motion"
      ? "🗳️ New motion at NSE AG: \"" + m.title + "\". Raise your card!"
      : "🗳️ Join the NSE AG assembly: propose motions and vote.";
    shareData = { title: "NSE AG", text, url };
    $("shareTitle").textContent = kind === "motion" ? "Invite people to vote" : "Invite people to the assembly";
    $("shareSub").textContent = kind === "motion" ? "“" + m.title + "”" : "Anyone with the link can join, propose and vote.";
    $("shareLink").textContent = url;
    $("shareWa").href = "https://wa.me/?text=" + encodeURIComponent(text + " " + url);
    $("shareTg").href = "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(text);
    $("shareNative").hidden = !navigator.share;
    const qr = $("qr"); qr.replaceChildren();
    if (window.QRCode) {
      try { new window.QRCode(qr, { text: url, width: 340, height: 340, colorDark: "#1c1830", colorLight: "#ffffff", correctLevel: window.QRCode.CorrectLevel.M }); qr.hidden = false; }
      catch (e) { qr.hidden = true; }
    } else qr.hidden = true;
    openSheet("share");
  }
  async function nativeShare() {
    if (!shareData) return;
    try { await navigator.share(shareData); closeSheet("share"); }
    catch (e) { /* cancelled */ }
  }
  async function copyLink() {
    if (!shareData) return;
    try { await navigator.clipboard.writeText(shareData.url); toast("Link copied"); }
    catch (e) {
      const r = document.createRange(); r.selectNodeContents($("shareLink"));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast("Press copy to copy the link");
    }
  }
  $("shareNative").addEventListener("click", nativeShare);
  $("shareCopy").addEventListener("click", copyLink);
  $("shareClose").addEventListener("click", () => closeSheet("share"));
  $("shareScrim").addEventListener("click", () => closeSheet("share"));
  $("shareApp").addEventListener("click", () => openShare("app"));
  async function quickShare(m) {
    // Phones: go straight to the system share menu; elsewhere show our sheet.
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ title: "NSE AG", text: "🗳️ Vote on this motion at NSE AG: \"" + m.title + "\"", url: motionUrl(m.id) }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    openShare("motion", m);
  }

  /* ---------- install as app ---------- */
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function syncInstall() {
    const can = !standalone() && (S.installEvt || isIOS);
    $("installCard").hidden = !can;
    if (isIOS) $("installText").textContent = "Add NSE AG to your home screen for one-tap access, like a real app.";
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.installEvt = e; syncInstall(); });
  window.addEventListener("appinstalled", () => { S.installEvt = null; syncInstall(); toast("NSE AG installed!"); });
  $("installBtn").addEventListener("click", async () => {
    if (S.installEvt) { S.installEvt.prompt(); try { await S.installEvt.userChoice; } catch (e) {} S.installEvt = null; syncInstall(); }
    else if (isIOS) openSheet("ios");
  });
  $("iosClose").addEventListener("click", () => closeSheet("ios"));
  $("iosScrim").addEventListener("click", () => closeSheet("ios"));
  syncInstall();
  if ("serviceWorker" in navigator) window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });

  /* ---------- data helpers ---------- */
  function clean(row) {
    const num = (v) => (Number.isFinite(v) && v > 0 ? v | 0 : 0);
    return {
      id: String(row.id), author: String(row.author || ""), nick: str(row.nick, 24) || "Anonymous delegate",
      kind: KINDS.includes(row.kind) ? row.kind : "Motion", title: str(row.title, 80), body: str(row.body, 400),
      created_at: String(row.created_at || ""), for: num(row.for_count), against: num(row.against_count), abstain: num(row.abstain_count),
    };
  }
  function statusOf(m) {
    const n = m.for + m.against + m.abstain;
    if (n < QUORUM) return ["wait", "No quorum " + n + "/" + QUORUM];
    if (m.against === 0 && m.for >= 5) return ["pass", "Acclamation!"];
    if (m.for > m.against) return ["pass", "Passing"];
    if (m.for === m.against) return ["wait", "Tied"];
    return ["fail", "Rejected"];
  }
  function sorted() {
    const out = [...S.motions.values()];
    const score = (m) => m.for - m.against;
    out.sort(S.sort === "top"
      ? (a, b) => score(b) - score(a) || (b.for + b.against + b.abstain) - (a.for + a.against + a.abstain)
      : (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return out;
  }

  /* ---------- rendering ---------- */
  function voteCards(m, big) {
    const ok = !!S.sb && !S.busy;
    const card = (k) => {
      const b = el("button", {
        type: "button", class: "card " + k, "aria-pressed": String(S.mine[m.id] === k),
        "aria-label": CHOICE[k] + ", " + m[k] + " votes", onclick: (e) => { e.stopPropagation(); vote(m.id, k); },
      }, el("span", { class: "n", text: String(m[k]) }), el("span", { class: "l", text: CHOICE[k] }));
      if (!ok) b.disabled = true;
      return b;
    };
    return el("div", { class: "cards" }, card("for"), card("against"), card("abstain"));
  }
  function voteBar(m) {
    const n = m.for + m.against + m.abstain;
    const bar = el("div", { class: "bar", "aria-hidden": "true" });
    [["for", "var(--for)"], ["against", "var(--against)"], ["abstain", "var(--abstain)"]].forEach(([k, col]) => {
      const seg = el("i"); seg.style.width = (n ? (m[k] / n) * 100 : 0) + "%"; seg.style.background = col; bar.append(seg);
    });
    return bar;
  }
  function motionCard(m, i) {
    const [cls, label] = statusOf(m);
    const isMine = S.uid && m.author === S.uid;
    const open = el("button", { type: "button", class: "motion-open", "aria-label": "Open motion: " + m.title, onclick: () => { S.cameFromApp = true; go("motion-" + m.id); } },
      el("div", { class: "mrow" },
        el("span", { class: "tag", text: m.kind }),
        el("span", { class: "status " + cls, text: label })),
      el("h3", { text: m.title }),
      m.body ? el("p", { class: "clamp", text: m.body }) : null,
      el("div", { class: "by", text: (isMine ? "You" : m.nick) + " · " + ago(m.created_at) }));
    const foot = el("div", { class: "mfoot" },
      el("span", { class: "by", text: (m.for + m.against + m.abstain) + " cards raised" }),
      el("button", { type: "button", class: "ibtn", html: ICON_SHARE + "<span>Invite</span>", "aria-label": "Invite people to vote on " + m.title, onclick: () => quickShare(m) }));
    return el("article", { class: "motion", "data-id": m.id }, open, voteBar(m), voteCards(m), foot);
  }

  function renderFloor() {
    const list = $("list");
    const items = sorted();
    list.replaceChildren();
    if (!S.loaded) { list.append(el("div", { class: "skeleton" }), el("div", { class: "skeleton" })); return; }
    if (!items.length) {
      list.append(el("div", { class: "empty" },
        el("b", { text: "The floor is open" }),
        el("span", { text: "No motions yet. Be the first to propose one." }),
        S.sb ? el("button", { type: "button", class: "btn", text: "＋ Propose a motion", onclick: async () => { if (await ensureMember()) go("propose"); } }) : null));
      return;
    }
    items.forEach((m, i) => list.append(motionCard(m, i)));
  }

  function renderMotion() {
    const v = $("view-motion"); v.replaceChildren();
    const m = S.motions.get(S.motionId);
    if (!m) {
      if (!S.loaded) { v.append(el("div", { class: "skeleton", style: "height:300px" })); return; }
      v.append(el("div", { class: "empty" }, el("b", { text: "Motion not found" }),
        el("span", { text: "It may have been withdrawn by its author." }),
        el("button", { type: "button", class: "btn", text: "See all motions", onclick: () => go("floor") })));
      return;
    }
    const [cls, label] = statusOf(m);
    const n = m.for + m.against + m.abstain;
    const pct = (k) => (n ? Math.round((m[k] / n) * 100) : 0) + "%";
    const isMine = S.uid && m.author === S.uid;
    const myVote = S.mine[m.id];
    v.append(
      el("article", { class: "detail" },
        el("div", { class: "mrow" }, el("span", { class: "tag", text: m.kind }), el("span", { class: "status " + cls, text: label })),
        el("span", { class: "by", text: "The GA moves that…" }),
        el("h1", { text: m.title }),
        m.body ? el("p", { text: m.body }) : null,
        el("div", { class: "by", text: "Tabled by " + (isMine ? "you" : m.nick) + " · " + ago(m.created_at) }),
        voteBar(m),
        el("div", { class: "pcts" }, el("span", { text: "For " + pct("for") }), el("span", { text: "Against " + pct("against") }), el("span", { text: "Abstain " + pct("abstain") })),
        el("p", { class: "by", style: "text-align:center", text: myVote ? "You voted " + CHOICE[myVote] + ". Tap it again to take it back." : "Raise your card:" }),
        voteCards(m, true),
        isMine ? el("button", { type: "button", class: "linkish", text: "Withdraw my motion", onclick: () => withdraw(m.id) }) : null),
      el("div", { class: "invite" },
        el("h2", { text: isMine ? "Get your motion passed" : "Rally the delegates" }),
        el("p", { text: n < QUORUM ? "It needs " + (QUORUM - n) + " more vote" + (QUORUM - n === 1 ? "" : "s") + " to reach quorum." : "Share it so more people raise their cards." }),
        el("button", { type: "button", class: "btn", html: '<span style="display:inline-flex;gap:8px;align-items:center;justify-content:center">' + ICON_SHARE.replace('aria-hidden="true"', 'aria-hidden="true" width="20" height="20"') + "Invite people to vote</span>", onclick: () => openShare("motion", m) })));
  }

  function renderMe() {
    const list = $("myList"); list.replaceChildren();
    const mine = S.uid ? sorted().filter((m) => m.author === S.uid) : [];
    if (!mine.length) {
      list.append(el("div", { class: "empty" }, el("span", { text: "You haven't proposed anything yet." }),
        el("button", { type: "button", class: "btn", text: "＋ Propose a motion", onclick: async () => { if (await ensureMember()) go("propose"); } })));
    } else mine.forEach((m, i) => list.append(motionCard(m, i)));
  }

  function render() {
    let total = 0; S.motions.forEach((m) => { total += m.for + m.against + m.abstain; });
    if (S.view === "floor") renderFloor();
    else if (S.view === "motion") renderMotion();
    else if (S.view === "me") renderMe();
    const mineCount = S.uid ? [...S.motions.values()].filter((m) => m.author === S.uid).length : 0;
    $("submitBtn").disabled = !S.sb || S.busy || mineCount >= MAX_ITEMS;
    if (S.view === "propose") {
      if (mineCount >= MAX_ITEMS) setMsg("formMsg", "You have " + MAX_ITEMS + " motions on the floor, the maximum. Withdraw one under You to propose another.");
      else if ($("formMsg").textContent.startsWith("You have")) setMsg("formMsg", "");
    }
    document.querySelectorAll("#reactPop button").forEach((b) => { b.disabled = !S.hall; });
  }

  /* ---------- actions ---------- */
  function fail(e, msgId) {
    const m = String((e && (e.message || e.details)) || "");
    let text = "That didn't go through. Try again in a moment.";
    if (m.includes("limit_reached")) text = "You already have " + MAX_ITEMS + " motions on the floor.";
    else if (m.toLowerCase().includes("row-level security")) text = "Please take your seat first.";
    if (msgId) setMsg(msgId, text, "err"); else toast(text);
  }

  $("form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!(await ensureMember())) return;
    const title = $("ptitle").value.trim(), body = $("ptext").value.trim().slice(0, 400), nick = $("nick").value.trim().slice(0, 24);
    if (title.length < 3) { setMsg("formMsg", "Give your motion at least 3 characters.", "err"); $("ptitle").focus(); return; }
    S.busy = true; $("submitBtn").disabled = true; setMsg("formMsg", "Tabling…");
    const { data, error } = await S.sb.from("proposals").insert({ title, body, nick, kind: S.kind }).select().single();
    S.busy = false;
    if (error) { fail(error, "formMsg"); render(); return; }
    const m = clean(data);
    S.motions.set(m.id, m);
    store("nseag-nick", nick || null);
    $("ptitle").value = ""; $("ptext").value = "";
    $("titleCount").textContent = "0/80"; $("textCount").textContent = "0/400"; setMsg("formMsg", "");
    gavel(); buzz([10, 40, 10]); broadcast("tabled");
    toast("Motion tabled! 🎉");
    S.cameFromApp = true;
    history.replaceState(null, "", "#floor");
    go("motion-" + m.id);
    setTimeout(() => openShare("motion", m), 450);
  });

  async function vote(pid, choice) {
    if (S.busy) return;
    if (!(await ensureMember())) return;
    const was = S.mine[pid], m = S.motions.get(pid);
    if (!m) return;
    S.busy = true; gavel(); buzz(15);
    // optimistic update
    if (was) m[was] = Math.max(0, m[was] - 1);
    if (was !== choice) { m[choice] += 1; S.mine[pid] = choice; } else delete S.mine[pid];
    render();
    let error;
    if (was === choice) ({ error } = await S.sb.from("votes").delete().eq("voter", S.uid).eq("proposal_id", pid));
    else ({ error } = await S.sb.from("votes").upsert({ voter: S.uid, proposal_id: pid, choice }, { onConflict: "voter,proposal_id" }));
    S.busy = false;
    if (error) { fail(error); if (was) S.mine[pid] = was; else delete S.mine[pid]; }
    else toast(was === choice ? "Vote taken back" : "You voted " + CHOICE[choice]);
    await refreshOne(pid);
    render();
  }

  async function withdraw(pid) {
    const { error } = await S.sb.from("proposals").delete().eq("id", pid).eq("author", S.uid);
    if (error) { fail(error); return; }
    S.motions.delete(pid); delete S.mine[pid]; toast("Motion withdrawn");
    if (S.view === "motion") go("floor"); else render();
  }

  async function refreshOne(pid) {
    const { data } = await S.sb.from("proposals").select("*").eq("id", pid).maybeSingle();
    if (data) S.motions.set(String(data.id), clean(data)); else S.motions.delete(pid);
  }

  /* delete my data (two-step, no confirm()) */
  const wipeUi = (armed) => { $("wipeConfirm").hidden = !armed; $("wipeCancel").hidden = !armed; $("wipeBtn").hidden = armed; };
  $("wipeBtn").addEventListener("click", () => wipeUi(true));
  $("wipeCancel").addEventListener("click", () => wipeUi(false));
  $("wipeConfirm").addEventListener("click", async () => {
    ["nseag-nick", "nseag-muted", "nseag-welcomed"].forEach((k) => store(k, null)); $("nick").value = "";
    if (!S.sb || !S.uid) { setMsg("wipeMsg", "Nothing is stored about you.", "ok"); wipeUi(false); return; }
    setMsg("wipeMsg", "Deleting…");
    const { error } = await S.sb.rpc("delete_my_data");
    if (error) { setMsg("wipeMsg", "Couldn't delete right now. Try again, or ask the organiser.", "err"); wipeUi(false); return; }
    await S.sb.auth.signOut().catch(() => {});
    S.uid = null; S.consented = false; S.mine = {};
    await loadAll();
    setMsg("wipeMsg", "Done. Your ID, motions, votes and consent are deleted.", "ok");
    wipeUi(false);
  });

  /* sort */
  function setSort(s) { S.sort = s; $("sortNew").setAttribute("aria-pressed", String(s === "new")); $("sortTop").setAttribute("aria-pressed", String(s === "top")); render(); }
  $("sortNew").addEventListener("click", () => setSort("new"));
  $("sortTop").addEventListener("click", () => setSort("top"));

  /* ---------- reactions + presence (live only, never stored) ---------- */
  function openReact() { $("reactPop").hidden = false; $("fab").setAttribute("aria-expanded", "true"); }
  function closeReact() { $("reactPop").hidden = true; $("fab").setAttribute("aria-expanded", "false"); }
  $("fab").addEventListener("click", (e) => { e.stopPropagation(); $("reactPop").hidden ? openReact() : closeReact(); });
  document.addEventListener("click", (e) => { if (!$("reactPop").hidden && !$("reactPop").contains(e.target)) closeReact(); });
  let lastReact = 0;
  function bubble(text) {
    const layer = $("floatLayer");
    if (layer.childElementCount > 14) layer.firstElementChild.remove();
    const b = el("span", { class: "bubble", text });
    b.style.left = 6 + Math.random() * 60 + "%";
    layer.append(b); setTimeout(() => b.remove(), 2700);
  }
  function broadcast(k) { if (S.hall) S.hall.send({ type: "broadcast", event: "react", payload: { k } }).catch(() => {}); }
  document.querySelectorAll("#reactPop button").forEach((b) => b.addEventListener("click", () => {
    const now = Date.now(); if (now - lastReact < 1200) { closeReact(); return; } lastReact = now;
    broadcast(b.dataset.k); bubble(REACTS[b.dataset.k]); buzz(10); if (b.dataset.k === "poo") gavel();
    closeReact();
  }));

  /* ---------- data loading ---------- */
  async function loadAll() {
    const { data, error } = await S.sb.from("proposals").select("*").order("created_at", { ascending: false }).limit(500);
    if (error) { showBanner("Can't reach the assembly right now. Pull down or reload to try again.", true); return; }
    S.motions = new Map(data.map((r) => [String(r.id), clean(r)]));
    S.mine = {};
    if (S.uid) {
      const v = await S.sb.from("votes").select("proposal_id,choice").eq("voter", S.uid);
      (v.data || []).forEach((r) => { S.mine[String(r.proposal_id)] = r.choice; });
    }
    S.loaded = true; showBanner(""); render();
  }

  async function boot() {
    // A shared link (?m=<id>) opens that motion; Back then lands on the floor.
    const q = new URLSearchParams(location.search).get("m");
    if (isUuid(q)) {
      history.replaceState(null, "", location.pathname + "#floor");
      history.pushState(null, "", location.pathname + "#motion-" + q);
      S.cameFromApp = true;
      store("nseag-welcomed", "1"); $("welcome").hidden = true;
    }
    applyRoute();

    const cfg = window.NSEAG_CONFIG || {};
    if (!window.supabase || !cfg.url || !cfg.anonKey || cfg.url.includes("YOUR-")) {
      S.loaded = true; showBanner("The assembly isn't connected yet. Check your connection and reload.", true); render(); return;
    }
    S.sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data: sess } = await S.sb.auth.getSession();
    if (sess && sess.session) {
      S.uid = sess.session.user.id;
      const c = await S.sb.from("consents").select("user_id").eq("user_id", S.uid).maybeSingle();
      S.consented = !!c.data;
    }
    await loadAll();

    S.sb.channel("motions")
      .on("postgres_changes", { event: "*", schema: "public", table: "proposals" }, (p) => {
        if (p.eventType === "DELETE") { const id = p.old && String(p.old.id); if (id) { S.motions.delete(id); delete S.mine[id]; } }
        else if (p.new && p.new.id) {
          const isNew = p.eventType === "INSERT" && !S.motions.has(String(p.new.id));
          if (!(S.busy && S.mine[String(p.new.id)] !== undefined)) S.motions.set(String(p.new.id), clean(p.new));
          if (isNew && p.new.author !== S.uid) bubble("New motion tabled!");
        }
        render();
      })
      .subscribe();

    const tab = Math.random().toString(36).slice(2, 10);
    S.hall = S.sb.channel("hall", { config: { presence: { key: tab }, broadcast: { self: false } } });
    S.hall
      .on("broadcast", { event: "react" }, ({ payload }) => {
        const k = payload && payload.k;
        if (k === "tabled") return;
        if (REACTS[k]) bubble(REACTS[k]);
      })
      .on("presence", { event: "sync" }, () => { $("statOnline").textContent = Math.max(1, Object.keys(S.hall.presenceState()).length); })
      .subscribe(async (status) => { if (status === "SUBSCRIBED") { await S.hall.track({ here: true }); render(); } });

    document.addEventListener("visibilitychange", () => { if (!document.hidden && S.sb) loadAll(); });
    setInterval(() => { if (!document.hidden) render(); }, 60000);
  }
  boot().catch(() => { S.loaded = true; showBanner("The assembly couldn't start. Reload to try again.", true); render(); });
})();
