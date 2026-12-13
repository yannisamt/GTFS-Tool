/* Moteur GTFS exécuté dans un Web Worker (construit via Blob pour fonctionner aussi en file://). */
function gtfsWorker() {
"use strict";
const post = (msg) => self.postMessage({ type: "progress", msg });

/* ---------- ZIP (répertoire central + DecompressionStream natif) ---------- */
async function zipEntries(blob) {
  const tailStart = Math.max(0, blob.size - 70000);
  const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Ce fichier n'est pas une archive ZIP valide.");
  let count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), off = tail.getUint32(e + 16, true);
  const u64 = (v, p) => Number(v.getBigUint64(p, true));
  if ((off === 0xffffffff || size === 0xffffffff || count === 0xffff) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
    const z = u64(tail, e - 12);
    const v = new DataView(await blob.slice(z, z + 56).arrayBuffer());
    count = u64(v, 32); size = u64(v, 40); off = u64(v, 48);
  }
  const cd = new DataView(await blob.slice(off, off + size).arrayBuffer());
  const out = [], dec = new TextDecoder();
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    const method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), lho = cd.getUint32(p + 42, true);
    const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nl));
    for (let x = p + 46 + nl; x < p + 46 + nl + xl;) {
      const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
        if (lho === 0xffffffff) lho = u64(cd, q);
      }
      x += 4 + len;
    }
    out.push({ name, method, csize, lho });
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function entryStream(blob, en) {
  const h = new DataView(await blob.slice(en.lho, en.lho + 30).arrayBuffer());
  const start = en.lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const raw = blob.slice(start, start + en.csize).stream();
  if (en.method === 0) return raw;
  if (en.method === 8) return raw.pipeThrough(new DecompressionStream("deflate-raw"));
  throw new Error("Compression ZIP non prise en charge pour " + en.name);
}

/* ---------- CSV incrémental ---------- */
function splitLine(l) {
  if (l.indexOf('"') < 0) return l.split(",");
  const r = []; let cur = "", q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { r.push(cur); cur = ""; }
    else cur += c;
  }
  r.push(cur); return r;
}
async function readCsv(stream, table, onHeader, onRow) {
  const reader = stream.pipeThrough(new TextDecoderStream("utf-8")).getReader();
  let rest = "", pending = null, head = null;
  const line = (l) => {
    if (l.endsWith("\r")) l = l.slice(0, -1);
    if (pending !== null) { l = pending + "\n" + l; pending = null; }
    if (l.indexOf('"') >= 0) { let n = 0; for (let i = l.indexOf('"'); i >= 0; i = l.indexOf('"', i + 1)) n++; if (n % 2) { pending = l; return; } }
    if (!l) return;
    const f = splitLine(l);
    if (!head) {
      head = f.map((s) => s.replace(/^\uFEFF/, "").trim());
      table.head = head;
      const ix = {}; head.forEach((h, i) => (ix[h] = i));
      onHeader(ix); return;
    }
    if (table.count++ < table.max) table.rows.push(f);
    onRow(f);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parts = (rest + value).split("\n");
    rest = parts.pop();
    for (const p of parts) line(p);
  }
  if (rest) line(rest);
}

/* ---------- Tableaux typés extensibles ---------- */
class Col {
  constructor(T) { this.T = T; this.a = new T(1024); this.n = 0; }
  push(v) { if (this.n === this.a.length) { const b = new this.T(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; }
}
function secs(s) {
  if (!s) return -1;
  const p = s.trim().split(":");
  if (p.length < 2) return -1;
  const v = +p[0] * 3600 + +p[1] * 60 + +(p[2] || 0);
  return Number.isFinite(v) ? v : -1;
}
const R = 6371000, RAD = Math.PI / 180;
function meters(x1, y1, x2, y2) {
  const x = (x2 - x1) * RAD * Math.cos((y1 + y2) * RAD / 2), y = (y2 - y1) * RAD;
  return Math.sqrt(x * x + y * y) * R;
}
function pointOn({ c, cum }, d) {
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const len = cum[hi] - cum[lo], f = len > 0 ? Math.max(0, Math.min(1, (d - cum[lo]) / len)) : 0;
  return [c[2 * lo] + (c[2 * hi] - c[2 * lo]) * f, c[2 * lo + 1] + (c[2 * hi + 1] - c[2 * lo + 1]) * f];
}
/* projette les arrêts sur le tracé, en avançant toujours (boucles comprises) */
function project(stopsXY, c, cum) {
  const res = []; let seg = 0, from = 0;
  for (const [px, py] of stopsXY) {
    let best = Infinity, bs = seg, bd = from;
    const k = Math.cos(py * RAD);
    for (let i = seg; i < c.length / 2 - 1; i++) {
      const ax = c[2 * i], ay = c[2 * i + 1], dx = (c[2 * i + 2] - ax) * k, dy = c[2 * i + 3] - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 ? (((px - ax) * k) * dx + (py - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      let along = cum[i] + t * (cum[i + 1] - cum[i]);
      if (along < from) along = from;
      const d = meters(px, py, ax + t * (c[2 * i + 2] - ax), ay + t * dy);
      if (d < best) { best = d; bs = i; bd = along; }
      else if (best < 60 && cum[i] - bd > 400) break;
    }
    seg = bs; from = bd; res.push(bd);
  }
  return res;
}

async function load(input) {
  const tables = {}, sources = {};
  if (input.texts) {
    for (const [n, t] of Object.entries(input.texts)) sources[n] = async () => new Blob([t]).stream();
  } else {
    for (const en of await zipEntries(input.blob)) {
      if (en.name.startsWith("__MACOSX")) continue;
      const base = en.name.split("/").pop().toLowerCase();
      if (base.endsWith(".txt")) sources[base] = () => entryStream(input.blob, en);
    }
  }
  /* lenient : aperçu d'un projet d'édition, encore incomplet */
  for (const need of input.lenient ? [] : ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt"])
    if (!sources[need]) throw new Error("Fichier obligatoire absent : " + need);

  async function read(name, cols, fn) {
    if (!sources[name]) return;
    post("Lecture de " + name + "…");
    const table = (tables[name] = { head: [], rows: [], count: 0, max: name === "stop_times.txt" || name === "shapes.txt" ? 200 : 100000 });
    let ix;
    const o = {};
    await readCsv(await sources[name](), table, (h) => (ix = cols.map((c) => [c, h[c] ?? -1])), (f) => {
      for (const [c, i] of ix) o[c] = i < 0 || f[i] === undefined ? "" : f[i].trim();
      fn(o);
      if (table.count % 200000 === 0) post(name + " : " + table.count.toLocaleString() + " lignes…");
    });
  }

  const issues = new Map();
  const issue = (code, sev, title, sample) => {
    let i = issues.get(code);
    if (!i) issues.set(code, (i = { code, sev, title, count: 0, samples: [] }));
    i.count++;
    if (i.samples.length < 50 && sample !== undefined) i.samples.push(String(sample));
  };
  const agencies = [], stops = [], routes = [], trips = [], services = [], warnings = [];
  const stopIx = new Map(), routeIx = new Map(), tripIx = new Map(), svcIx = new Map(), shapeRaw = new Map();
  let feedInfo = null;
  const svc = (id) => {
    let i = svcIx.get(id);
    if (i === undefined) { i = services.length; svcIx.set(id, i); services.push({ id, days: null, start: 0, end: 0, add: [], del: [] }); }
    return i;
  };

  await read("agency.txt", ["agency_id", "agency_name", "agency_timezone", "agency_url"], (o) =>
    agencies.push({ id: o.agency_id, name: o.agency_name, tz: o.agency_timezone, url: o.agency_url }));
  await read("feed_info.txt", ["feed_publisher_name", "feed_start_date", "feed_end_date", "feed_version"], (o) => (feedInfo = { ...o }));
  await read("stops.txt", ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon", "location_type", "parent_station", "wheelchair_boarding", "platform_code", "zone_id", "stop_desc"], (o) => {
    if (stopIx.has(o.stop_id)) issue("dup_stop", "error", "stop_id en double", o.stop_id);
    if (!o.stop_id) issue("no_stop_id", "error", "Arrêt sans stop_id", o.stop_name);
    if (!o.stop_name && (+o.location_type || 0) < 3) issue("no_stop_name", "warn", "Arrêt sans nom", o.stop_id);
    stopIx.set(o.stop_id, stops.length);
    const lat = parseFloat(o.stop_lat), lon = parseFloat(o.stop_lon);
    stops.push({ id: o.stop_id, code: o.stop_code, name: o.stop_name || o.stop_id, lat, lon, type: +o.location_type || 0, parentId: o.parent_station, parent: -1, wc: +o.wheelchair_boarding || 0, plat: o.platform_code, zone: o.zone_id, desc: o.stop_desc });
  });
  for (const s of stops) if (s.parentId) { s.parent = stopIx.get(s.parentId) ?? -1; if (s.parent < 0) issue("bad_parent", "error", "parent_station inconnue", s.id); }
  await read("routes.txt", ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type", "route_color", "route_text_color", "route_desc", "route_url"], (o) => {
    if (routeIx.has(o.route_id)) issue("dup_route", "error", "route_id en double", o.route_id);
    routeIx.set(o.route_id, routes.length);
    routes.push({ id: o.route_id, agency: o.agency_id, short: o.route_short_name, long: o.route_long_name, type: +o.route_type, color: o.route_color, text: o.route_text_color, desc: o.route_desc, url: o.route_url, trips: 0 });
  });
  await read("calendar.txt", ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"], (o) => {
    const s = services[svc(o.service_id)];
    s.days = [o.monday, o.tuesday, o.wednesday, o.thursday, o.friday, o.saturday, o.sunday].map(Number);
    s.start = +o.start_date; s.end = +o.end_date;
  });
  await read("calendar_dates.txt", ["service_id", "date", "exception_type"], (o) => {
    const s = services[svc(o.service_id)];
    (o.exception_type === "1" ? s.add : s.del).push(+o.date);
  });
  await read("trips.txt", ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id", "block_id", "wheelchair_accessible", "bikes_allowed", "trip_short_name"], (o) => {
    const r = routeIx.get(o.route_id);
    if (r === undefined) { issue("trip_bad_route", "error", "Voyage lié à une ligne inconnue", o.trip_id); return; }
    if (tripIx.has(o.trip_id)) issue("dup_trip", "error", "trip_id en double", o.trip_id);
    if (!svcIx.has(o.service_id)) issue("trip_bad_svc", "error", "Voyage lié à un service sans calendrier", o.trip_id);
    tripIx.set(o.trip_id, trips.length);
    routes[r].trips++;
    trips.push({ id: o.trip_id, route: r, svc: svc(o.service_id), headsign: o.trip_headsign, dir: +o.direction_id || 0, shape: o.shape_id, block: o.block_id, wc: o.wheelchair_accessible, bikes: o.bikes_allowed, short: o.trip_short_name });
  });

  const cT = new Col(Int32Array), cQ = new Col(Int32Array), cS = new Col(Int32Array), cA = new Col(Int32Array), cD = new Col(Int32Array), cF = new Col(Uint8Array), cK = new Col(Float32Array);
  let orphan = 0;
  await read("stop_times.txt", ["trip_id", "stop_sequence", "stop_id", "arrival_time", "departure_time", "pickup_type", "drop_off_type", "shape_dist_traveled"], (o) => {
    const t = tripIx.get(o.trip_id), s = stopIx.get(o.stop_id);
    if (t === undefined || s === undefined) { orphan++; issue("orphan_st", "error", "stop_times : voyage ou arrêt inconnu", o.trip_id + " / " + o.stop_id); return; }
    let a = secs(o.arrival_time), d = secs(o.departure_time);
    if (a < 0) a = d; if (d < 0) d = a;
    cT.push(t); cQ.push(+o.stop_sequence); cS.push(s); cA.push(a); cD.push(d); cF.push((o.pickup_type === "1" ? 1 : 0) | (o.drop_off_type === "1" ? 2 : 0));
    cK.push(o.shape_dist_traveled === "" ? NaN : +o.shape_dist_traveled);
  });
  
  await read("shapes.txt", ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"], (o) => {
    let a = shapeRaw.get(o.shape_id);
    if (!a) shapeRaw.set(o.shape_id, (a = []));
    const x = +o.shape_pt_lon, y = +o.shape_pt_lat;
    if (o.shape_pt_lat && o.shape_pt_lon && Number.isFinite(x) && Number.isFinite(y)) a.push(+o.shape_pt_sequence, x, y);
  });
  const freq = new Map();
  await read("frequencies.txt", ["trip_id", "start_time", "end_time", "headway_secs"], (o) => {
    const t = tripIx.get(o.trip_id), a = secs(o.start_time), b = secs(o.end_time), h = +o.headway_secs;
    if (t === undefined || a < 0 || b < 0 || !(h > 0)) return;
    if (!freq.has(t)) freq.set(t, []);
    freq.get(t).push([a, b, h]);
  });

  const done = new Set(Object.keys(tables));
  for (const name of Object.keys(sources)) if (!done.has(name)) await read(name, [], () => {});

  /* ---------- index ---------- */
  post("Indexation des voyages et des tracés…");
  const N = cT.n, NT = trips.length, first = new Int32Array(NT + 1);
  for (let i = 0; i < N; i++) first[cT.a[i] + 1]++;
  for (let t = 0; t < NT; t++) first[t + 1] += first[t];
  const order = new Int32Array(N), cur = first.slice(0, NT);
  for (let i = 0; i < N; i++) order[cur[cT.a[i]]++] = i;

  const arr = new Int32Array(N), dep = new Int32Array(N), nopick = new Uint8Array(N), seq = new Int32Array(N);
  const patterns = [], patIx = new Map(), shapes = [], shapeIx = new Map();
  let badTimes = 0, noShape = 0, pos = 0;
  const hasXY = (s) => Number.isFinite(stops[s].lat) && Number.isFinite(stops[s].lon);
  for (let t = 0; t < NT; t++) {
    const tr = trips[t];
    const rows = Array.from(order.subarray(first[t], first[t + 1])).sort((a, b) => cQ.a[a] - cQ.a[b]).filter((i) => hasXY(cS.a[i]));
    tr.pat = -1; tr.off = pos;
    if (rows.length < 2) { issue("short_trip", "warn", "Voyage avec moins de 2 arrêts localisés", tr.id); continue; }
    if (cA.a[rows[0]] < 0 || cA.a[rows[rows.length - 1]] < 0) { issue("no_end_time", "error", "Voyage sans horaire au départ ou à l'arrivée", tr.id); continue; }
    for (let k = 1; k < rows.length; k++) if (cQ.a[rows[k]] === cQ.a[rows[k - 1]]) { issue("dup_seq", "error", "stop_sequence en double", tr.id); break; }
    const st = rows.map((i) => cS.a[i]);
    if (tr.shape && !shapeRaw.has(tr.shape)) { issue("bad_shape", "error", "shape_id introuvable dans shapes.txt", tr.id); tr.shape = ""; }
    if (!tr.shape) noShape++;
    const key = tr.route + "|" + tr.shape + "|" + st.join(",");
    let p = patIx.get(key);
    if (p === undefined) {
      const skey = tr.shape ? "s" + tr.shape : "p" + st.join(",");
      let sh = shapeIx.get(skey);
      if (sh === undefined) {
        let pts = [];
        if (tr.shape) {
          const raw = shapeRaw.get(tr.shape), o = [];
          for (let i = 0; i < raw.length; i += 3) o.push(i);
          o.sort((a, b) => raw[a] - raw[b]);
          for (const i of o) pts.push(raw[i + 1], raw[i + 2]);
        }
        if (pts.length < 4) { pts = []; for (const s of st) pts.push(stops[s].lon, stops[s].lat); }
        const c = Float64Array.from(pts), cum = new Float64Array(c.length / 2);
        for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + meters(c[2 * i - 2], c[2 * i - 1], c[2 * i], c[2 * i + 1]);
        sh = shapes.length; shapeIx.set(skey, sh); shapes.push({ c, cum });
      }
      const dist = project(st.map((s) => [stops[s].lon, stops[s].lat]), shapes[sh].c, shapes[sh].cum);
      p = patterns.length; patIx.set(key, p);
      let off = 0, offStop = -1;
      if (tr.shape) st.forEach((s, k) => {
        const xy = pointOn(shapes[sh], dist[k]), d = meters(stops[s].lon, stops[s].lat, xy[0], xy[1]);
        if (d > off) { off = d; offStop = s; }
      });
      patterns.push({ route: tr.route, shape: sh, dir: tr.dir, stops: st, dist: Float64Array.from(dist), off, offStop });
    }
    tr.pat = p;
    const n = rows.length, P = patterns[p];
    for (let k = 0; k < n; k++) { arr[pos + k] = cA.a[rows[k]]; dep[pos + k] = cD.a[rows[k]]; nopick[pos + k] = cF.a[rows[k]]; seq[pos + k] = cQ.a[rows[k]]; }
    /* interpolation des horaires manquants selon la distance */
    for (let k = 1; k < n; k++) {
      if (arr[pos + k] >= 0) continue;
      let j = k; while (arr[pos + j] < 0) j++;
      const t0 = dep[pos + k - 1], t1 = arr[pos + j], d0 = P.dist[k - 1], span = P.dist[j] - d0;
      for (let m = k; m < j; m++) arr[pos + m] = dep[pos + m] = Math.round(t0 + (t1 - t0) * (span > 0 ? (P.dist[m] - d0) / span : (m - k + 1) / (j - k + 1)));
      k = j;
    }
    for (let k = 1; k < n; k++) if (arr[pos + k] < dep[pos + k - 1]) { badTimes++; issue("back_time", "error", "Horaires qui reculent dans un voyage", tr.id); break; }
    pos += n;
  }
    if (noShape) warnings.push(noShape + " voyages sans tracé (shape) : lignes droites entre arrêts.");
  const noXY = stops.filter((s) => s.type < 2 && !(Number.isFinite(s.lat) && Number.isFinite(s.lon))).length;
  if (noXY) warnings.push(noXY + " arrêts sans coordonnées.");

  /* courses : un voyage, ou une occurrence par intervalle (frequencies.txt) */
  const runT = new Col(Int32Array), runS = new Col(Int32Array);
  for (let t = 0; t < NT; t++) {
    const tr = trips[t];
    if (tr.pat < 0) continue;
    const f = freq.get(t);
    if (!f) { runT.push(t); runS.push(0); continue; }
    for (const [a, b, h] of f) for (let x = a; x < b; x += h) { runT.push(t); runS.push(x - dep[tr.off]); }
  }
  if (!runT.n && !input.lenient) throw new Error("Aucun voyage exploitable (au moins deux arrêts horodatés par voyage).");

  const feed = { agencies, stops, routes, trips, services, patterns, shapes, warnings, tables, feedInfo, issues: [...issues.values()], seq: seq.slice(0, pos),
    arr: arr.slice(0, pos), dep: dep.slice(0, pos), nopick: nopick.slice(0, pos), runT: runT.a.slice(0, runT.n), runS: runS.a.slice(0, runS.n), nStopTimes: N };
  const transfer = [feed.seq.buffer, feed.arr.buffer, feed.dep.buffer, feed.nopick.buffer, feed.runT.buffer, feed.runS.buffer];
  for (const s of shapes) transfer.push(s.c.buffer, s.cum.buffer);
  for (const p of patterns) transfer.push(p.dist.buffer);
  self.postMessage({ type: "done", feed }, transfer);
}
/* ---------- écriture ZIP et export d'un GTFS filtré ---------- */
const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function makeZip(files) {
  const parts = [], central = [], enc = new TextEncoder();
  let off = 0, cdSize = 0;
  const head = (len) => { const b = new Uint8Array(len); return [b, new DataView(b.buffer)]; };
  for (const [name, blob] of files) {
    const raw = new Uint8Array(await blob.arrayBuffer());
    const comp = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const n = enc.encode(name), crc = crc32(raw);
    const [l, lv] = head(30);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, 8, true); lv.setUint16(12, 33, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, comp.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, n.length, true);
    const [c, cv] = head(46);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint16(10, 8, true); cv.setUint16(14, 33, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, comp.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, n.length, true); cv.setUint32(42, off, true);
    parts.push(l, n, comp); central.push(c, n);
    off += 30 + n.length + comp.length; cdSize += 46 + n.length;
  }
  const [e, ev] = head(22);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: "application/zip" });
}
const quote = (v) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
async function filterFeed({ blob, filter }) {
  const src = {};
  for (const en of await zipEntries(blob)) {
    const base = en.name.split("/").pop().toLowerCase();
    if (!en.name.startsWith("__MACOSX") && base.endsWith(".txt")) src[base] = en;
  }
  const out = new Map();
  async function pass(name, keep) {
    if (!src[name]) return;
    post("Filtrage de " + name + "…");
    const table = { head: [], rows: [], count: 0, max: 0 }, chunks = [];
    let ix, buf = [];
    await readCsv(await entryStream(blob, src[name]), table, (h) => (ix = h), (f) => {
      if (!keep((c) => (f[ix[c]] || "").trim())) return;
      buf.push(f.map(quote).join(","));
      if (buf.length === 20000) { chunks.push(buf.join("\n") + "\n"); buf = []; }
    });
    if (buf.length) chunks.push(buf.join("\n") + "\n");
    out.set(name, new Blob([table.head.map(quote).join(",") + "\n", ...chunks]));
  }
  const routes = new Set(filter.routes), trips = new Set(), services = new Set(), shapes = new Set(), stops = new Set(), agencies = new Set(), fares = new Set(), parents = new Map();
  await pass("routes.txt", (g) => routes.has(g("route_id")) && (agencies.add(g("agency_id")), true));
  await pass("trips.txt", (g) => routes.has(g("route_id")) && (trips.add(g("trip_id")), services.add(g("service_id")), shapes.add(g("shape_id")), true));
  await pass("stop_times.txt", (g) => trips.has(g("trip_id")) && (stops.add(g("stop_id")), true));
  if (src["stops.txt"]) await readCsvIds(blob, src["stops.txt"], parents);
  for (const s of [...stops]) for (let p = parents.get(s); p && !stops.has(p); p = parents.get(p)) stops.add(p);
  await pass("stops.txt", (g) => stops.has(g("stop_id")));
  await pass("agency.txt", (g) => agencies.has("") || !g("agency_id") || agencies.has(g("agency_id")));
  await pass("calendar.txt", (g) => services.has(g("service_id")));
  await pass("calendar_dates.txt", (g) => services.has(g("service_id")));
  await pass("shapes.txt", (g) => shapes.has(g("shape_id")));
  await pass("frequencies.txt", (g) => trips.has(g("trip_id")));
  await pass("transfers.txt", (g) => stops.has(g("from_stop_id")) && stops.has(g("to_stop_id")));
  await pass("fare_rules.txt", (g) => (!g("route_id") || routes.has(g("route_id"))) && (fares.add(g("fare_id")), true));
  if (src["fare_rules.txt"]) await pass("fare_attributes.txt", (g) => fares.has(g("fare_id")));
  for (const [name, en] of Object.entries(src)) if (!out.has(name)) out.set(name, await new Response(await entryStream(blob, en)).blob());
  post("Compression…");
  self.postMessage({ type: "done", blob: await makeZip([...out]) });
}
async function readCsvIds(blob, en, parents) {
  let ix;
  await readCsv(await entryStream(blob, en), { head: [], rows: [], count: 0, max: 0 }, (h) => (ix = h), (f) => {
    const p = (f[ix.parent_station] || "").trim();
    if (p) parents.set(f[ix.stop_id].trim(), p);
  });
}
/* toutes les tables, sans limite, pour l'éditeur */
async function readRaw({ blob }) {
  const tables = {}, extras = [];
  for (const en of await zipEntries(blob)) {
    if (en.name.startsWith("__MACOSX") || en.name.endsWith("/")) continue;
    const base = en.name.split("/").pop();
    if (!base.toLowerCase().endsWith(".txt")) { extras.push([base, await new Response(await entryStream(blob, en)).blob()]); continue; }
    post("Lecture de " + base + "…");
    const table = { head: [], rows: [], count: 0, max: Infinity };
    await readCsv(await entryStream(blob, en), table, () => {}, () => {});
    tables[base.toLowerCase()] = { head: table.head, rows: table.rows.map((r) => r.map((v) => v.trim())) };
  }
  self.postMessage({ type: "done", tables, extras });
}
/* contenu brut d'une archive (classeurs XLSX) */
async function unzip({ unzip: blob }) {
  const entries = [];
  for (const en of await zipEntries(blob)) if (!en.name.endsWith("/")) entries.push([en.name, await new Response(await entryStream(blob, en)).blob()]);
  self.postMessage({ type: "done", entries });
}
async function writeZip({ build }) {
  post("Compression…");
  self.postMessage({ type: "done", blob: await makeZip(build.map(([n, d]) => [n, d instanceof Blob ? d : new Blob([d])])) });
}
self.onmessage = (e) => (e.data.unzip ? unzip(e.data) : e.data.build ? writeZip(e.data) : e.data.raw ? readRaw({ blob: e.data.raw }) : e.data.filter ? filterFeed(e.data) : load(e.data)).catch((err) => self.postMessage({ type: "error", msg: err.message || String(err) }));
}
