/* Flux chargés, fusion des flux actifs, calendrier, véhicules théoriques et passages. */
"use strict";
let F = null;                 // réseau fusionné des flux actifs
const FEEDS = [];             // {id, name, blob, texts, url, enabled, data, added}
const S = {
  view: "home", tab: "home", date: tzParts(Date.now()).date, time: 8 * 3600, playing: false, speed: 30, live: false,
  mode: "", agency: "", hidden: new Set(), sel: null, follow: null, overlays: [],
};
const MODES = { 0: ["Tram", "#e8590c"], 1: ["Métro", "#7048e8"], 2: ["Train", "#c92a2a"], 3: ["Bus", "#1971c2"], 4: ["Bateau", "#0c8599"], 5: ["Tram à câble", "#e67700"], 6: ["Téléphérique", "#2b8a3e"], 7: ["Funiculaire", "#a61e4d"], 11: ["Trolleybus", "#5c940d"], 12: ["Monorail", "#862e9c"] };
function modeOf(t) {
  if (MODES[t]) return t;
  if (t >= 100 && t < 200) return 2; if (t >= 200 && t < 300) return 3; if (t >= 400 && t < 500) return 1;
  if (t === 800) return 11; if (t >= 900 && t < 1000) return 0;
  if (t === 1000 || t === 1200) return 4; if (t >= 1300 && t < 1400) return 6; if (t >= 1400 && t < 1500) return 7;
  return 3;
}
const hex = (c) => (/^[0-9a-f]{6}$/i.test(c) ? "#" + c : null);
const badge = (r) => `<span class="badge" style="background:${r.col};color:${r.fg}">${esc(r.name)}</span>`;
const routeShown = (i) => { const r = F.routes[i]; return !S.hidden.has(r.key) && (S.mode === "" || r.mode === +S.mode) && (S.agency === "" || r.agencyKey === S.agency); };
const feedTz = () => F?.agencies[0]?.tz || undefined;
const nowInFeed = () => tzParts(Date.now(), feedTz());

function merge() {
  const list = FEEDS.filter((f) => f.enabled && f.data);
  svcCache.clear(); runCache.clear();
  if (!list.length) { F = null; return; }
  const M = { feeds: list, agencies: [], stops: [], routes: [], trips: [], services: [], patterns: [], shapes: [], runT: [], runS: [], maps: [], tables: [] };
  const size = list.reduce((a, f) => a + f.data.arr.length, 0);
  M.arr = new Int32Array(size); M.dep = new Int32Array(size); M.seq = new Int32Array(size); M.nopick = new Uint8Array(size);
  let pos = 0;
  list.forEach((feed, fi) => {
    const d = feed.data;
    const o = { ag: M.agencies.length, st: M.stops.length, ro: M.routes.length, tr: M.trips.length, sv: M.services.length, pa: M.patterns.length, sh: M.shapes.length };
    const maps = { feed, trips: new Map(), routes: new Map(), stops: new Map(), o };
    M.maps.push(maps);
    for (const a of d.agencies) M.agencies.push({ ...a, fi, key: fi + ":" + a.id });
    d.stops.forEach((s, i) => { maps.stops.set(s.id, o.st + i); M.stops.push({ ...s, fi, parent: s.parent >= 0 ? s.parent + o.st : -1 }); });
    d.routes.forEach((r, i) => {
      maps.routes.set(r.id, o.ro + i);
      const mode = modeOf(r.type), col = hex(r.color) || MODES[mode][1], n = parseInt(col.slice(1), 16);
      const fg = hex(r.text) || (((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150 ? "#000000" : "#ffffff");
      const agency = r.agency || d.agencies[0]?.id || "";
      M.routes.push({ ...r, fi, key: feed.id + "|" + r.id, agencyKey: fi + ":" + agency, mode, col, fg, name: r.short || r.long || r.id, patterns: [] });
    });
    for (const s of d.services) M.services.push({ ...s, fi, addSet: new Set(s.add), delSet: new Set(s.del) });
    d.trips.forEach((t, i) => {
      maps.trips.set(t.id, o.tr + i);
      M.trips.push({ ...t, fi, route: t.route + o.ro, svc: t.svc + o.sv, pat: t.pat >= 0 ? t.pat + o.pa : -1, off: t.off + pos });
    });
    for (const p of d.patterns) M.patterns.push({ ...p, route: p.route + o.ro, shape: p.shape + o.sh, stops: p.stops.map((s) => s + o.st), offStop: p.offStop >= 0 ? p.offStop + o.st : -1 });
    for (const s of d.shapes) M.shapes.push(s);
    for (let i = 0; i < d.runT.length; i++) { M.runT.push(d.runT[i] + o.tr); M.runS.push(d.runS[i]); }
    M.arr.set(d.arr, pos); M.dep.set(d.dep, pos); M.seq.set(d.seq, pos); M.nopick.set(d.nopick, pos);
    pos += d.arr.length;
  });
  F = M;
  F.runT = Int32Array.from(F.runT); F.runS = Int32Array.from(F.runS);
  F.patterns.forEach((p, i) => F.routes[p.route].patterns.push(i));
  F.start = new Int32Array(F.runT.length); F.end = new Int32Array(F.runT.length);
  F.maxTime = 86400;
  F.runsByPat = F.patterns.map(() => []);
  F.runsByTrip = new Map();
  for (let i = 0; i < F.runT.length; i++) {
    const t = F.trips[F.runT[i]], n = F.patterns[t.pat].stops.length;
    F.start[i] = F.arr[t.off] + F.runS[i];
    F.end[i] = F.dep[t.off + n - 1] + F.runS[i];
    if (F.end[i] > F.maxTime) F.maxTime = F.end[i];
    F.runsByPat[t.pat].push(i);
    if (!F.runsByTrip.has(F.runT[i])) F.runsByTrip.set(F.runT[i], []);
    F.runsByTrip.get(F.runT[i]).push(i);
  }
  F.stopPats = F.stops.map(() => []);
  F.patterns.forEach((p, i) => p.stops.forEach((s, k) => F.stopPats[s].push([i, k])));
  F.children = F.stops.map(() => []);
  F.stops.forEach((s, i) => { if (s.parent >= 0) F.children[s.parent].push(i); });
  F.stopRoutes = F.stops.map((_, i) => new Set(F.stopPats[i].map(([p]) => F.patterns[p].route)));
  F.children.forEach((c, i) => c.forEach((j) => F.stopRoutes[j].forEach((r) => F.stopRoutes[i].add(r))));
  let min = Infinity, max = 0;
  for (const s of F.services) {
    if (s.days && s.days.some(Boolean)) { min = Math.min(min, s.start); max = Math.max(max, s.end); }
    for (const d of s.add) { min = Math.min(min, d); max = Math.max(max, d); }
  }
  const today = nowInFeed().date;
  F.minDate = max ? min : today; F.maxDate = max || today;
  F.perSvc = new Array(F.services.length).fill(0);
  for (const t of F.runT) F.perSvc[F.trips[t].svc]++;
  F.days = new Map();
  for (let d = F.minDate, n = 0; d <= F.maxDate && n < 1500; d = addDays(d, 1), n++) F.days.set(d, countOn(d));
  svcCache.clear();
}

const svcCache = new Map(), runCache = new Map();
function serviceOn(s, date) {
  if (s.delSet.has(date)) return false;
  if (s.addSet.has(date)) return true;
  return !!(s.days && s.days[(dObj(date).getUTCDay() + 6) % 7] && date >= s.start && date <= s.end);
}
function activeServices(date) {
  let r = svcCache.get(date);
  if (!r) svcCache.set(date, (r = F.services.map((s) => serviceOn(s, date))));
  return r;
}
const countOn = (date) => { const on = activeServices(date); return F.perSvc.reduce((a, v, i) => a + (on[i] ? v : 0), 0); };
function runsOn(date) {
  let r = runCache.get(date);
  if (r) return r;
  const on = activeServices(date), out = [];
  for (let i = 0; i < F.runT.length; i++) if (on[F.trips[F.runT[i]].svc]) out.push(i);
  out.sort((a, b) => F.start[a] - F.start[b]);
  r = Int32Array.from(out);
  if (runCache.size > 12) runCache.clear();
  runCache.set(date, r);
  return r;
}

function pointAt(sh, d) {
  const { c, cum } = sh;
  let lo = 0, hi = cum.length - 1;
  if (hi < 1) return [c[0], c[1]];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const len = cum[hi] - cum[lo], f = len > 0 ? Math.max(0, Math.min(1, (d - cum[lo]) / len)) : 0;
  return [c[2 * lo] + (c[2 * hi] - c[2 * lo]) * f, c[2 * lo + 1] + (c[2 * hi + 1] - c[2 * lo + 1]) * f];
}
/* position d'une course à l'instant t (secondes du jour de service) */
function runState(i, t) {
  const tr = F.trips[F.runT[i]], p = F.patterns[tr.pat], o = tr.off, n = p.stops.length, x = t - F.runS[i];
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F.arr[o + m] <= x) lo = m; else hi = m - 1; }
  let d = p.dist[lo];
  if (x > F.dep[o + lo] && lo < n - 1) {
    const span = F.arr[o + lo + 1] - F.dep[o + lo];
    d += (p.dist[lo + 1] - d) * (span > 0 ? Math.min(1, (x - F.dep[o + lo]) / span) : 1);
  }
  return { tr, p, pos: pointAt(F.shapes[p.shape], d) };
}
function vehicles() {
  const out = [];
  for (const [off, date] of [[0, S.date], [86400, addDays(S.date, -1)]]) {
    const t = S.time + off, runs = runsOn(date);
    for (let k = 0; k < runs.length; k++) {
      const i = runs[k];
      if (F.start[i] > t + 3600) break;
      const trip = F.runT[i];
      if (!routeShown(F.trips[trip].route)) continue;
      const rt = RT.forTrip(trip, date, i);
      if (rt?.canceled) continue;
      const tt = rt && RT.settings.adjust ? t - rt.delayAt(t) : t;
      if (F.start[i] > tt || F.end[i] < tt) continue;
      out.push({ i, date, t: tt, rt });
    }
  }
  return out;
}
function departures(i, limit = 50) {
  const ids = [i, ...F.children[i]], out = [];
  for (const off of [-1, 0, 1]) {
    const date = addDays(S.date, off), on = activeServices(date), base = off * 86400;
    for (const s of ids) for (const [pi, k] of F.stopPats[s]) {
      const p = F.patterns[pi];
      if (k === p.stops.length - 1) continue;
      for (const run of F.runsByPat[pi]) {
        const trip = F.runT[run], tr = F.trips[trip];
        if (!on[tr.svc] || F.nopick[tr.off + k] & 1) continue;
        const t = F.dep[tr.off + k] + F.runS[run] + base;
        if (t < S.time - 3600 || t >= S.time + 86400) continue;
        const rt = RT.forTrip(trip, date, run), delay = rt ? rt.delayStop(k) : null;
        const eta = t + (delay || 0);
        if (eta >= S.time) out.push({ t, eta, delay, rt, run, date, stop: s, tr, p });
      }
    }
  }
  return out.sort((a, b) => a.eta - b.eta).slice(0, limit);
}
const headsign = (tr) => tr.headsign || (tr.pat >= 0 ? F.stops[F.patterns[tr.pat].stops.at(-1)].name : tr.id);
