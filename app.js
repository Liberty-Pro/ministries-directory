// Ministries Directory: renders window.DIRECTORY (from data.js, built by build_data.py) into five
// views chosen by the URL hash: #ministries, #people, #councils, #mass, #issues. Deep links:
// #m-<slug> opens a ministry card, #p-<slug> opens a person card.
(function () {
  "use strict";
  const D = window.DIRECTORY;
  const $ = (s, el = document) => el.querySelector(s);
  const main = $("#main");
  if (!D) { main.innerHTML = '<p class="empty">data.js is missing. Run <code>python build_data.py</code>.</p>'; return; }

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const key = (name) => name.toLowerCase().replace(/[^a-z]/g, "");
  const digits = (s) => String(s || "").replace(/\D/g, "");
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  // One color per category (stable order of first appearance).
  const PALETTE = ["#6c3fb0", "#2f8450", "#c2571d", "#1f6fb2", "#b0306a", "#8a6d12", "#0f8a8a", "#5b5f97", "#a33b3b", "#4c7a2a"];
  const categories = [];
  D.ministries.forEach((m) => { if (!categories.includes(m.category)) categories.push(m.category); });
  categories.sort();
  const catColor = Object.fromEntries(categories.map((c, i) => [c, PALETTE[i % PALETTE.length]]));

  // ---------- people index (everyone across ministries + councils) ----------
  const people = new Map();
  const getPerson = (name) => {
    const k = key(name);
    if (!people.has(k)) people.set(k, { name, phones: new Set(), emails: new Set(), roles: [], councils: [] });
    return people.get(k);
  };
  D.ministries.forEach((m) => m.people.forEach((p) => {
    if (p.isTitle) return;
    const P = getPerson(p.name);
    if (p.phone) P.phones.add(p.phone);
    if (p.email) P.emails.add(p.email);
    P.roles.push({ ministry: m, title: p.title, role: p.role });
  }));
  Object.entries(D.councils || {}).forEach(([cname, members]) => members.forEach((c) => {
    const P = getPerson(c.name);
    if (c.phone) P.phones.add(c.phone);
    if (c.email) P.emails.add(c.email);
    P.councils.push({ council: cname, roles: c.roles });
  }));
  // Sort by last name ("Carol & Joe Thibault" -> Thibault, "Fr. X Y" -> Y).
  const lastName = (n) => { const w = n.replace(/\(.*?\)/g, "").trim().split(/\s+/); return (w.length > 1 ? w[w.length - 1] + " " + n : n).toLowerCase(); };
  const peopleList = [...people.values()].sort((a, b) => lastName(a.name).localeCompare(lastName(b.name)));

  // ---------- icons & contact bits ----------
  const ICON = {
    call: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>',
  };
  const actions = (phone, email) =>
    (phone ? `<a class="act" href="tel:+1${digits(phone)}" title="Call ${esc(phone)}" aria-label="Call">${ICON.call}</a>` +
             `<a class="act" href="sms:+1${digits(phone)}" title="Text ${esc(phone)}" aria-label="Text">${ICON.text}</a>` : "") +
    (email ? `<a class="act" href="mailto:${esc(email)}" title="Email ${esc(email)}" aria-label="Email">${ICON.mail}</a>` : "");

  // ---------- state ----------
  const state = { view: "ministries", q: "", cat: null, openOnly: false, sched: "", role: "" };
  const qInput = $("#q"), clearBtn = $("#clear");

  // Highlight search words inside already-escaped text.
  const terms = () => norm(state.q).split(/\s+/).filter(Boolean);
  const hl = (text) => {
    // Split the raw text on matches first, then escape each piece, so a search like "amp"
    // can never land inside an HTML entity.
    const t = terms().filter((w) => w.length > 1);
    if (!t.length) return esc(text);
    const re = new RegExp("(" + t.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    return String(text ?? "").split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join("");
  };
  // Every word must appear somewhere in the haystack (phone digits also match).
  const matches = (hay) => {
    const t = terms(); if (!t.length) return true;
    const h = norm(hay), hd = digits(hay);
    return t.every((w) => h.includes(w) || (digits(w).length >= 3 && hd.includes(digits(w))));
  };
  const ministryHay = (m) => [m.name, m.category, ...m.notes, ...m.people.flatMap((p) => [p.name, p.role, p.title, p.phone, p.email])].join(" ");
  const personHay = (P) => [P.name, ...P.phones, ...P.emails, ...P.roles.map((r) => r.ministry.name + " " + r.role), ...P.councils.flatMap((c) => [c.council, ...c.roles])].join(" ");

  // ---------- renderers ----------
  function personRow(p) {
    const label = p.isTitle ? "" : `<button type="button" data-goto-person="${esc(slug(p.name))}" title="See everything ${esc(p.name)} leads">${hl(p.name)}</button>`;
    const role = `<b>${esc(p.title)}</b>${p.role ? " · " + hl(p.role) : ""}`;
    const det = [p.phone && `<a href="tel:+1${digits(p.phone)}">${hl(p.phone)}</a>`, p.email && `<a href="mailto:${esc(p.email)}">${hl(p.email)}</a>`].filter(Boolean).join("");
    return `<div class="person">
      <div><div class="nm">${p.isTitle ? hl(p.name) : label}</div><div class="rl">${role}</div></div>
      <div class="acts">${actions(p.phone, p.email)}</div>
      ${det ? `<div class="det">${det}</div>` : ""}
    </div>`;
  }
  function ministryCard(m) {
    const notes = m.notes.map((n) => `<div class="note${/open|No contact/.test(n) ? "" : " plain"}">${hl(n)}</div>`).join("");
    return `<article class="card${m.open ? " open" : ""}" id="m-${slug(m.name)}" style="--c:${catColor[m.category]}">
      <h3>${hl(m.name)}${m.open ? '<span class="badge">Needs a leader</span>' : ""}</h3>
      <div class="cat">${esc(m.category)}</div>
      ${m.people.map(personRow).join("")}${notes}
    </article>`;
  }

  // ---------- Mass teams (lectors / extraordinary ministers / ushers) ----------
  const MASS = D.mass || [];
  const MASS_ROLES = ["Lectors", "Extraordinary Ministers", "Ushers"];
  const ROLE_COLOR = { "Lectors": "#1f6fb2", "Extraordinary Ministers": "#2f8450", "Ushers": "#c2571d" };
  const ROLE_ONE = { "Lectors": "Lector", "Extraordinary Ministers": "Extraordinary Minister", "Ushers": "Usher" };
  // Where else each person serves in the same role, so "also Sunday 9am" can be shown.
  const massElsewhere = new Map();
  MASS.forEach((s) => MASS_ROLES.forEach((r) => (s.roles[r] || []).forEach((p) => {
    const k = r + "|" + key(p.name); if (!massElsewhere.has(k)) massElsewhere.set(k, []);
    massElsewhere.get(k).push(s.short);
  })));
  const massPeople = new Set(MASS.flatMap((s) => MASS_ROLES.flatMap((r) => (s.roles[r] || []).map((p) => key(p.name)))));

  function massRow(p, role, sched) {
    const also = (massElsewhere.get(role + "|" + key(p.name)) || []).filter((n) => n !== sched.short);
    const det = [p.phone && `<a href="tel:+1${digits(p.phone)}">${hl(p.phone)}</a>`, p.email && `<a href="mailto:${esc(p.email)}">${hl(p.email)}</a>`].filter(Boolean).join("");
    return `<div class="person">
      <div><div class="nm">${hl(p.name)}</div>
        ${(!p.trained || also.length) ? `<div class="rl">${p.trained ? "" : '<span class="untrained">Not yet trained</span>'}${!p.trained && also.length ? " · " : ""}${also.length ? "Also " + esc(also.join(", ")) : ""}</div>` : ""}</div>
      <div class="acts">${actions(p.phone, p.email)}</div>
      ${det ? `<div class="det">${det}</div>` : ""}
    </div>`;
  }
  function renderMass() {
    if (!MASS.length) return '<p class="empty">No Mass team rosters in the data. Add private/LectEmUs_Dir.xlsx and run <code>python build_data.py</code>.</p>';
    const blocks = MASS.filter((s) => !state.sched || s.short === state.sched).map((s) => {
      const cards = MASS_ROLES.filter((r) => !state.role || r === state.role).map((r) => {
        const all = s.roles[r] || [];
        const list = all.filter((p) => matches([p.name, p.phone, p.email, r].join(" ")));
        return { r, all, list };
      }).filter((c) => c.all.length && c.list.length);
      const total = cards.reduce((n, c) => n + c.list.length, 0);
      return { s, cards, total };
    }).filter((b) => b.cards.length);
    if (!blocks.length) return `<p class="empty">No one matches${state.q ? ` “${esc(state.q)}”` : ""}.</p>`;
    return `<p class="count">${massPeople.size} people serve across these teams. Lectors, extraordinary ministers and ushers are listed by Mass, A to Z by last name.</p>` +
      blocks.map(({ s, cards }) => `<h2 class="group" id="mass-${slug(s.short)}">${esc(s.name)}</h2>
        <div class="grid mass${state.role ? " one" : ""}">${cards.map(({ r, all, list }) => `<article class="card" style="--c:${ROLE_COLOR[r]}">
          <h3>${esc(r)} <span class="n">${list.length === all.length ? all.length : list.length + " of " + all.length}</span></h3>
          <div class="cat">${all.filter((p) => p.trained).length} of ${all.length} trained</div>
          <div class="people-cols">${list.map((p) => massRow(p, r, s)).join("")}</div></article>`).join("")}</div>`).join("");
  }

  function renderChips() {
    const chips = $("#chips");
    if (state.view === "mass" && MASS.length) {
      chips.hidden = false;
      chips.innerHTML =
        `<button class="chip" type="button" data-ms="" aria-pressed="${!state.sched}">All Masses</button>` +
        MASS.map((s) => `<button class="chip" type="button" data-ms="${esc(s.short)}" aria-pressed="${state.sched === s.short}">${esc(s.short)}</button>`).join("") +
        `<span class="chipsep" aria-hidden="true"></span>` +
        `<button class="chip" type="button" data-mr="" aria-pressed="${!state.role}">All roles</button>` +
        MASS_ROLES.map((r) => `<button class="chip" type="button" data-mr="${esc(r)}" style="--c:${ROLE_COLOR[r]}" aria-pressed="${state.role === r}"><span class="sw"></span>${esc(r)}</button>`).join("");
      return;
    }
    if (state.view !== "ministries") { chips.hidden = true; return; }
    chips.hidden = false;
    const openCount = D.ministries.filter((m) => m.open).length;
    chips.innerHTML =
      `<button class="chip" type="button" data-cat="" aria-pressed="${!state.cat && !state.openOnly}">All ${D.ministries.length}</button>` +
      categories.map((c) => `<button class="chip" type="button" data-cat="${esc(c)}" style="--c:${catColor[c]}" aria-pressed="${state.cat === c}"><span class="sw"></span>${esc(c)} ${D.ministries.filter((m) => m.category === c).length}</button>`).join("") +
      (openCount ? `<button class="chip open-f" type="button" data-open="1" aria-pressed="${state.openOnly}">Needs a leader ${openCount}</button>` : "");
  }

  function renderMinistries() {
    const list = D.ministries.filter((m) => (!state.cat || m.category === state.cat) && (!state.openOnly || m.open) && matches(ministryHay(m)));
    if (!list.length) return `<p class="empty">No ministries match${state.q ? ` “${esc(state.q)}”` : ""}.</p>`;
    const groups = categories.map((c) => [c, list.filter((m) => m.category === c)]).filter(([, l]) => l.length);
    return `<p class="count">Showing ${list.length} of ${D.ministries.length} ministries. Tap a name to see everything that person leads.</p>` +
      groups.map(([c, l]) => `<h2 class="group" id="cat-${slug(c)}" style="--c:${catColor[c]}"><span class="sw"></span>${esc(c)} <span class="n">${l.length}</span></h2>
        <div class="grid">${l.map(ministryCard).join("")}</div>`).join("");
  }

  function personCard(P) {
    const phone = [...P.phones][0], email = [...P.emails][0];
    const det = [...[...P.phones].map((p) => `<a href="tel:+1${digits(p)}">${hl(p)}</a>`), ...[...P.emails].map((e) => `<a href="mailto:${esc(e)}">${hl(e)}</a>`)].join("");
    const items = P.roles.map((r) => `<li><a href="#m-${slug(r.ministry.name)}" style="--c:${catColor[r.ministry.category]}"><span class="sw"></span>${hl(r.ministry.name)} <span class="t">${esc(r.title)}${r.role ? " · " + esc(r.role) : ""}</span></a></li>`)
      .concat(P.councils.map((c) => `<li><a href="#councils"><span class="sw" style="--c:var(--accent)"></span>${esc(c.council)}${c.roles.length ? ` <span class="t">${hl(c.roles.join(", "))}</span>` : ""}</a></li>`)).join("");
    const total = P.roles.length;
    return `<article class="pcard" id="p-${slug(P.name)}">
      <div class="top"><div><h3>${hl(P.name)}</h3>${total > 2 ? `<div class="many">Leads in ${total} ministries</div>` : ""}<div class="det">${det}</div></div>
      <div class="acts">${actions(phone, email)}</div></div>
      <ul>${items}</ul>
    </article>`;
  }
  function renderPeople() {
    const list = peopleList.filter((P) => matches(personHay(P)));
    if (!list.length) return `<p class="empty">No people match “${esc(state.q)}”.</p>`;
    const byLetter = new Map();
    list.forEach((P) => { const L = lastName(P.name)[0].toUpperCase(); if (!byLetter.has(L)) byLetter.set(L, []); byLetter.get(L).push(P); });
    const letters = [...byLetter.keys()];
    return `<p class="count">${list.length} people, sorted by last name. Each card lists every ministry and council they're on.</p>
      <div class="letters">${letters.map((L) => `<a href="#people" data-letter="${L}">${L}</a>`).join("")}</div>` +
      letters.map((L) => `<h2 class="group" id="letter-${L}">${L}</h2><div class="grid">${byLetter.get(L).map(personCard).join("")}</div>`).join("");
  }

  function renderCouncils() {
    const entries = Object.entries(D.councils || {});
    if (!entries.length) return '<p class="empty">No council rosters in the spreadsheet.</p>';
    return entries.map(([name, members]) => {
      const rows = members.filter((c) => matches([c.name, c.email, c.phone, ...c.roles].join(" ")));
      return `<h2 class="group">${esc(name)} <span class="n">${rows.length} members</span></h2>
      <table class="tbl"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Ministries / service</th></tr></thead><tbody>
      ${rows.map((c) => `<tr><td data-l="Name"><a href="#p-${slug(c.name)}"><b>${hl(c.name)}</b></a></td>
        <td data-l="Phone">${c.phone ? `<a href="tel:+1${digits(c.phone)}">${hl(c.phone)}</a>` : ""}</td>
        <td data-l="Email">${c.email ? `<a href="mailto:${esc(c.email)}">${hl(c.email)}</a>` : ""}</td>
        <td class="roles">${hl(c.roles.join(", "))}</td></tr>`).join("")}
      </tbody></table>`;
    }).join("") + (D.councils["Finance Council"] ? "" : '<p class="lede">The Finance Counsel sheet has headers but no names yet, so it isn’t shown.</p>');
  }

  function renderIssues() {
    const list = (D.issues || []).filter((i) => matches([i.type, i.who, i.detail].join(" ")));
    return `<h2 class="group">Possible problems in the spreadsheet</h2>
      <p class="lede">The page shows the sheet exactly as entered. These look inconsistent; fix them in the spreadsheet (if they’re real) and rebuild. Nothing here was changed automatically.</p>
      ${list.length ? `<table class="tbl"><thead><tr><th>Issue</th><th>Who / what</th><th>Details</th></tr></thead><tbody>
      ${list.map((i) => `<tr><td data-l="Issue"><b>${hl(i.type)}</b></td><td data-l="Who">${hl(i.who)}</td><td class="roles">${hl(i.detail)}</td></tr>`).join("")}
      </tbody></table>` : '<p class="empty">Nothing to flag.</p>'}`;
  }

  function render() {
    document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.view === state.view ? "page" : "false"));
    renderChips();
    main.innerHTML = { ministries: renderMinistries, people: renderPeople, councils: renderCouncils, mass: renderMass, issues: renderIssues }[state.view]();
  }

  // ---------- routing ----------
  function flash(el) { if (!el) return; el.scrollIntoView({ behavior: "smooth", block: "start" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  function route() {
    const h = decodeURIComponent(location.hash.slice(1)) || "ministries";
    if (h.startsWith("m-")) {
      state.view = "ministries"; state.cat = null; state.openOnly = false; state.q = ""; qInput.value = ""; clearBtn.hidden = true;
      render(); flash(document.getElementById(h));
    } else if (h.startsWith("p-")) {
      state.view = "people"; state.q = ""; qInput.value = ""; clearBtn.hidden = true;
      render(); flash(document.getElementById(h));
    } else {
      state.view = ["ministries", "people", "councils", "mass", "issues"].includes(h) ? h : "ministries";
      render(); window.scrollTo({ top: 0 });
    }
  }
  window.addEventListener("hashchange", route);

  // ---------- events ----------
  let t;
  qInput.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { state.q = qInput.value.trim(); clearBtn.hidden = !state.q; render(); }, 120); });
  clearBtn.addEventListener("click", () => { qInput.value = ""; state.q = ""; clearBtn.hidden = true; render(); qInput.focus(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== qInput) { e.preventDefault(); qInput.focus(); }
    if (e.key === "Escape" && document.activeElement === qInput) { clearBtn.click(); }
  });
  $("#chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    if (b.dataset.ms !== undefined) { state.sched = b.dataset.ms; render(); return; }
    if (b.dataset.mr !== undefined) { state.role = state.role === b.dataset.mr ? "" : b.dataset.mr; render(); return; }
    if (b.dataset.open) { state.openOnly = !state.openOnly; state.cat = null; }
    else { const c = b.dataset.cat || null; state.cat = state.cat === c ? null : c; state.openOnly = false; }
    render();
  });
  main.addEventListener("click", (e) => {
    const p = e.target.closest("[data-goto-person]");
    if (p) { location.hash = "p-" + p.dataset.gotoPerson; return; }
    const L = e.target.closest("[data-letter]");
    if (L) { e.preventDefault(); flash(document.getElementById("letter-" + L.dataset.letter)); }
  });

  // Theme toggle (remembers choice on this device only).
  const root = document.documentElement, saved = localStorage.getItem("md-theme");
  if (saved) root.dataset.theme = saved;
  $("#theme").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark"; localStorage.setItem("md-theme", root.dataset.theme);
  });

  // ---------- header counts ----------
  const openN = D.ministries.filter((m) => m.open).length;
  $("#sub").textContent = `${D.ministries.length} ministries · ${peopleList.length} people · ${openN} needing a leader · from “${D.source}”, updated ${D.built}`;
  $("#n-m").textContent = D.ministries.length;
  $("#n-p").textContent = peopleList.length;
  $("#n-t").textContent = massPeople.size || "";
  $("#n-i").textContent = (D.issues || []).length || "";

  route();
})();
// Keep jump-to targets clear of the sticky bar, whose height changes as the pills wrap.
(function () {
  const bar = document.querySelector(".bar");
  const set = () => document.documentElement.style.setProperty("--bar-h", bar.offsetHeight + 12 + "px");
  new ResizeObserver(set).observe(bar); set();
})();
