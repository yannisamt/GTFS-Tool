/* Démarrage, navigation, temps et événements. */
"use strict";
const isMapView = () => ["map", "file", "planner"].includes(S.view) || (S.view === "edit" && Editor.section !== "tables");
function setView(view) {
  const was = S.view;
  if (view === "file" && S.view !== "file") S.prev = S.view;
  S.view = view;
  S.tab = view;
  $("#main").dataset.view = view;
  $("#main").classList.toggle("onmap", isMapView());
  renderRibbon();
  renderSide();
  renderView();
  drawJourney();
  if (isMapView()) map?.resize();
  /* la carte de l'édition remplace celle des flux, et inversement */
  if (was === "edit" || view === "edit") refreshMap();
  else if (isMapView()) drawVehicles();
  if (view === "edit" && !Edit.project) Editor.refreshProjects();
  if (was === "edit" && view !== "edit" && Editor.stale) Editor.preview();
}
function renderSide() {
  const el = $("#side");
  el.hidden = !["file", "planner", "edit"].includes(S.view);
  if (S.view === "file") FilePanel.render(el);
  if (S.view === "planner") PlannerUI.render(el);
  if (S.view === "edit") Editor.render(el);
}
function renderView() {
  const el = $("#view"), v = S.view;
  if (isMapView()) return;
  if (v === "edit") { el.dataset.view = v; return Editor.renderGrid(el); }
  const views = { home: Home, tables: Tables, calendar: Calendar, timeline: Timeline, rt: RtView, health: Health };
  const sc = $(".scrollbox", el), top = el.dataset.view === v ? sc?.scrollTop : 0;
  el.dataset.view = v;
  views[v].render(el);
  if (top && $(".scrollbox", el)) $(".scrollbox", el).scrollTop = top;
}
function feedsChanged(added) {
  merge();
  S.sel = S.follow = null;
  $("#insp").classList.remove("open");
  S.mode = S.agency = "";
  Timeline.route = -1; Calendar.cursor = 0; Tables.page = 0; Tables.sort = null;
  RT.rebuild();
  PlannerUI.reset();
  if (F) {
    $("#slider").max = F.maxTime;
    if (added && !runsOn(S.date).length) {
      const ok = [...F.days].filter((d) => d[1]);
      if (ok.length) {
        S.date = (ok.find((d) => d[0] >= S.date) || ok.at(-1))[0]; S.time = 8 * 3600; S.live = false;
        toast(T("Pas de service à la date choisie : affichage du {d}.", { d: dFr(S.date) }));
      }
    }
  }
  renderRibbon(); renderSide(); renderView(); syncClock(); refreshMap();
  if (added) fitAll();
}

/* ---------- temps ---------- */
function syncClock() {
  $("#clock").textContent = hms(S.time) + (S.time >= 86400 ? "⁺¹" : "");
  $("#slider").value = S.time;
  $("#dateLabel").textContent = dFr(S.date);
  const icon = S.playing ? "pause" : "play";
  if ($("#bPlay").dataset.icon !== icon) { $("#bPlay").dataset.icon = icon; $("#bPlay").innerHTML = ic(icon); }
}
function refreshTime() {
  syncClock(); drawVehicles();
  if (S.sel) renderInsp();
  if (S.view === "timeline") Timeline.draw();
}
function setTime(t) { S.live = false; S.time = t; refreshTime(); }
function setDate(d) {
  S.live = false; S.date = d;
  if (S.sel?.type === "trip") closeInsp();
  renderRibbon(); renderView(); refreshTime();
}
function goNow() {
  const n = nowInFeed();
  S.date = n.date; S.time = n.time; S.live = true; S.playing = true;
  renderRibbon(); renderView(); refreshTime();
}
let lastFrame = performance.now(), lastDraw = 0, lastPanel = 0;
function tick(now) {
  const dt = Math.min(1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (F && S.playing) {
    if (S.live) { const n = nowInFeed(); S.time = n.time; if (n.date !== S.date) { S.date = n.date; renderRibbon(); } }
    else {
      S.time += dt * S.speed;
      if (S.time >= Math.max(86400, F.maxTime)) { S.time -= 86400; S.date = addDays(S.date, 1); if (S.follow) closeInsp(); renderRibbon(); renderView(); }
    }
    if (now - lastDraw > (F.runT.length > 40000 ? 200 : 80)) {
      lastDraw = now; syncClock();
      if (isMapView()) drawVehicles();
      if (S.view === "timeline") Timeline.draw();
    }
    if (now - lastPanel > 1000) { lastPanel = now; if (S.sel && !$("#insp").matches(":hover, :focus-within")) renderInsp(); }
  }
  requestAnimationFrame(tick);
}

/* ---------- recherche globale ---------- */
function globalSearch(q) {
  const box = $("#results");
  q = norm(q.trim());
  if (!F || q.length < 1) return (box.hidden = true);
  const routes = F.routes.map((r, i) => [r, i]).filter(([r]) => norm(r.short + " " + r.long + " " + r.id).includes(q)).slice(0, 8);
  const stops = [];
  for (let i = 0; i < F.stops.length && stops.length < 20; i++) { const s = F.stops[i]; if (s.type < 2 && norm(s.name + " " + s.code + " " + s.id).includes(q)) stops.push([s, i]); }
  box.hidden = false;
  box.innerHTML = routes.map(([r, i]) => `<button data-go="route:${i}">${badge(r)} ${esc(r.long)}</button>`).join("") +
    stops.map(([s, i]) => `<button data-go="stop:${i}">${ic("location")} ${esc(s.name)} <span class="mut">${esc(s.id)}</span></button>`).join("") || `<span class="mut pad">${T("Aucun résultat")}</span>`;
}
function go(type, i) {
  if (type === "route") S.hidden.delete(F.routes[i].key);
  if (type === "trip") {
    if (!runsOn(S.date).includes(i)) {
      const s = F.trips[F.runT[i]].svc, d = [...F.days.keys()].find((x) => x >= S.date && activeServices(x)[s]) || [...F.days.keys()].find((x) => activeServices(x)[s]);
      if (d) setDate(d);
    }
    setTime(F.start[i]);
  }
  if (!isMapView()) setView("map");
  refreshMap();
  select(type, i, type === "trip" ? { date: S.date } : {});
}

const ACTIONS = {
  open: () => $("#file").click(), url: urlDialog, demo: () => addFeed({ id: "demo", name: T("Démo (fictive)"), texts: demoFeed() }),
  overlay: () => $("#geoFile").click(), dbimport: () => $("#dbFile").click(), pb: () => $("#pbFile").click(), project: () => $("#projFile").click(),
  clearOverlays: () => { S.overlays = []; refreshMap(); renderRibbon(); renderSide(); },
  storage: storageDialog, proxy: proxyDialog, color: () => Theme.dialog(), about: aboutDialog, routes: routesDialog,
  theme: () => { Store.settings.theme = isDark() ? "light" : "dark"; applySettings(); Store.save(); },
  fit: fitAll, now: () => F && goNow(), prevday: () => setDate(addDays(S.date, -1)), nextday: () => setDate(addDays(S.date, 1)),
  rtadd: () => {
    const url = $("#rtUrl").value.trim();
    if (!safeUrl(url)) return toast(T("Saisissez une URL http(s)."), true);
    RT.add({ url, header: $("#rtHeader").value, feedId: $("#rtFeed").value, interval: +$("#rtInt").value });
    $("#rtUrl").value = ""; $("#rtHeader").value = "";
    if (F) goNow();
    setView("rt");
  },
  rtsim: () => { RT.simulate(); setView("map"); },
  urls: () => { addUrls($("#urls").value); $("#urls").value = ""; },
  catalog: () => Home.search(),
};

function setLanguage(lang) {
  Store.settings.lang = lang;
  Store.save();
  refreshLanguage();
}
/* redessine tout ce qui contient du texte */
function refreshLanguage() {
  Health.cache = new WeakMap();
  Home.hits = "";
  for (const f of FEEDS) if (f.id === "demo" && f.data) localizeDemo(f);
  if (F) merge();
  RT.rebuild();
  $("#results").hidden = true;
  applySettings();
  syncClock(); renderSide(); renderView(); refreshMap();
  if (S.sel) renderInsp();
}
function applySettings() {
  I18n.apply();
  document.documentElement.dataset.theme = Store.settings.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  Theme.apply();
  setBasemap();
  renderRibbon();
  if (S.view === "timeline") Timeline.draw();
}

document.addEventListener("click", (e) => {
  if (!e.target.closest("#search")) $("#results").hidden = true;
  const el = e.target.closest("[data-tab],[data-act],[data-goto],[data-export],[data-rtset],[data-table],[data-sort],[data-page],[data-cal],[data-tl],[data-rt],[data-close],[data-go],[data-run],[data-route],[data-stop],[data-timeline],[data-day],[data-toggle],[data-open],[data-health],[data-remove],[data-url],[data-plan],#drop");
  if (!el) return;
  const d = el.dataset;
  if (el.id === "drop") return $("#file").click();
  if (d.tab) {
    if (d.tab === "file" && S.view === "file") return setView(S.prev || "map");
    return setView(d.tab);
  }
  if (d.plan) return PlannerUI.click(d.plan, el);
  if (d.act) return ACTIONS[d.act]();
  if (d.goto) return setView(d.goto);
  if (d.export) return doExport(d.export);
  if (d.rtset) { RT.settings[d.rtset] = !RT.settings[d.rtset]; renderRibbon(); return RT.changed(); }
  if (d.table) { Tables.current = d.table; Tables.page = 0; Tables.sort = null; Tables.q = ""; renderRibbon(); return renderView(); }
  if (d.sort !== undefined) { const c = +d.sort; Tables.sort = [c, Tables.sort?.[0] === c ? -Tables.sort[1] : 1]; return Tables.body(); }
  if (d.page) { Tables.page += +d.page; return Tables.body(); }
  if (d.cal) {
    if (d.cal === "prev" || d.cal === "next") return Calendar.move(d.cal === "prev" ? -1 : 1);
    Calendar.mode = d.cal; renderRibbon(); return renderView();
  }
  if (d.tl) {
    if (d.tl === "in" || d.tl === "out") return F && Timeline.setZoom(d.tl === "in" ? 1.6 : 1 / 1.6);
    Timeline.mode = d.tl; Timeline.zoom = d.tl === "marey" ? 360 : 90; renderRibbon(); return renderView();
  }
  if (d.rt) {
    const [act, i] = d.rt.split(":");
    if (act === "del") RT.remove(+i); else if (act === "stop") RT.stop(RT.sources[i]); else RT.start(RT.sources[i]);
    Store.save(); return RT.changed();
  }
  if (d.close !== undefined) return closeInsp();
  if (d.toggle) { const f = FEEDS.find((x) => x.id === d.toggle); f.enabled = el.checked; Store.putFeed(f); Store.save(); return feedsChanged(el.checked); }
  if (d.open) { const f = FEEDS.find((x) => x.id === d.open); if (!f.enabled) { f.enabled = true; feedsChanged(); } setView("map"); const i = F.feeds.indexOf(f); return fit(F.stops.filter((s, k) => s.fi === i && F.stopPats[k].length).map((s) => [s.lon, s.lat])); }
  if (d.health) { Health.open.clear(); return setView("health"); }
  if (d.remove) return confirm(T("Retirer ce flux (et sa copie enregistrée) ?")) && removeFeed(d.remove);
  if (d.url) return addFeed({ url: d.url, name: d.name });
  if (!F) return;
  if (d.timeline !== undefined) { Timeline.mode = "marey"; Timeline.zoom = 360; Timeline.route = +d.timeline; return setView("timeline"); }
  if (d.day) { setDate(+d.day); return; }
  if (d.go) { $("#results").hidden = true; const [t, i] = d.go.split(":"); return go(t, +i); }
  if (d.run !== undefined) {
    if (+d.at < S.time || +d.at > S.time + 1800) setTime(Math.max(0, +d.at % 86400));
    if (!isMapView()) setView("map");
    return select("trip", +d.run, { date: +d.date });
  }
  if (d.route !== undefined) { S.hidden.delete(F.routes[+d.route].key); refreshMap(); return select("route", +d.route); }
  if (d.stop !== undefined) return select("stop", +d.stop);
});
document.addEventListener("change", (e) => {
  const k = e.target.dataset.set, v = e.target.value;
  if (!k) return;
  if (k === "basemap") { Store.settings.basemap = v; setBasemap(); return Store.save(); }
  if (k === "lang") return setLanguage(v);
  if (k === "date") return v && setDate(+v.replaceAll("-", ""));
  if (k === "mode") S.mode = v;
  if (k === "agency") S.agency = v;
  if (k === "tlroute") Timeline.route = +v;
  if (k === "tldir") Timeline.dir = v;
  refreshMap(); renderView();
});
let dragDepth = 0;
document.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) document.body.classList.remove("dragging"); });
document.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging"); importFiles([...e.dataTransfer.files]); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeInsp(); $("#results").hidden = true; }
  if ((e.ctrlKey || e.metaKey) && e.key === "o") { e.preventDefault(); $("#file").click(); }
  if (e.code === "Space" && !/INPUT|SELECT|BUTTON|TEXTAREA|SUMMARY/.test(e.target.tagName) && !$("#dialog").open) { e.preventDefault(); $("#bPlay").click(); }
});
addEventListener("resize", () => { if (S.view === "timeline") Timeline.draw(); });

async function init() {
  for (const id of ["file", "geoFile", "pbFile", "projFile", "dbFile"]) $("#" + id).onchange = (e) => { importFiles([...e.target.files]); e.target.value = ""; };
  $("#bPlay").onclick = () => { S.playing = !S.playing; if (!S.playing) S.live = false; syncClock(); };
  $("#slider").oninput = (e) => setTime(+e.target.value);
  $("#speed").onchange = (e) => { S.speed = +e.target.value; S.live = false; };
  $("#q").oninput = (e) => globalSearch(e.target.value);
  $("#q").onfocus = (e) => globalSearch(e.target.value);

  const saved = await Store.read();
  if (saved) { Object.assign(Store.use, saved.use); Object.assign(Store.settings, saved.settings); }
  document.documentElement.dataset.theme = Store.settings.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  I18n.apply();
  initMap();
  Theme.apply();
  setView("home");
  syncClock();
  requestAnimationFrame(tick);

  /* proxy fourni par server.py lorsque l'application est servie par lui */
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !Store.settings.proxy) {
    try { if ((await fetch("proxy")).headers.get("x-gtfs-proxy")) Store.settings.proxy = location.origin + "/proxy?url={url}"; } catch { /* pas de proxy local */ }
  }
  if (Store.use.idb) for (const f of (await Store.savedFeeds()).sort((a, b) => a.added - b.added)) addFeed(f);
  else if (Store.use.local || Store.use.cookie) for (const f of saved?.feeds || []) addFeed(f);
  for (const s of saved?.rt || []) RT.add(s);
  queue = queue.then(() => Editor.start().catch((e) => toast(TM(e.message), true)));
  const hash = new URLSearchParams(location.hash.slice(1));
  for (const u of hash.getAll("url")) if (safeUrl(u)) addFeed({ url: u });
}
init();
