(function () {
  var N = 10;
  var COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "hsl(205 60% 52%)", "hsl(95 45% 45%)", "hsl(330 55% 55%)", "hsl(30 75% 50%)", "hsl(250 55% 62%)", "hsl(180 40% 40%)"];
  function defaultBots() {
    var a = [{ name: "Calendar", instr: "" }];
    for (var k = 2; k <= N; k++) a.push({ name: "Bot " + k, instr: "" });
    return a;
  }
  function fillArr(v) { var a = []; for (var k = 0; k < N; k++) a.push(typeof v === "function" ? v() : v); return a; }
  var MAX_STORED = 300, MAX_SENT = 40;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    bots: defaultBots(),
    chats: fillArr(function () { return []; }),
    events: [],
    active: 0,
    busy: fillArr(false),
    pending: fillArr(""),
    ctl: fillArr(null),
    editing: false,
    confirmClear: false,
    storage: "loading" // loading | saved | memory
  };
  var ctx = { db: null, uid: null };
  var sampleP = (window.claude && claude.use) ? claude.use("sample").catch(function () { return null; }) : Promise.resolve(null);

  /* ---------- dates ---------- */
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var WDL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MOL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return ymd(d) === s ? d : null;
  }
  function startOfToday() { var n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
  function dayDiff(d) { return Math.round((d - startOfToday()) / 86400000); }
  function fmtTime(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ""));
    if (!m) return "";
    var h = +m[1], ap = h >= 12 ? "PM" : "AM";
    h = h % 12; if (h === 0) h = 12;
    return h + ":" + m[2] + " " + ap;
  }
  function dayLabel(d) {
    var n = dayDiff(d);
    var base = WD[d.getDay()] + ", " + MO[d.getMonth()] + " " + d.getDate();
    if (n === 0) return "Today · " + base;
    if (n === 1) return "Tomorrow · " + base;
    if (n > 1 && n < 14) return base + " · in " + n + " days";
    return base;
  }
  function todayLong() {
    var n = new Date();
    return WDL[n.getDay()] + ", " + MOL[n.getMonth()] + " " + n.getDate() + ", " + n.getFullYear();
  }

  /* ---------- storage ---------- */
  var queues = {};
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function save(key, data) {
    if (!ctx.db) { saveLocal(); return; }
    var col = ctx.db.collection("data/users/" + ctx.uid);
    var body = clone(data);
    var prev = queues[key] || Promise.resolve();
    var p = prev.catch(function () {}).then(function () { return col.doc(key).set(body); });
    queues[key] = p;
    p.catch(function () { state.storage = "error"; renderNote(); });
  }
  function saveSettings() { save("settings", { bots: state.bots }); }
  function saveEvents() { save("events", { items: state.events }); }
  function saveChat(i) {
    var msgs = state.chats[i].filter(function (m) { return m.r !== "e"; }).slice(-MAX_STORED);
    save("chat-" + (i + 1), { messages: msgs });
  }

  var LS_KEY = "botdesk-v1";
  function saveLocal() {
    if (state.storage === "loading") return;
    try {
      var chats = state.chats.map(function (c) {
        return c.filter(function (m) { return m.r !== "e"; }).slice(-MAX_STORED);
      });
      localStorage.setItem(LS_KEY, JSON.stringify({ bots: state.bots, events: state.events, chats: chats }));
      if (state.storage !== "local") { state.storage = "local"; renderNote(); }
    } catch (e) {
      state.storage = "memory"; renderNote();
    }
  }
  function loadLocal() {
    try {
      localStorage.setItem(LS_KEY + "-test", "1");
      localStorage.removeItem(LS_KEY + "-test");
      var raw = localStorage.getItem(LS_KEY);
      var d = raw ? JSON.parse(raw) : null;
      if (d) {
        if (Array.isArray(d.bots)) {
          for (var i = 0; i < N; i++) {
            var b = d.bots[i];
            if (b && typeof b.name === "string") state.bots[i] = { name: b.name, instr: typeof b.instr === "string" ? b.instr : "" };
          }
        }
        if (Array.isArray(d.events)) state.events = d.events;
        if (Array.isArray(d.chats)) {
          for (var j = 0; j < N; j++) {
            if (Array.isArray(d.chats[j])) state.chats[j] = d.chats[j].concat(state.chats[j]);
          }
        }
      }
      state.storage = "local";
    } catch (e) {
      state.storage = "memory";
    }
  }

  async function loadStorage() {
    var parts = await Promise.all([claude.use("db"), claude.use("user")]);
    var db = parts[0], user = parts[1];
    if (!db || !user) return null;
    var uid = await user.id();
    if (!uid) return null;
    var col = db.collection("data/users/" + uid);
    var keys = ["settings", "events"];
    for (var q = 1; q <= N; q++) keys.push("chat-" + q);
    var snaps = await Promise.all(keys.map(function (k) { return col.doc(k).get(); }));
    return { db: db, uid: uid, snaps: snaps };
  }

  function applyLoaded(r) {
    var s = r.snaps;
    var set = s[0].exists ? s[0].data() : null;
    if (set && Array.isArray(set.bots)) {
      for (var i = 0; i < N; i++) {
        var b = set.bots[i];
        if (b && typeof b.name === "string") state.bots[i] = { name: b.name, instr: typeof b.instr === "string" ? b.instr : "" };
      }
    }
    var ev = s[1].exists ? s[1].data() : null;
    if (ev && Array.isArray(ev.items)) state.events = ev.items;
    for (var j = 0; j < N; j++) {
      var c = s[2 + j].exists ? s[2 + j].data() : null;
      if (c && Array.isArray(c.messages)) {
        // keep anything typed before the load finished
        state.chats[j] = c.messages.concat(state.chats[j]);
      }
    }
    ctx.db = r.db; ctx.uid = r.uid;
    state.storage = "saved";
  }

  /* ---------- helpers ---------- */
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function botName(i) { return state.bots[i].name.trim() || ("Bot " + (i + 1)); }
  function nearBottom(log) { return log.scrollHeight - log.scrollTop - log.clientHeight < 80; }

  /* ---------- render ---------- */
  function renderNote() {
    var n = $("saveNote");
    n.className = "save-note";
    if (state.storage === "saved") n.textContent = "Chats are saved privately to your account.";
    else if (state.storage === "local") n.textContent = "Chats are saved in this browser on this device.";
    else if (state.storage === "memory") { n.textContent = "Not saving. Chats disappear when you close this page."; n.className = "save-note warn"; }
    else if (state.storage === "error") { n.textContent = "A save failed. Recent messages may be lost."; n.className = "save-note warn"; }
    else n.textContent = "Loading your chats…";
  }

  function renderTabs() {
    var box = $("tabs");
    box.replaceChildren();
    state.bots.forEach(function (b, i) {
      var t = h("button", "tab");
      t.type = "button";
      t.setAttribute("role", "tab");
      t.setAttribute("aria-selected", String(i === state.active));
      var d = h("span", "dot"); d.style.background = COLORS[i];
      t.append(d, h("span", "nm", botName(i)));
      if (state.busy[i]) t.append(h("span", "busy", "…"));
      t.onclick = function () {
        if (state.active === i) return;
        state.active = i; state.editing = false; state.confirmClear = false;
        renderAll();
        $("msgInput").focus();
      };
      box.append(t);
    });
  }

  function renderHead() {
    var i = state.active, t = $("botTitle");
    t.replaceChildren(document.createTextNode(botName(i)));
    var sub = i === 0 ? "Tell it what's on your calendar, ask what's coming up" : (state.bots[i].instr.trim() ? "Custom instructions set" : "General assistant");
    t.append(h("span", "sub", sub));
    $("editBtn").textContent = state.editing ? "Close" : "Edit";
    var c = $("clearBtn");
    c.textContent = state.confirmClear ? "Confirm clear" : "Clear chat";
    c.className = "btn" + (state.confirmClear ? " danger" : "");
    c.disabled = state.busy[i] || state.chats[i].length === 0;
  }

  function renderEdit() {
    var box = $("editBox");
    box.hidden = !state.editing;
    box.replaceChildren();
    if (!state.editing) return;
    var i = state.active, b = state.bots[i];
    var f = h("form", "edit");
    var l1 = h("label", null, "Bot name");
    var n = document.createElement("input"); n.id = "editName"; n.value = b.name; n.maxLength = 40;
    l1.append(n);
    var l2 = h("label", null, i === 0 ? "Extra instructions (optional)" : "What should this bot be? (optional)");
    var t = document.createElement("textarea"); t.id = "editInstr"; t.value = b.instr; t.maxLength = 2000;
    t.placeholder = i === 0 ? "Example: keep replies very short" : "Example: You help me plan meals and groceries for the week.";
    l2.append(t);
    var row = h("div", "row");
    var ok = h("button", "btn primary", "Save"); ok.type = "submit";
    var cancel = h("button", "btn", "Cancel"); cancel.type = "button";
    cancel.onclick = function () { state.editing = false; renderHead(); renderEdit(); };
    row.append(ok, cancel);
    f.append(l1, l2, row);
    f.onsubmit = function (e) {
      e.preventDefault();
      state.bots[i] = { name: n.value.trim().slice(0, 40) || ("Bot " + (i + 1)), instr: t.value.trim() };
      state.editing = false;
      saveSettings();
      renderTabs(); renderHead(); renderEdit();
    };
    box.append(f);
    n.focus();
  }

  function renderEvents() {
    var box = $("eventsBox");
    if (state.active !== 0) { box.hidden = true; box.replaceChildren(); return; }
    var wasOpen = box.firstChild ? box.firstChild.open : true;
    box.hidden = false;
    box.replaceChildren();
    var today = ymd(startOfToday());
    var up = state.events.filter(function (e) { return e.date >= today; }).sort(cmpEv);
    var det = h("details", "events");
    det.open = wasOpen;
    det.append(h("summary", null, "Upcoming · " + up.length));
    if (!up.length) {
      det.append(h("div", "ev-empty", "Nothing saved yet. Tell this bot something like \"Dentist next Friday at 2pm\" and it will show up here."));
    } else {
      var list = h("div", "ev-list");
      var lastDate = null, grp = null;
      up.forEach(function (e) {
        if (e.date !== lastDate) {
          lastDate = e.date;
          grp = h("div", "ev-day");
          var d = parseYmd(e.date);
          grp.append(h("h3", null, d ? dayLabel(d) : e.date));
          list.append(grp);
        }
        var row = h("div", "ev");
        row.append(h("span", "tm", e.time ? fmtTime(e.time) : "All day"));
        var mid = h("div", "ti", e.title);
        if (e.notes) mid.append(document.createElement("br"), h("span", "no", e.notes));
        row.append(mid);
        var x = h("button", null, "×"); x.type = "button";
        x.setAttribute("aria-label", "Remove " + e.title);
        x.onclick = function () {
          state.events = state.events.filter(function (z) { return z.id !== e.id; });
          saveEvents(); renderEvents();
        };
        row.append(x);
        grp.append(row);
      });
      det.append(list);
    }
    box.append(det);
  }
  function cmpEv(a, b) {
    var ka = a.date + " " + (a.time || ""), kb = b.date + " " + (b.time || "");
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }

  function renderLog() {
    var log = $("log"), i = state.active;
    log.replaceChildren();
    var msgs = state.chats[i];
    if (!msgs.length && !state.busy[i]) {
      var e = h("div", "empty");
      e.append(h("div", null, i === 0
        ? "Your calendar bot. Tell it about events and it remembers them."
        : "A blank chat. Use Edit to rename this bot and tell it what it's for."));
      var chips = h("div", "chips");
      var ideas = i === 0
        ? ["Dentist next Friday at 2pm", "What do I have this week?"]
        : ["Hi! What can you help me with?"];
      ideas.forEach(function (s) {
        var c = h("button", "chip", s); c.type = "button";
        c.onclick = function () { $("msgInput").value = s; $("msgInput").focus(); autosize(); };
        chips.append(c);
      });
      e.append(chips);
      log.append(e);
    }
    msgs.forEach(function (m) { log.append(h("div", "msg " + m.r, m.t)); });
    if (state.busy[i]) {
      var live = h("div", "msg a live", state.pending[i] || "Thinking…");
      live.id = "liveBubble";
      log.append(live);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderComposer() {
    var b = state.busy[state.active];
    $("sendBtn").hidden = b;
    $("stopBtn").hidden = !b;
  }
  function renderAll() {
    renderNote(); renderTabs(); renderHead(); renderEdit(); renderEvents(); renderLog(); renderComposer();
  }

  /* ---------- calendar tools ---------- */
  function newId() { return "e_" + Math.random().toString(36).slice(2, 8); }
  function validDate(s) { if (!parseYmd(s)) throw new Error("date must be a real date in YYYY-MM-DD format"); return s; }
  function validTime(t) {
    if (t == null || t === "") return "";
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t));
    if (!m || +m[1] > 23 || +m[2] > 59) throw new Error("time must be 24-hour HH:MM");
    return pad(+m[1]) + ":" + m[2];
  }
  function calendarTools() {
    return [
      {
        name: "add_event",
        description: "Save a new event to the user's calendar. Returns the new event id. Call once per event.",
        inputSchema: { type: "object", properties: {
          title: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD" },
          time: { type: "string", description: "24-hour HH:MM. Leave out for an all-day event." },
          notes: { type: "string" }
        }, required: ["title", "date"] },
        execute: function (inp) {
          if (state.events.length >= 500) throw new Error("calendar is full");
          var title = String(inp.title || "").trim().slice(0, 200);
          if (!title) throw new Error("title is required");
          var ev = { id: newId(), title: title, date: validDate(String(inp.date || "")), time: validTime(inp.time), notes: String(inp.notes || "").trim().slice(0, 500) };
          state.events.push(ev);
          saveEvents(); renderEvents();
          return "Saved " + ev.id;
        }
      },
      {
        name: "update_event",
        description: "Change fields of an existing event by id. Only pass the fields that change. Pass time as an empty string to make it all-day.",
        inputSchema: { type: "object", properties: {
          id: { type: "string" }, title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" },
          time: { type: "string" }, notes: { type: "string" }
        }, required: ["id"] },
        execute: function (inp) {
          var ev = state.events.find(function (e) { return e.id === inp.id; });
          if (!ev) throw new Error("no event with that id");
          if (inp.title != null) { var t = String(inp.title).trim().slice(0, 200); if (!t) throw new Error("title cannot be empty"); ev.title = t; }
          if (inp.date != null) ev.date = validDate(String(inp.date));
          if (inp.time != null) ev.time = validTime(inp.time);
          if (inp.notes != null) ev.notes = String(inp.notes).trim().slice(0, 500);
          saveEvents(); renderEvents();
          return "Updated " + ev.id;
        }
      },
      {
        name: "remove_event",
        description: "Delete an event from the calendar by id.",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        execute: function (inp) {
          var n = state.events.length;
          state.events = state.events.filter(function (e) { return e.id !== inp.id; });
          if (state.events.length === n) throw new Error("no event with that id");
          saveEvents(); renderEvents();
          return "Removed " + inp.id;
        }
      }
    ];
  }

  /* ---------- prompt ---------- */
  function dateTable() {
    var out = [], d = startOfToday();
    for (var k = 0; k < 21; k++) {
      var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k);
      out.push(ymd(x) + " " + WD[x.getDay()] + (k === 0 ? " (today)" : ""));
    }
    return out.join("\n");
  }
  function rules(i, toolsOn) {
    var style = "Write in plain text only: no markdown, no asterisks, no headings. Keep replies short and friendly. This is a private chat page for one person.";
    var b = state.bots[i];
    var extra = b.instr ? "\n\nThe user's own instructions for you:\n" + b.instr : "";
    if (i !== 0) {
      return "You are \"" + botName(i) + "\", one of the user's personal AI assistants. Today is " + todayLong() + ".\n" + style + extra;
    }
    var today = ymd(startOfToday());
    var list = state.events.slice().sort(cmpEv).map(function (e) {
      return e.id + " | " + e.date + (e.time ? " " + e.time : " (all day)") + " | " + e.title + (e.notes ? " | " + e.notes : "");
    }).join("\n") || "(no events saved yet)";
    return "You are \"" + botName(i) + "\", the user's personal calendar assistant. Today is " + todayLong() + " (" + today + ").\n" +
      "You only know the events saved on this page. You cannot see any outside calendar such as Google or Apple Calendar.\n" +
      (toolsOn
        ? "When the user tells you about an event, save it with add_event. Use update_event or remove_event to change or delete. After saving, confirm the exact weekday and date you used, so the user can correct you. If a request is missing the date, ask for it. If a time is missing, save it as all-day.\n"
        : "Event saving is unavailable in this view, so tell the user you can't save events right now.\n") +
      "When the user says things like \"next Friday\" or \"this weekend\", work out the date from this table (local time):\n" + dateTable() + "\n\n" +
      "Saved events (id | date time | title | notes):\n" + list + "\n\n" +
      "When asked what's on a day or week, answer from the saved events, in date order, and say so if there is nothing.\n" + style + extra;
  }
  function buildTurns(i, toolsOn) {
    var msgs = state.chats[i].filter(function (m) { return m.r === "u" || m.r === "a"; }).slice(-MAX_SENT);
    while (msgs.length && msgs[0].r !== "u") msgs.shift();
    var turns = [{ role: "user", content: rules(i, toolsOn) }];
    msgs.forEach(function (m) { turns.push({ role: m.r === "u" ? "user" : "assistant", content: m.t }); });
    return turns;
  }

  /* ---------- sending ---------- */
  var ERR = {
    not_granted: "This page isn't allowed to use Claude. Reload the page and choose Allow when asked.",
    rate_limited: "Too many messages, or your Claude usage limit is reached. Try again in a little while.",
    session_expired: "Your session expired. Sign in again, then send your message again.",
    sampling_disabled: "Claude isn't available for this account.",
    prompt_too_large: "This chat has grown too long. Use Clear chat to start fresh."
  };

  async function send() {
    var i = state.active;
    if (state.busy[i]) return;
    var inp = $("msgInput"), text = inp.value.trim();
    if (!text) return;
    inp.value = ""; autosize();
    state.confirmClear = false;
    state.chats[i].push({ r: "u", t: text, at: Date.now() });
    saveChat(i);
    state.busy[i] = true; state.pending[i] = "";
    var ctl = new AbortController(); state.ctl[i] = ctl;
    renderTabs(); renderHead(); renderLog(); renderComposer();

    var finalText = "", err = null, partial = "";
    try {
      var sample = await sampleP;
      if (!sample) throw { code: "not_granted", message: "unavailable" };
      var opts = {
        cache: false, signal: ctl.signal,
        onText: function (u) {
          state.pending[i] = u.text;
          if (state.active === i) {
            var live = $("liveBubble"), log = $("log");
            if (live) { var stick = nearBottom(log); live.textContent = u.text; if (stick) log.scrollTop = log.scrollHeight; }
          }
        }
      };
      var toolsOn = false;
      if (i === 0) {
        var lim = await sample.limits().catch(function () { return null; });
        if (lim && lim.tools) { toolsOn = true; opts.tools = calendarTools(); opts.modelTier = "quick"; }
      }
      var r = await sample(buildTurns(i, toolsOn), opts);
      finalText = r.text;
    } catch (e) {
      err = e || {};
      partial = (err.text || "").trim();
    }

    state.busy[i] = false; state.pending[i] = ""; state.ctl[i] = null;
    if (!err) {
      state.chats[i].push({ r: "a", t: finalText, at: Date.now() });
    } else {
      if (partial) state.chats[i].push({ r: "a", t: partial, at: Date.now() });
      if (err.code !== "cancelled") {
        state.chats[i].push({ r: "e", t: ERR[err.code] || "Something went wrong and that message didn't get an answer. Send it again to retry.", at: Date.now() });
      }
    }
    saveChat(i);
    renderTabs();
    if (state.active === i) { renderHead(); renderLog(); renderComposer(); }
  }

  /* ---------- wiring ---------- */
  function autosize() {
    var t = $("msgInput");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 160) + "px";
  }
  $("composer").onsubmit = function (e) { e.preventDefault(); send(); };
  $("msgInput").addEventListener("input", autosize);
  $("msgInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  $("stopBtn").onclick = function () { var c = state.ctl[state.active]; if (c) c.abort(); };
  $("editBtn").onclick = function () { state.editing = !state.editing; renderHead(); renderEdit(); };
  $("clearBtn").onclick = function () {
    var i = state.active;
    if (!state.confirmClear) { state.confirmClear = true; renderHead(); return; }
    state.confirmClear = false;
    state.chats[i] = [];
    saveChat(i);
    renderHead(); renderLog();
  };

  /* ---------- start ---------- */
  renderAll();
  var settled = false;
  var timer = setTimeout(function () {
    if (settled) return;
    settled = true; loadLocal(); renderAll();
  }, 10000);
  var started = (window.claude && claude.use) ? loadStorage() : Promise.resolve(null);
  started.then(function (r) {
    if (settled) return;
    settled = true; clearTimeout(timer);
    if (r) { applyLoaded(r); } else { loadLocal(); }
    renderAll();
  }).catch(function () {
    if (settled) return;
    settled = true; clearTimeout(timer);
    loadLocal(); renderAll();
  });
})();
