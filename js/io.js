/* Réseau (avec proxy CORS optionnel), import de flux et exports. */
"use strict";
const proxied = (url) => {
  const p = Store.settings.proxy.trim();
  if (!p) return "";
  return p.includes("{url}") ? p.replace("{url}", encodeURIComponent(url)) : p + encodeURIComponent(url);
};
async function netFetch(url, header) {
  const opts = { cache: "no-store" };
  const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(header || "");
  if (m) opts.headers = { [m[1]]: m[2] };
  const get = async (u) => { const r = await fetch(u, opts); if (!r.ok) throw new Error("HTTP " + r.status); return r; };
  const via = proxied(url), mode = Store.settings.proxyMode;
  if (via && mode === "always") return get(via);
  try { return await get(url); }
  catch (e) {
    if (via && mode === "fallback") return get(via);
    throw new Error(e.message + (e instanceof TypeError ? " — " + T("blocage CORS probable : configurez un proxy (onglet Fichier)") : ""));
  }
}

function runWorker(message, onProgress) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([`(${gtfsWorker})()`], { type: "text/javascript" }));
    const w = new Worker(url);
    const end = () => { w.terminate(); URL.revokeObjectURL(url); };
    w.onerror = (e) => { end(); reject(new Error(e.message)); };
    w.onmessage = ({ data }) => {
      if (data.type === "progress") return onProgress?.(data.msg);
      end();
      data.type === "error" ? reject(new Error(data.msg)) : resolve(data);
    };
    w.postMessage(message);
  });
}
const busy = (msg) => { $("#busy").hidden = !msg; $("#busyMsg").textContent = msg || ""; };

let queue = Promise.resolve();
/* les imports sont traités un par un */
function addFeed(src) {
  queue = queue.then(async () => {
    try {
      const sameId = (f) => f.id === src.id || (src.url && f.url === src.url) || (!src.url && f.name === src.name);
      let blob = src.blob;
      if (!blob && !src.texts) {
        busy(T("Téléchargement de {name}…", { name: src.name || src.url }));
        blob = await (await netFetch(src.url)).blob();
      }
      const name = src.name || decodeURIComponent((src.url || "gtfs").split("?")[0].split("/").filter(Boolean).pop());
      const { feed } = await runWorker(src.texts ? { texts: src.texts, lenient: src.lenient } : { blob }, (m) => busy(`${name} — ${TM(m)}`));
      const old = FEEDS.findIndex(sameId);
      const entry = { id: old >= 0 ? FEEDS[old].id : src.id || "f" + Date.now().toString(36) + Math.floor(Math.random() * 1e4), name, url: src.url || "", blob, texts: src.texts, data: feed, enabled: src.enabled ?? true, added: src.added || Date.now() };
      if (old >= 0) FEEDS[old] = entry; else FEEDS.push(entry);
      await Store.putFeed(entry);
      Store.save();
      feedsChanged(true);
      toast(T("Flux « {name} » chargé.", { name }));
    } catch (e) {
      toast(`${src.name || src.url} : ${TM(e.message)}`, true);
    } finally { busy(""); }
  });
  return queue;
}
function removeFeed(id) {
  const i = FEEDS.findIndex((f) => f.id === id);
  if (i < 0) return;
  FEEDS.splice(i, 1);
  Store.dropFeed(id);
  Store.save();
  feedsChanged();
}
function importFiles(files) {
  for (const f of files) {
    const ext = f.name.split(".").pop().toLowerCase();
    if (ext === "zip") addFeed({ blob: f, name: f.name });
    else if (ext === "geojson" || ext === "kml") importOverlay(f);
    else if (ext === "json") importJson(f);
    else if (DB.EXTS.includes(ext)) DB.importFile(f);
    else if (ext === "pb" || ext === "bin") RT.loadFile(f);
    else toast(T("Format non reconnu : {name}", { name: f.name }), true);
  }
}
/* .json : projet, GeoJSON ou base GTFS statique */
async function importJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (["gtfs-tool", "gtfs-explorer"].includes(data.app)) return importProject(data);
    if (data.type) return importOverlay(file);
    const tables = jsonTables(data);
    if (!tables) return toast(T("Format non reconnu : {name}", { name: file.name }), true);
    busy(T("Lecture de {name}…", { name: file.name }));
    await DB.load(file.name, tables);
  } catch (e) { toast(T("JSON illisible : {m}", { m: TM(e.message) }), true); busy(""); }
}
async function importOverlay(file) {
  try {
    const text = await file.text();
    let g;
    if (file.name.toLowerCase().endsWith(".kml")) g = kmlToGeojson(text);
    else g = JSON.parse(text);
    if (!g.type) throw new Error(T("GeoJSON invalide"));
    const feats = g.type === "FeatureCollection" ? g.features : g.type === "Feature" ? [g] : [{ type: "Feature", properties: {}, geometry: g }];
    S.overlays.push({ name: file.name, features: feats });
    toast(T("Couche « {name} » ajoutée (objets : {n}).", { name: file.name, n: feats.length }));
    setView("map");
    refreshMap();
  } catch (e) { toast(T("Import impossible : {m}", { m: e.message }), true); }
}
function kmlToGeojson(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error(T("KML invalide"));
  const coords = (el) => el.getElementsByTagName("coordinates")[0].textContent.trim().split(/\s+/).map((c) => c.split(",").slice(0, 2).map(Number));
  const features = [];
  for (const pm of doc.getElementsByTagName("Placemark")) {
    const properties = { name: pm.getElementsByTagName("name")[0]?.textContent || "" };
    for (const [tag, make] of [["Point", (e) => ({ type: "Point", coordinates: coords(e)[0] })], ["LineString", (e) => ({ type: "LineString", coordinates: coords(e) })], ["Polygon", (e) => ({ type: "Polygon", coordinates: [...e.getElementsByTagName("LinearRing")].map(coords) })]])
      for (const el of pm.getElementsByTagName(tag)) features.push({ type: "Feature", properties, geometry: make(el) });
  }
  return { type: "FeatureCollection", features };
}
function importProject(p) {
  const s = p.settings || {};
  if (s.accent && !Theme.valid(s.accent)) delete s.accent;
  if (s.lang && !I18n.valid(s.lang)) delete s.lang;
  delete s.valhalla; delete s.overpass;
  if (s.proxy && s.proxy !== Store.settings.proxy && !confirm(T("Ce projet définit le proxy suivant :\n{p}\nLe proxy verra les URL (et clés) que vous consultez. L'utiliser ?", { p: s.proxy }))) delete s.proxy;
  Object.assign(Store.settings, s);
  for (const r of p.rt || []) if (safeUrl(r.url) && !RT.sources.some((x) => x.url === r.url)) RT.sources.push({ ...r, header: "", enabled: false });
  for (const f of p.feeds || []) if (safeUrl(f.url)) addFeed({ url: f.url, name: f.name, enabled: f.enabled });
  refreshLanguage();
  Store.save();
  toast(T("Projet importé. Les flux temps réel sont ajoutés désactivés."));
}

/* ---------- exports ---------- */
const FC = (features) => ({ type: "FeatureCollection", features });
const lineCoords = (shape) => { const c = F.shapes[shape].c, out = []; for (let i = 0; i < c.length; i += 2) out.push([c[i], c[i + 1]]); return out; };
function routeFeatures(filter) {
  const seen = new Set(), out = [];
  F.patterns.forEach((p) => {
    const k = p.route + "/" + p.shape;
    if (seen.has(k) || !filter(p.route)) return;
    seen.add(k);
    const r = F.routes[p.route];
    out.push({ type: "Feature", geometry: { type: "LineString", coordinates: lineCoords(p.shape) }, properties: { r: p.route, color: r.col, route_id: r.id, route_short_name: r.short, route_long_name: r.long, stroke: r.col } });
  });
  return out;
}
const stopFeature = (i) => { const s = F.stops[i]; return { type: "Feature", geometry: { type: "Point", coordinates: [s.lon, s.lat] }, properties: { i, name: s.name, stop_id: s.id, stop_code: s.code } }; };
function stopFeatures() {
  const out = [];
  F.stops.forEach((s, i) => { if (s.type === 0 && F.stopPats[i].length && [...F.stopRoutes[i]].some(routeShown)) out.push(stopFeature(i)); });
  return out;
}
function toKml(features) {
  const c = (pts) => pts.map((p) => p[0] + "," + p[1]).join(" ");
  const kmlColor = (h) => "ff" + h.slice(5, 7) + h.slice(3, 5) + h.slice(1, 3);
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${features.map((f) => {
    const p = f.properties, g = f.geometry;
    return g.type === "Point"
      ? `<Placemark><name>${esc(p.name)}</name><Point><coordinates>${c([g.coordinates])}</coordinates></Point></Placemark>`
      : `<Placemark><name>${esc(p.route_short_name || p.route_long_name)}</name><Style><LineStyle><color>${kmlColor(p.color)}</color><width>3</width></LineStyle></Style><LineString><coordinates>${c(g.coordinates)}</coordinates></LineString></Placemark>`;
  }).join("")}</Document></kml>`;
}
function toGpx() {
  const wpt = stopFeatures().map((f) => `<wpt lat="${f.geometry.coordinates[1]}" lon="${f.geometry.coordinates[0]}"><name>${esc(f.properties.name)}</name></wpt>`);
  const trk = routeFeatures(routeShown).map((f) => `<trk><name>${esc(f.properties.route_short_name || f.properties.route_long_name)}</name><trkseg>${f.geometry.coordinates.map((c) => `<trkpt lat="${c[1]}" lon="${c[0]}"/>`).join("")}</trkseg></trk>`);
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="GTFS Tool" xmlns="http://www.topografix.com/GPX/1/1">${wpt.join("")}${trk.join("")}</gpx>`;
}
function vehicleFeatures() {
  const th = vehicles().map((v) => {
    const st = runState(v.i, v.t), r = F.routes[st.tr.route];
    return { type: "Feature", geometry: { type: "Point", coordinates: st.pos }, properties: { kind: "theorique", route: r.name, trip_id: st.tr.id, delay_s: v.rt?.delayAt(v.t) ?? null } };
  });
  return [...th, ...RT.vehicleFeatures().map((f) => ({ ...f, properties: { kind: "temps_reel", ...f.properties } }))];
}
async function doExport(kind) {
  if (kind === "project") {
    const snap = Store.snapshot(true);
    return download(`gtfs-tool-${T("projet")}.json`, JSON.stringify({ app: "gtfs-tool", version: APP_VERSION, ...snap }, null, 2), "application/json");
  }
  if (kind.startsWith("db-")) return DB.export(kind.slice(3));
  if (!F) return toast(T("Aucun flux actif."), true);
  const geo = (name, feats) => download(name, JSON.stringify(FC(feats)), "application/geo+json");
  if (kind === "geojson") geo(T("reseau") + ".geojson", [...routeFeatures(routeShown), ...stopFeatures()]);
  else if (kind === "geojson-lines") geo(T("lignes|file") + ".geojson", routeFeatures(routeShown));
  else if (kind === "geojson-stops") geo(T("arrets") + ".geojson", stopFeatures());
  else if (kind === "geojson-veh") geo(`${T("vehicules")}-${dIso(S.date)}-${hm(S.time).replace(":", "h")}.geojson`, vehicleFeatures());
  else if (kind === "kml") download(T("reseau") + ".kml", toKml([...routeFeatures(routeShown), ...stopFeatures()]), "application/vnd.google-earth.kml+xml");
  else if (kind === "gpx") download(T("reseau") + ".gpx", toGpx(), "application/gpx+xml");
  else if (kind.startsWith("csv-")) { const t = Tables.build(kind.slice(4)); download(kind.slice(4) + ".csv", toCsv(t.cols, t.rows.map((r) => r.v)), "text/csv"); }
  else if (kind === "health") download(T("sante-flux") + ".json", JSON.stringify(Health.all().map((h) => ({ feed: h.feed.name, score: h.score, checks: h.checks.map((c) => ({ ...c, title: T(c.title), help: undefined })) })), null, 2), "application/json");
  else if (kind === "rt") download(T("temps-reel") + ".json", JSON.stringify(RT.snapshot(), null, 2), "application/json");
  else if (kind === "png") {
    setView("map");
    map.once("render", () => map.getCanvas().toBlob((b) => download(T("carte") + ".png", b)));
    map.triggerRepaint();
  } else if (kind === "gtfs" || kind === "gtfs-filtered") {
    for (const feed of F.feeds) {
      const blob = feed.blob || (await runWorker({ build: Object.entries(feed.texts) })).blob;
      const base = DB.baseName(feed.name);
      if (kind === "gtfs") { download(base + ".zip", blob); continue; }
      const routes = F.routes.map((r, i) => [r, i]).filter(([r, i]) => F.feeds[r.fi] === feed && routeShown(i)).map(([r]) => r.id);
      if (!routes.length) continue;
      try {
        const res = await runWorker({ blob, filter: { routes } }, (m) => busy(TM(m)));
        download(base + "-" + T("filtre") + ".zip", res.blob);
      } catch (e) { toast(TM(e.message), true); }
      busy("");
    }
  }
}

/* ---------- démo fictive ---------- */
const DEMO_ROUTES = { A: "Ouest - Est", B: "Nord - Sud", C1: "Diagonale", C2: "Circulaire" };
/* retraduit les noms du réseau fictif déjà chargé */
function localizeDemo(f) {
  f.name = T("Démo (fictive)");
  for (const a of f.data.agencies) a.name = T("Réseau Démo (fictif)");
  for (const r of f.data.routes) if (DEMO_ROUTES[r.id]) r.long = T(DEMO_ROUTES[r.id]);
}
function demoFeed() {
  const t = {
    "agency.txt": `agency_id,agency_name,agency_url,agency_timezone\nD,${T("Réseau Démo (fictif)")},https://example.org,Europe/Paris\n`,
    "routes.txt": `route_id,agency_id,route_short_name,route_long_name,route_type,route_color\nA,D,A,${T(DEMO_ROUTES.A)},0,E8590C\nB,D,B,${T(DEMO_ROUTES.B)},1,7048E8\nC1,D,C1,${T(DEMO_ROUTES.C1)},3,1971C2\nC2,D,C2,${T(DEMO_ROUTES.C2)},3,2B8A3E\n`,
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
    "calendar_dates.txt": "service_id,date,exception_type\n",
    "fare_attributes.txt": "fare_id,price,currency_type,payment_method,transfers,agency_id\nUNITE,1.80,EUR,0,1,D\nJOUR,5.00,EUR,1,,D\n",
    "fare_rules.txt": "fare_id,route_id\nUNITE,A\nUNITE,B\nUNITE,C1\nUNITE,C2\n",
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon,wheelchair_boarding\n",
    "trips.txt": "route_id,service_id,trip_id,direction_id,shape_id,block_id\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
    "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n",
  };
  const y = new Date().getFullYear();
  t["calendar.txt"] += `SEM,1,1,1,1,1,0,0,${y - 1}0101,${y + 1}1231\nWE,0,0,0,0,0,1,1,${y - 1}0101,${y + 1}1231\n`;
  for (const yy of [y, y + 1]) t["calendar_dates.txt"] += `SEM,${yy}1225,2\nWE,${yy}1225,1\n`;
  const C = [4.85, 45.76];
  const lines = {
    A: (u) => [C[0] - 0.06 + 0.12 * u, C[1] + 0.008 * Math.sin(u * 7)],
    B: (u) => [C[0] + 0.009 * Math.sin(u * 5), C[1] + 0.045 - 0.09 * u],
    C1: (u) => [C[0] - 0.045 + 0.09 * u, C[1] - 0.032 + 0.064 * u + 0.006 * Math.sin(u * 9)],
    C2: (u) => [C[0] + 0.033 * Math.cos(u * 2 * Math.PI), C[1] + 0.023 * Math.sin(u * 2 * Math.PI)],
  };
  const hhmm = (s) => pad(Math.floor(s / 3600)) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
  for (const [r, fn] of Object.entries(lines)) {
    const n = 13;
    for (let k = 0; k <= 120; k++) { const [x, yy] = fn(k / 120); t["shapes.txt"] += `${r}_0,${yy.toFixed(6)},${x.toFixed(6)},${k}\n${r}_1,${yy.toFixed(6)},${x.toFixed(6)},${120 - k}\n`; }
    for (let k = 0; k < n; k++) { const [x, yy] = fn(k / (n - 1)); t["stops.txt"] += `${r}${k},${r === "C2" ? "Boulevard" : "Station"} ${r}-${k + 1},${yy.toFixed(6)},${x.toFixed(6)},1\n`; }
    const headway = r === "B" ? 300 : r === "A" ? 420 : 720;
    for (const [svc, factor] of [["SEM", 1], ["WE", 2]]) for (const dir of [0, 1]) for (let s = 5 * 3600 + dir * 120, j = 0; s < 25 * 3600; s += headway * factor, j++) {
      const id = `${r}_${svc}_${dir}_${j}`;
      t["trips.txt"] += `${r},${svc},${id},${dir},${r}_${dir},${r}-${j % 6}-${dir}\n`;
      for (let k = 0; k < n; k++) { const at = s + k * 120; t["stop_times.txt"] += `${id},${hhmm(at)},${hhmm(at + (k && k < n - 1 ? 20 : 0))},${r}${dir ? n - 1 - k : k},${k}\n`; }
    }
  }
  /* correspondances entre lignes proches (moins de 700 m) */
  const stops = t["stops.txt"].trim().split("\n").slice(1).map((l) => l.split(",")).map(([id, name, lat, lon]) => ({ id, name, lat: +lat, lon: +lon }));
  t["transfers.txt"] = "from_stop_id,to_stop_id,transfer_type,min_transfer_time\n";
  for (const a of stops) for (const b of stops) {
    const d = Planner.dist(a, b);
    if (a.name.split("-")[0] !== b.name.split("-")[0] && d < 700) t["transfers.txt"] += `${a.id},${b.id},2,${Math.round(d / 1.0)}\n`;
  }
  return t;
}
