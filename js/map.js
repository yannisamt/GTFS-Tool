/* Carte MapLibre : fonds OSM, tracés, arrêts, véhicules théoriques et temps réel. */
"use strict";
let map = null, styleSeq = 0, hasGlyphs = false;
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const isDark = () => document.documentElement.dataset.theme === "dark";
const blank = () => ({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": isDark() ? "#10161f" : "#eef0f3" } }] });
async function styleFor(k) {
  if (k === "none") return blank();
  if (k === "osm") return { version: 8, glyphs: GLYPHS, sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" } }, layers: [{ id: "osm", type: "raster", source: "osm" }] };
  const res = await fetch("https://tiles.openfreemap.org/styles/" + k, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("style " + res.status);
  return res.json();
}
const currentBasemap = () => Store.settings.basemap || (isDark() ? "dark" : "liberty");
async function setBasemap() {
  if (!map) return;
  const seq = ++styleSeq;
  let st;
  try { st = await styleFor(currentBasemap()); }
  catch { st = blank(); toast(T("Fond de carte indisponible (hors ligne ?)."), true); }
  if (seq !== styleSeq) return;
  hasGlyphs = !!st.glyphs;
  map.setStyle(st, { diff: false });
  map.once("styledata", () => whenReady(addLayers));
}
function whenReady(fn) { try { fn(); } catch { setTimeout(() => whenReady(fn), 80); } }

function addLayers() {
  if (map.getSource("routes")) return;
  for (const id of ["overlay", "routes", "hl", "journey", "stops", "veh", "rtveh"]) map.addSource(id, { type: "geojson", data: FC([]) });
  const L = (l) => map.addLayer(l);
  L({ id: "ov-fill", type: "fill", source: "overlay", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#d6336c", "fill-opacity": 0.15 } });
  L({ id: "ov-line", type: "line", source: "overlay", paint: { "line-color": "#d6336c", "line-width": 2 } });
  L({ id: "ov-pt", type: "circle", source: "overlay", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-color": "#d6336c", "circle-radius": 5 } });
  L({ id: "routes", type: "line", source: "routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 15, 4.5], "line-opacity": 0.8 } });
  L({ id: "hl", type: "line", source: "hl", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 7 } });
  L({ id: "j-case", type: "line", source: "journey", filter: ["==", ["get", "walk"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 11 } });
  L({ id: "j-ride", type: "line", source: "journey", filter: ["==", ["get", "walk"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 7 } });
  L({ id: "j-walk", type: "line", source: "journey", filter: ["==", ["get", "walk"], 1], paint: { "line-color": Theme.accent(), "line-width": 4, "line-dasharray": [1, 1.2] } });
  L({ id: "stops", type: "circle", source: "stops", minzoom: 11, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2, 16, 6], "circle-color": "#fff", "circle-stroke-color": "#333", "circle-stroke-width": 1.3 } });
  L({ id: "stop-sel", type: "circle", source: "stops", filter: ["==", ["get", "i"], -1], paint: { "circle-radius": 9, "circle-color": "#ffd43b", "circle-stroke-color": "#000", "circle-stroke-width": 2 } });
  const sel = (a, b) => ["case", ["==", ["get", "sel"], 1], a, b];
  L({ id: "veh", type: "circle", source: "veh", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, sel(7, 3.5), 14, sel(14, 10)], "circle-color": ["get", "color"], "circle-stroke-color": sel("#ffd43b", "#fff"), "circle-stroke-width": sel(4, 1.5) } });
  L({ id: "rtveh", type: "circle", source: "rtveh", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 4.5, 14, 11], "circle-color": ["get", "color"], "circle-stroke-color": "#12b886", "circle-stroke-width": 3.5 } });
  Editor.addLayers();
  if (hasGlyphs) {
    L({ id: "stop-label", type: "symbol", source: "stops", minzoom: 15, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.1], "text-anchor": "top" }, paint: { "text-color": "#222", "text-halo-color": "#fff", "text-halo-width": 1.5 } });
    for (const src of ["veh", "rtveh"]) L({ id: src + "-label", type: "symbol", source: src, minzoom: 12.5, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 10, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": ["get", "fg"] } });
  }
  refreshMap();
}
function refreshMap() {
  if (!map?.getSource("routes")) return;
  const flux = F && S.view !== "edit";
  map.getSource("overlay").setData(FC(S.overlays.flatMap((o) => o.features)));
  map.getSource("routes").setData(FC(flux ? routeFeatures(routeShown) : []));
  map.getSource("stops").setData(FC(flux ? stopFeatures() : []));
  highlight();
  drawVehicles();
  drawJourney();
  Editor.draw();
}
function selectedRoute() {
  if (!F || !S.sel) return -1;
  if (S.sel.type === "route") return S.sel.i;
  if (S.sel.type === "trip" && S.view !== "planner") return F.trips[F.runT[S.sel.i]].route;
  return -1;
}
function highlight() {
  if (!map?.getSource("hl")) return;
  const route = selectedRoute();
  map.getSource("hl").setData(FC(route < 0 ? [] : routeFeatures((r) => r === route)));
  map.setPaintProperty("routes", "line-opacity", S.view === "planner" && PlannerUI.current() ? 0.12 : route < 0 ? 0.8 : 0.18);
  map.setFilter("stop-sel", ["==", ["get", "i"], S.sel?.type === "stop" ? S.sel.i : -1]);
}
function drawVehicles() {
  if (S.view === "edit") { map?.getSource("veh")?.setData(FC([])); map?.getSource("rtveh")?.setData(FC([])); return; }
  const count = $("#count");
  if (!F) { count.textContent = T("Aucun flux actif."); map?.getSource("veh")?.setData(FC([])); map?.getSource("rtveh")?.setData(FC([])); return; }
  if (!map?.getSource("veh")) return;
  let followPos = null;
  const list = RT.settings.showTheo ? vehicles() : [];
  const features = list.map((v) => {
    const st = runState(v.i, v.t), r = F.routes[st.tr.route];
    const sel = S.follow && S.follow.i === v.i && S.follow.date === v.date;
    if (sel) followPos = st.pos;
    return { type: "Feature", geometry: { type: "Point", coordinates: st.pos }, properties: { i: v.i, date: v.date, color: r.col, fg: r.fg, name: r.name.slice(0, 5), sel: sel ? 1 : 0 } };
  });
  map.getSource("veh").setData(FC(features));
  const real = RT.settings.showVehicles ? RT.vehicleFeatures() : [];
  map.getSource("rtveh").setData(FC(real));
  if (followPos && S.follow.center && isMapView()) map.jumpTo({ center: followPos });
  count.textContent = T("Véhicules théoriques : {n}", { n: nf(list.length) }) + (real.length ? " · " + T("en temps réel : {n}", { n: nf(real.length) }) : "") + ` · ${dFr(S.date)}` + (runsOn(S.date).length ? "" : " · " + T("aucun service ce jour"));
}
function fit(coords) {
  if (!coords.length || !map) return;
  const b = new maplibregl.LngLatBounds();
  coords.forEach((c) => b.extend(c));
  const wide = $("#stage").clientWidth > 800 && S.sel;
  map.fitBounds(b, { padding: { top: 50, bottom: 40, left: 40, right: wide ? 420 : 40 }, maxZoom: 15, duration: 400 });
}
function fitAll() {
  if (!F) return;
  const xs = [], ys = [];
  F.stops.forEach((s, i) => { if (F.stopPats[i].length) { xs.push(s.lon); ys.push(s.lat); } });
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = Math.floor(xs.length * 0.005), last = xs.length - 1 - q;
  if (xs.length) fit([[xs[q], ys[q]], [xs[last], ys[last]]]);
}
function initMap() {
  if (!window.maplibregl) { toast(T("La bibliothèque de carte n'a pas pu être chargée (connexion requise). Les tableaux restent disponibles."), true); return; }
  map = new maplibregl.Map({ container: "map", style: blank(), center: [2.5, 46.6], zoom: 5, preserveDrawingBuffer: true, attributionControl: { compact: true } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");
  map.on("error", (e) => console.warn(e.error?.message || e));
  setBasemap();
  const layers = () => ["rtveh", "veh", "stops", "routes"].filter((l) => map.getLayer(l));
  map.on("click", (e) => {
    if (S.view === "edit") return Editor.mapClick(e);
    if (!F) return;
    if (PlannerUI.mapClick(e.lngLat)) return;
    const box = [[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]];
    for (const layer of layers()) {
      const hit = map.queryRenderedFeatures(box, { layers: [layer] })[0];
      if (!hit) continue;
      const p = hit.properties;
      if (layer === "rtveh") select("rtveh", p.rt, {}, false);
      else if (layer === "veh") select("trip", p.i, { date: p.date }, false);
      else if (layer === "stops") select("stop", p.i, {}, false);
      else select("route", p.r, {}, false);
      return;
    }
  });
  map.on("contextmenu", (e) => S.view !== "edit" && PlannerUI.contextMenu(e));
  map.on("movestart", () => ($("#ctx").hidden = true));
  map.on("dragstart", () => { if (S.follow?.center) { S.follow.center = false; renderInsp(); } });
  map.on("mousemove", (e) => { map.getCanvas().style.cursor = layers().length && map.queryRenderedFeatures(e.point, { layers: layers() }).length ? "pointer" : ""; });
}
