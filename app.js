(function () {
  "use strict";

  const REACTS = { poo: "Point of order!", clap: "👏 Applause", quorum: "Quorum?", coffee: "☕ Coffee break", second: "I second!" };
  const KINDS = ["Motion", "Amendment", "Point of Order", "Very Serious Proposal"];
  const MAX_ITEMS = 3, QUORUM = 3;
  const $ = (id) => document.getElementById(id);

  const S = {
    sb: null, hall: null, uid: null, consented: false, busy: false,
    motions: new Map(), mine: {}, loaded: false, sort: "new", muted: false,
  };

  /* ---------- small helpers ---------- */
  function store(key, val) {
    try { if (val === undefined) return localStorage.getItem(key); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {}
    return null;
  }
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    for (const c of kids) if (c != null) n.append(c);
    return n;
  }
  const str = (v, max) => (typeof v === "string" ? v : "").slice(0, max);
  function ago(iso) {
    const t = Date.parse(iso); if (!t) return "";
    const s = Math.max(0, ((Date.now() - t) / 1000) | 0);
    if (s < 60) return "just now"; if (s < 3600) return ((s / 60) | 0) + " min ago";
    if (s < 86400) return ((s / 3600) | 0) + " h ago"; return ((s / 86400) | 0) + " d ago";
  }
  function showBanner(text, warn) { const b = $("banner"); b.textContent = text || ""; b.className = "banner" + (warn ? " warn" : ""); b.hidden = !text; }
  function setMsg(id, text, kind) { const m = $(id); m.textContent = text || ""; m.className = "msg" + (kind ? " " + kind : ""); }
  let toastT = null;
  function toast(text) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 1800); }

  /* ---------- sound: a tiny synthesized gavel ---------- */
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
  function syncMute() { const b = $("mute"); b.textContent = S.muted ? "Sound off" : "Sound on"; b.setAttribute("aria-pressed", String(!S.muted)); }
  syncMute();
  $("mute").addEventListener("click", () => { S.muted = !S.muted; store("nseag-muted", S.muted ? "1" : "0"); syncMute(); });

  /* ---------- form open/close ---------- */
  function openForm(open) {
    $("formPanel").hidden = !open; $("openForm").hidden = open; $("openForm").setAttribute("aria-expanded", String(open));
    if (open) {
      $("formPanel").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      setTimeout(() => $("ptitle").focus({ preventScroll: true }), 250);
    }
  }
  $("openForm").addEventListener("click", async () => { if (await ensureMember()) openForm(true); });
  $("closeForm").addEventListener("click", () => { openForm(false); $("openForm").focus(); });
  $("ptitle").addEventListener("input", () => { $("titleCount").textContent = $("ptitle").value.length + "/80"; });
  $("ptext").addEventListener("input", () => { $("textCount").textContent = $("ptext").value.length + "/400"; });
  $("nick").value = str(store("nseag-nick"), 24);

  /* ---------- consent + anonymous sign-in ---------- */
  let consentResolve = null;
  function askConsent() {
    $("scrim").hidden = false; $("consentSheet").hidden = false; setMsg("consentMsg", "");
    setTimeout(() => $("consentYes").focus(), 50);
    return new Promise((res) => { consentResolve = res; });
  }
  function closeConsent(result) {
    $("scrim").hidden = true; $("consentSheet").hidden = true;
    if (consentResolve) { consentResolve(result); consentResolve = null; }
  }
  $("consentNo").addEventListener("click", () => closeConsent(false));
  $("scrim").addEventListener("click", () => closeConsent(false));
  $("consentPrivacy").addEventListener("click", () => { closeConsent(false); $("privacy").open = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("consentSheet").hidden) closeConsent(false); });
  $("consentYes").addEventListener("click", async () => {
    $("consentYes").disabled = true; setMsg("consentMsg", "Joining…");
    try {
      if (!S.uid) {
        const { data, error } = await S.sb.auth.signInAnonymously();
        if (error) throw error;
        S.uid = data.user.id;
      }
      const { error: cErr } = await S.sb.from("consents").upsert({ user_id: S.uid }, { onConflict: "user_id" });
      if (cErr) throw cErr;
      S.consented = true;
      closeConsent(true);
      toast("Welcome, delegate!");
      render();
    } catch (e) {
      setMsg("consentMsg", "Couldn't join right now. Try again in a moment.", "err");
    }
    $("consentYes").disabled = false;
  });
  async function ensureMember() {
    if (!S.sb) return false;
    if (S.uid && S.consented) return true;
    return askConsent();
  }

  /* ---------- derived state ---------- */
  function motionList() {
    const out = [...S.motions.values()];
    const score = (m) => m.for_count - m.against_count;
    out.sort(S.sort === "top"
      ? (a, b) => score(b) - score(a) || Date.parse(b.created_at) - Date.parse(a.created_at)
      : (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return out;
  }
  function statusOf(c) {
    const n = c.for + c.against + c.abstain;
    if (n < QUORUM) return ["wait", "No quorum (" + n + "/" + QUORUM + ")"];
    if (c.against === 0 && c.for >= 5) return ["pass", "Adopted by acclamation"];
    if (c.for > c.against) return ["pass", "Passing"];
    if (c.for === c.against) return ["wait", "Tied, chair panics"];
    return ["fail", "Rejected"];
  }
  function clean(row) {
    const num = (v) => (Number.isFinite(v) && v > 0 ? v | 0 : 0);
    return {
      id: String(row.id), author: String(row.author || ""), nick: str(row.nick, 24) || "Anonymous delegate",
      kind: KINDS.includes(row.kind) ? row.kind : "Motion", title: str(row.title, 80), body: str(row.body, 400),
      created_at: String(row.created_at || ""), for_count: num(row.for_count), against_count: num(row.against_count), abstain_count: num(row.abstain_count),
    };
  }

  /* ---------- render ---------- */
  function render() {
    const motions = motionList();
    let total = 0;
    motions.forEach((m) => { total += m.for_count + m.against_count + m.abstain_count; });
    $("statMotions").textContent = motions.length;
    $("statVotes").textContent = total;

    const list = $("list"); list.replaceChildren();
    if (!motions.length) {
      list.append(el("div", { class: "empty" },
        el("b", { text: S.loaded ? "The floor is open" : "Opening the hall…" }),
        el("span", { text: S.loaded ? "No motions yet. Be the first." : "Loading motions." }),
        S.loaded && S.sb ? el("button", { type: "button", class: "btn", text: "＋ Table the first motion", onclick: async () => { if (await ensureMember()) openForm(true); } }) : null));
    }
    const ok = !!S.sb && !S.busy;
    motions.forEach((m, i) => {
      const c = { for: m.for_count, against: m.against_count, abstain: m.abstain_count };
      const n = c.for + c.against + c.abstain;
      const [cls, label] = statusOf(c);
      const pct = (k) => (n ? ((c[k] / n) * 100).toFixed(1) + "%" : "0%");
      const card = (k, name) => el("button", {
        type: "button", class: "card " + k, "aria-pressed": String(S.mine[m.id] === k),
        "aria-label": name + " on " + m.title + ", " + c[k] + " votes", onclick: () => vote(m.id, k),
      }, el("span", { class: "n", text: String(c[k]) }), el("span", { text: name }));
      const cards = el("div", { class: "cards" }, card("for", "For"), card("against", "Against"), card("abstain", "Abstain"));
      if (!ok) cards.querySelectorAll("button").forEach((b) => { b.disabled = true; });
      const bar = el("div", { class: "bar", "aria-hidden": "true" });
      [["for", "var(--for)"], ["against", "var(--against)"], ["abstain", "var(--abstain)"]].forEach(([k, col]) => {
        const seg = el("i"); seg.style.width = pct(k); seg.style.background = col; bar.append(seg);
      });
      const isMine = S.uid && m.author === S.uid;
      list.append(el("article", { class: "motion" },
        el("div", { class: "motion-top" },
          el("span", { class: "mono muted", text: "#" + String(i + 1).padStart(2, "0") }),
          el("span", { class: "tag", text: m.kind }),
          el("span", { class: "status " + cls, text: label })),
        el("h3", { text: m.title }),
        m.body ? el("p", { text: m.body }) : null,
        el("div", { class: "by", text: "Tabled by " + m.nick + (isMine ? " (you)" : "") + " · " + ago(m.created_at) }),
        bar, cards,
        isMine ? el("div", { class: "mini" }, el("button", { type: "button", class: "linkish", text: "Withdraw my motion", onclick: () => withdraw(m.id) })) : null));
    });

    const mineCount = S.uid ? motions.filter((m) => m.author === S.uid).length : 0;
    $("submitBtn").disabled = !ok || mineCount >= MAX_ITEMS;
    $("openForm").disabled = !S.sb;
    $("openForm").textContent = mineCount >= MAX_ITEMS ? "＋ Table a motion (limit of " + MAX_ITEMS + " reached)" : "＋ Table a motion";
    if (mineCount >= MAX_ITEMS) setMsg("formMsg", "You have " + MAX_ITEMS + " motions on the floor. Withdraw one to table another.");
    document.querySelectorAll(".react[data-k]").forEach((b) => { b.disabled = !S.hall; });
  }

  /* ---------- actions ---------- */
  function fail(e, msgId) {
    const m = String((e && (e.message || e.details)) || "");
    let text = "That didn't go through. Try again in a moment.";
    if (m.includes("limit_reached")) text = "You already have " + MAX_ITEMS + " motions on the floor.";
    else if (m.toLowerCase().includes("row-level security")) text = "Please join the assembly first.";
    if (msgId) setMsg(msgId, text, "err"); else toast(text);
  }

  $("form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!(await ensureMember())) return;
    const title = $("ptitle").value.trim(), body = $("ptext").value.trim().slice(0, 400), nick = $("nick").value.trim().slice(0, 24);
    const kind = KINDS.includes($("kind").value) ? $("kind").value : "Motion";
    if (title.length < 3) { setMsg("formMsg", "Give your motion a title of at least 3 characters.", "err"); $("ptitle").focus(); return; }
    $("submitBtn").disabled = true; setMsg("formMsg", "Tabling…");
    const { data, error } = await S.sb.from("proposals").insert({ title, body, nick, kind }).select().single();
    if (error) { fail(error, "formMsg"); render(); return; }
    S.motions.set(String(data.id), clean(data));
    store("nseag-nick", nick || null);
    $("ptitle").value = ""; $("ptext").value = "";
    $("titleCount").textContent = "0/80"; $("textCount").textContent = "0/400";
    setMsg("formMsg", ""); gavel(); toast("Motion tabled!"); broadcast("tabled");
    openForm(false); render();
    $("list").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  async function vote(pid, choice) {
    if (S.busy) return;
    if (!(await ensureMember())) return;
    const was = S.mine[pid];
    S.busy = true; gavel();
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) {}
    let error;
    if (was === choice) {
      ({ error } = await S.sb.from("votes").delete().eq("voter", S.uid).eq("proposal_id", pid));
      if (!error) { delete S.mine[pid]; toast("Vote withdrawn"); }
    } else {
      ({ error } = await S.sb.from("votes").upsert({ voter: S.uid, proposal_id: pid, choice }, { onConflict: "voter,proposal_id" }));
      if (!error) { S.mine[pid] = choice; toast("Voted " + { for: "For", against: "Against", abstain: "Abstain" }[choice]); }
    }
    S.busy = false;
    if (error) fail(error);
    await refreshOne(pid);
    render();
  }

  async function withdraw(pid) {
    const { error } = await S.sb.from("proposals").delete().eq("id", pid).eq("author", S.uid);
    if (error) { fail(error); return; }
    S.motions.delete(pid); delete S.mine[pid]; toast("Motion withdrawn"); render();
  }

  async function refreshOne(pid) {
    const { data } = await S.sb.from("proposals").select("*").eq("id", pid).maybeSingle();
    if (data) S.motions.set(String(data.id), clean(data)); else S.motions.delete(pid);
  }

  /* delete my data: two-step, no confirm() */
  const wipeUi = (armed) => { $("wipeConfirm").hidden = !armed; $("wipeCancel").hidden = !armed; $("wipeBtn").hidden = armed; };
  $("wipeBtn").addEventListener("click", () => wipeUi(true));
  $("wipeCancel").addEventListener("click", () => wipeUi(false));
  $("wipeConfirm").addEventListener("click", async () => {
    store("nseag-nick", null); store("nseag-muted", null); $("nick").value = "";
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
  let lastReact = 0;
  function bubble(text) {
    const layer = $("floatLayer");
    if (layer.childElementCount > 14) layer.firstElementChild.remove();
    const b = el("span", { class: "bubble", text });
    b.style.left = 8 + Math.random() * 70 + "%";
    layer.append(b); setTimeout(() => b.remove(), 2700);
  }
  function broadcast(k) { if (S.hall) S.hall.send({ type: "broadcast", event: "react", payload: { k } }).catch(() => {}); }
  document.querySelectorAll(".react[data-k]").forEach((b) => b.addEventListener("click", () => {
    const now = Date.now(); if (now - lastReact < 1200) return; lastReact = now;
    broadcast(b.dataset.k); bubble(REACTS[b.dataset.k]); if (b.dataset.k === "poo") gavel();
  }));

  /* ---------- data loading ---------- */
  async function loadAll() {
    const { data, error } = await S.sb.from("proposals").select("*").order("created_at", { ascending: false }).limit(500);
    if (error) { showBanner("Can't reach the assembly right now. Reload to try again.", true); return; }
    S.motions = new Map(data.map((r) => [String(r.id), clean(r)]));
    S.mine = {};
    if (S.uid) {
      const v = await S.sb.from("votes").select("proposal_id,choice").eq("voter", S.uid);
      (v.data || []).forEach((r) => { S.mine[String(r.proposal_id)] = r.choice; });
    }
    S.loaded = true; render();
  }

  async function boot() {
    render();
    const cfg = window.NSEAG_CONFIG || {};
    if (!window.supabase || !cfg.url || !cfg.anonKey || cfg.url.includes("YOUR-")) {
      S.loaded = true; showBanner("The assembly isn't connected yet. The organiser needs to fill in config.js.", true); render(); return;
    }
    S.sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data: sess } = await S.sb.auth.getSession();
    if (sess && sess.session) {
      S.uid = sess.session.user.id;
      const c = await S.sb.from("consents").select("user_id").eq("user_id", S.uid).maybeSingle();
      S.consented = !!(c.data);
    }
    await loadAll();

    S.sb.channel("motions")
      .on("postgres_changes", { event: "*", schema: "public", table: "proposals" }, (p) => {
        if (p.eventType === "DELETE") { const id = p.old && String(p.old.id); if (id) { S.motions.delete(id); delete S.mine[id]; } }
        else if (p.new && p.new.id) {
          const isNew = p.eventType === "INSERT" && !S.motions.has(String(p.new.id));
          S.motions.set(String(p.new.id), clean(p.new));
          if (isNew && p.new.author !== S.uid) bubble("New motion tabled!");
        }
        render();
      })
      .subscribe();

    const tab = Math.random().toString(36).slice(2, 10);
    S.hall = S.sb.channel("hall", { config: { presence: { key: tab }, broadcast: { self: false } } });
    S.hall
      .on("broadcast", { event: "react" }, ({ payload }) => { const k = payload && payload.k; if (REACTS[k]) bubble(REACTS[k]); })
      .on("presence", { event: "sync" }, () => { $("statOnline").textContent = Object.keys(S.hall.presenceState()).length; })
      .subscribe(async (status) => { if (status === "SUBSCRIBED") { await S.hall.track({ here: true }); render(); } });

    setInterval(render, 60000);
  }
  boot().catch(() => { S.loaded = true; showBanner("The assembly couldn't start. Reload to try again.", true); render(); });
})();
