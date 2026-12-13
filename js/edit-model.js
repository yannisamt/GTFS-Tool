/* Modèle d'édition : un projet = les tables GTFS + les « parcours » (tracé et arrêts d'un sens d'une ligne).
   Les lignes des tables ne sont jamais modifiées sur place : l'annulation se limite à garder les anciennes. */
"use strict";
const SCHEMA = {
  "agency.txt": "agency_id,agency_name,agency_url,agency_timezone,agency_lang",
  "stops.txt": "stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding,platform_code",
  "routes.txt": "route_id,agency_id,route_short_name,route_long_name,route_type,route_color,route_text_color",
  "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,block_id",
  "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,shape_dist_traveled",
  "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
  "calendar_dates.txt": "service_id,date,exception_type",
  "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled",
  "frequencies.txt": "trip_id,start_time,end_time,headway_secs,exact_times",
  "transfers.txt": "from_stop_id,to_stop_id,transfer_type,min_transfer_time",
  "feed_info.txt": "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version",
  "fare_attributes.txt": "fare_id,price,currency_type,payment_method,transfers,agency_id,transfer_duration",
  "fare_rules.txt": "fare_id,route_id,origin_id,destination_id,contains_id",
  "pathways.txt": "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,traversal_time",
  "levels.txt": "level_id,level_index,level_name",
  "attributions.txt": "attribution_id,organization_name,is_producer,attribution_url",
  "translations.txt": "table_name,field_name,language,translation,record_id,field_value",
  "fare_media.txt": "fare_media_id,fare_media_name,fare_media_type",
  "fare_products.txt": "fare_product_id,fare_product_name,amount,currency,fare_media_id",
  "fare_leg_rules.txt": "leg_group_id,network_id,from_area_id,to_area_id,fare_product_id",
  "fare_transfer_rules.txt": "from_leg_group_id,to_leg_group_id,transfer_count,duration_limit,duration_limit_type,fare_transfer_type,fare_product_id",
  "areas.txt": "area_id,area_name",
  "stop_areas.txt": "area_id,stop_id",
};
const WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const gtfsTime = (s) => { s = Math.max(0, Math.round(s)); return pad(Math.floor(s / 3600)) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60); };
const parseTime = (v) => { const m = /^\s*(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?\s*$/.exec(v || ""); return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] || 0) : -1; };
const metres = (a, b) => { const R = 6371000, r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos(((a[1] + b[1]) * r) / 2), y = (b[1] - a[1]) * r; return Math.hypot(x, y) * R; };

/* distance le long du tracé de chaque point, en avançant toujours */
function alongLine(line, points) {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + metres(line[i - 1], line[i]));
  let seg = 0, from = 0;
  return points.map((p) => {
    const k = Math.cos((p[1] * Math.PI) / 180);
    let best = Infinity, bs = seg, bd = from;
    for (let i = seg; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1], dx = (b[0] - a[0]) * k, dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      const d = metres(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      const along = Math.max(from, cum[i] + t * (cum[i + 1] - cum[i]));
      if (d < best) { best = d; bs = i; bd = along; } else if (best < 60 && cum[i] - bd > 400) break;
    }
    seg = bs; from = bd;
    return bd;
  });
}

const Edit = {
  project: null,   // {id, name, created, updated, tables, extras, variants, speed}
  undoStack: [], redoStack: [], dirty: new Set(), savedAt: 0, saveError: false, _cache: new Map(), _timer: 0, onChange: null,

  /* ---------- accès aux tables ---------- */
  table(name) { return (this.project.tables[name] ||= { head: (SCHEMA[name] || "").split(",").filter(Boolean), rows: [] }); },
  col(name, col) {
    const t = this.table(name);
    let i = t.head.indexOf(col);
    if (i < 0) { i = t.head.length; t.head.push(col); }
    return i;
  },
  get(name, row, col) { const i = this.project.tables[name]?.head.indexOf(col) ?? -1; return i < 0 ? "" : row[i] ?? ""; },
  obj(name, row) { return row && Object.fromEntries(this.table(name).head.map((h, i) => [h, row[i] ?? ""])); },
  rows(name) { return this.project.tables[name]?.rows || []; },
  find(name, col, value) { return this.obj(name, this.rows(name).find((r) => this.get(name, r, col) === value)); },
  list(name) { return this.rows(name).map((r) => this.obj(name, r)); },
  makeRow(name, values, base) {
    for (const k of Object.keys(values)) this.col(name, k);
    const t = this.table(name), row = t.head.map((_, i) => base?.[i] ?? "");
    for (const [k, v] of Object.entries(values)) row[t.head.indexOf(k)] = String(v ?? "");
    return row;
  },
  add(name, ...list) { const t = this.table(name); for (const o of list) t.rows.push(this.makeRow(name, o)); this.touch(name); },
  update(name, test, values) {
    const t = this.table(name);
    t.rows = t.rows.map((r) => (test(r) ? this.makeRow(name, typeof values === "function" ? values(r) : values, r) : r));
    this.touch(name);
  },
  remove(name, test) {
    const t = this.project.tables[name];
    if (!t) return;
    const n = t.rows.length;
    t.rows = t.rows.filter((r) => !test(r));
    if (t.rows.length !== n) this.touch(name);
  },
  where(name, col, value) { const i = this.col(name, col); return (r) => (r[i] ?? "") === value; },
  touch(name) { this.dirty.add(name); this._cache.clear(); },
  newId(prefix, name, col) {
    const used = new Set(this.rows(name).map((r) => this.get(name, r, col)));
    if (name === "shapes.txt") for (const v of this.project.variants) used.add(v.shapeId);
    let n = used.size + 1;
    while (used.has(prefix + n)) n++;
    return prefix + n;
  },

  /* ---------- historique ---------- */
  snapshot(names) {
    const tables = {};
    for (const n of names) { const t = this.project.tables[n]; tables[n] = t ? { head: [...t.head], rows: [...t.rows] } : null; }
    return { tables, variants: [...this.project.variants] };
  },
  restore(snap) {
    for (const [n, t] of Object.entries(snap.tables)) { if (t) this.project.tables[n] = { head: [...t.head], rows: [...t.rows] }; else delete this.project.tables[n]; this.touch(n); }
    this.project.variants = [...snap.variants];
  },
  /* toute modification passe par ici : annulable et enregistrée */
  change(names, fn) {
    const before = this.snapshot(names);
    try { fn(); } catch (e) { this.restore(before); toast(TM(e.message), true); return false; }
    this.undoStack.push(before);
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
    this.changed();
    return true;
  },
  step(from, to) {
    const snap = from.pop();
    if (!snap) return;
    to.push(this.snapshot(Object.keys(snap.tables)));
    this.restore(snap);
    this.changed();
  },
  undo() { this.step(this.undoStack, this.redoStack); },
  redo() { this.step(this.redoStack, this.undoStack); },
  changed() {
    this.project.updated = Date.now();
    this._cache.clear();
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
    this.onChange?.();
  },

  /* ---------- enregistrement local (toujours actif) ---------- */
  db(mode, fn) {
    return new Promise((res, rej) => {
      const o = indexedDB.open("gtfs-tool-editor", 1);
      o.onupgradeneeded = () => { o.result.createObjectStore("projects"); o.result.createObjectStore("tables"); o.result.createObjectStore("state"); };
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const tx = o.result.transaction(["projects", "tables", "state"], mode), out = fn(tx);
        tx.oncomplete = () => { o.result.close(); res(out?.result); };
        tx.onerror = tx.onabort = () => { o.result.close(); rej(tx.error); };
      };
    });
  },
  async flush() {
    const p = this.project;
    if (!p) return;
    clearTimeout(this._timer);
    const names = [...this.dirty];
    this.dirty.clear();
    try {
      await this.db("readwrite", (tx) => {
        const { tables, extras, ...meta } = p;
        tx.objectStore("projects").put({ ...meta, files: Object.keys(tables), extras }, p.id);
        for (const n of names) tables[n] ? tx.objectStore("tables").put(tables[n], [p.id, n]) : tx.objectStore("tables").delete([p.id, n]);
        tx.objectStore("state").put(p.id, "active");
      });
      this.savedAt = Date.now(); this.saveError = false;
    } catch (e) {
      for (const n of names) this.dirty.add(n);
      if (!this.saveError) toast(T("Enregistrement local impossible : {m}", { m: e?.message || "" }), true);
      this.saveError = true;
    }
    $("#edStatus")?.replaceChildren(this.status());
  },
  status() { return this.saveError ? T("Non enregistré") : this.savedAt ? T("Enregistré à {h}", { h: new Date(this.savedAt).toLocaleTimeString(I18n.locale()) }) : ""; },
  projects() { return this.db("readonly", (tx) => tx.objectStore("projects").getAll()).then((l) => l.sort((a, b) => b.updated - a.updated)).catch(() => []); },
  activeId() { return this.db("readonly", (tx) => tx.objectStore("state").get("active")).catch(() => null); },
  async open(id) {
    await this.flush();
    const meta = await this.db("readonly", (tx) => tx.objectStore("projects").get(id));
    if (!meta) return false;
    const tables = {};
    for (const n of meta.files) { const t = await this.db("readonly", (tx) => tx.objectStore("tables").get([id, n])); if (t) tables[n] = t; }
    const { files, ...rest } = meta;
    this.load({ ...rest, tables });
    await this.db("readwrite", (tx) => tx.objectStore("state").put(id, "active"));
    return true;
  },
  load(project) {
    this.project = { variants: [], extras: [], speed: 18, ...project };
    this.undoStack = []; this.redoStack = []; this.dirty.clear(); this._cache.clear(); this.savedAt = 0;
  },
  async create(project) {
    await this.flush();
    this.load({ id: "p" + Date.now().toString(36), created: Date.now(), updated: Date.now(), ...project });
    for (const n of Object.keys(this.project.tables)) this.dirty.add(n);
    this.sync();
    await this.flush();
  },
  async destroy(id) {
    await this.db("readwrite", (tx) => {
      tx.objectStore("projects").delete(id);
      tx.objectStore("tables").delete(IDBKeyRange.bound([id, ""], [id, "￿"]));
      tx.objectStore("state").delete("active");
    });
    if (this.project?.id === id) this.project = null;
  },

  /* ---------- parcours ---------- */
  timesByTrip() {
    let m = this._cache.get("times");
    if (m) return m;
    m = new Map();
    const t = this.table("stop_times.txt"), id = this.col("stop_times.txt", "trip_id"), sq = this.col("stop_times.txt", "stop_sequence");
    for (const r of t.rows) { let a = m.get(r[id]); if (!a) m.set(r[id], (a = [])); a.push(r); }
    for (const a of m.values()) a.sort((x, y) => +x[sq] - +y[sq]);
    this._cache.set("times", m);
    return m;
  },
  signature: (route, dir, stops) => route + "\u0001" + (+dir || 0) + "\u0001" + stops.join("\u0002"),
  tripsBySignature() {
    let m = this._cache.get("sig");
    if (m) return m;
    m = new Map();
    const times = this.timesByTrip(), sid = this.col("stop_times.txt", "stop_id");
    for (const r of this.rows("trips.txt")) {
      const trip = this.obj("trips.txt", r), st = times.get(trip.trip_id);
      if (!st) continue;
      const k = this.signature(trip.route_id, trip.direction_id, st.map((x) => x[sid]));
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(trip);
    }
    this._cache.set("sig", m);
    return m;
  },
  tripsOf(v) {
    if (!v || v.stops.length < 2) return [];
    const times = this.timesByTrip(), dep = this.col("stop_times.txt", "departure_time");
    const first = (t) => parseTime(times.get(t.trip_id)[0][dep]);
    return [...(this.tripsBySignature().get(this.signature(v.route, v.dir, v.stops)) || [])].sort((a, b) => first(a) - first(b));
  },
  variant(id) { return this.project.variants.find((v) => v.id === id); },
  variantsOf(route) { return this.project.variants.filter((v) => v.route === route); },
  setVariant(id, patch) { this.project.variants = this.project.variants.map((v) => (v.id === id ? { ...v, ...patch } : v)); },
  newVariant(route, patch) {
    const v = { id: "v" + Math.random().toString(36).slice(2, 9), route, dir: 0, stops: [], profile: "bus", waypoints: [], segs: [], shape: null, shapeId: "", ...patch };
    this.project.variants = [...this.project.variants, v];
    return v;
  },
  /* aligne les parcours sur les tables (import, ou édition directe des fichiers) */
  sync() {
    this._cache.clear();
    const routes = new Set(this.rows("routes.txt").map((r) => this.get("routes.txt", r, "route_id")));
    const stops = new Set(this.rows("stops.txt").map((r) => this.get("stops.txt", r, "stop_id")));
    this.project.variants = this.project.variants.filter((v) => routes.has(v.route)).map((v) => (v.stops.every((s) => stops.has(s)) ? v : { ...v, stops: v.stops.filter((s) => stops.has(s)) }));
    const known = new Set(this.project.variants.map((v) => this.signature(v.route, v.dir, v.stops)));
    let shapes = null;
    for (const [sig, trips] of this.tripsBySignature()) {
      const t = trips[0];
      if (known.has(sig) || !routes.has(t.route_id)) continue;
      const list = this.timesByTrip().get(t.trip_id).map((r) => this.get("stop_times.txt", r, "stop_id"));
      if (!list.every((s) => stops.has(s))) continue;
      shapes ||= this.shapeIndex();
      this.newVariant(t.route_id, { dir: +t.direction_id || 0, stops: list, shapeId: t.shape_id || "", shape: shapes.get(t.shape_id) || null, waypoints: null, segs: [] });
    }
  },
  shapeIndex() {
    const m = new Map(), t = this.table("shapes.txt");
    const [id, la, lo, sq] = ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"].map((c) => this.col("shapes.txt", c));
    for (const r of t.rows) { let a = m.get(r[id]); if (!a) m.set(r[id], (a = [])); a.push([+r[sq], +r[lo], +r[la]]); }
    for (const [k, a] of m) m.set(k, a.sort((x, y) => x[0] - y[0]).map((x) => [x[1], x[2]]));
    return m;
  },
  stopPos(id) {
    let m = this._cache.get("pos");
    if (!m) {
      m = new Map();
      for (const r of this.rows("stops.txt")) m.set(this.get("stops.txt", r, "stop_id"), [parseFloat(this.get("stops.txt", r, "stop_lon")), parseFloat(this.get("stops.txt", r, "stop_lat"))]);
      this._cache.set("pos", m);
    }
    const p = m.get(id);
    return p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? p : null;
  },
  stopName(id) { return this.find("stops.txt", "stop_id", id)?.stop_name || id; },
  /* géométrie affichée : le tracé, sinon les arrêts reliés en ligne droite */
  line(v) { return v.shape?.length > 1 ? v.shape : v.stops.map((s) => this.stopPos(s)).filter(Boolean); },
  distances(v, stops = v.stops) {
    const pts = stops.map((s) => this.stopPos(s) || [0, 0]);
    if (v.shape?.length > 1) return alongLine(v.shape, pts);
    const out = [0];
    for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + metres(pts[i - 1], pts[i]));
    return out;
  },
  travel(m) { return Math.max(30, Math.round(m / (this.project.speed / 3.6) / 30) * 30); },

  SHAPE_TABLES: ["shapes.txt", "trips.txt", "stop_times.txt"],
  /* à appeler dans change(SHAPE_TABLES) : écrit le tracé et le rattache aux voyages du parcours */
  writeShape(vid, shape) {
    let v = this.variant(vid);
    const trips = this.tripsOf(v), ids = new Set(trips.map((t) => t.trip_id));
    const tid = this.col("trips.txt", "trip_id"), sh = this.col("trips.txt", "shape_id");
    const shared = v.shapeId && (this.rows("trips.txt").some((r) => r[sh] === v.shapeId && !ids.has(r[tid])) || this.project.variants.some((x) => x.id !== vid && x.shapeId === v.shapeId));
    const id = !v.shapeId || shared ? this.newId("sh", "shapes.txt", "shape_id") : v.shapeId;
    this.remove("shapes.txt", this.where("shapes.txt", "shape_id", id));
    const has = shape && shape.length > 1;
    if (has) this.add("shapes.txt", ...shape.map((p, i) => ({ shape_id: id, shape_pt_lat: p[1].toFixed(6), shape_pt_lon: p[0].toFixed(6), shape_pt_sequence: i, shape_dist_traveled: "" })));
    this.setVariant(vid, { shape: has ? shape : null, shapeId: id });
    if (ids.size) {
      this.update("trips.txt", (r) => ids.has(r[tid]), { shape_id: has ? id : "" });
      const st = this.col("stop_times.txt", "trip_id"), dist = this.col("stop_times.txt", "shape_dist_traveled");
      this.update("stop_times.txt", (r) => ids.has(r[st]) && r[dist], { shape_dist_traveled: "" });
    }
  },

  STOP_TABLES: ["trips.txt", "stop_times.txt", "frequencies.txt"],
  /* à appeler dans change(STOP_TABLES) : change les arrêts d'un parcours en conservant les horaires connus */
  writeStops(vid, stops) {
    const v = this.variant(vid), trips = this.tripsOf(v);
    this.setVariant(vid, { stops });
    if (!trips.length) return;
    if (stops.length < 2) return this.dropTrips(trips.map((t) => t.trip_id));
    const times = this.timesByTrip(), C = (c) => this.col("stop_times.txt", c);
    const sid = C("stop_id"), arr = C("arrival_time"), dep = C("departure_time"), seq = C("stop_sequence"), dist = C("shape_dist_traveled"), tid = C("trip_id");
    const d = this.distances(this.variant(vid), stops), ids = new Set(trips.map((t) => t.trip_id)), rows = [];
    for (const trip of trips) {
      const old = [...times.get(trip.trip_id)];
      const kept = stops.map((s) => { const i = old.findIndex((r) => r && r[sid] === s); if (i < 0) return null; const r = old[i]; old[i] = null; return r; });
      let A = kept.map((r) => (r ? parseTime(r[arr] || r[dep]) : -1)), D = kept.map((r) => (r ? parseTime(r[dep] || r[arr]) : -1));
      const known = A.map((a, i) => (a >= 0 ? i : -1)).filter((i) => i >= 0);
      const start = parseTime(times.get(trip.trip_id)[0][dep]);
      let last = -1, ordered = true;
      for (const i of known) { if (A[i] < last) ordered = false; last = D[i]; }
      if (!known.length || !ordered) { A = []; D = []; let t = Math.max(0, start); stops.forEach((_, i) => { if (i) t += this.travel(d[i] - d[i - 1]); A[i] = D[i] = t; }); }
      else for (let i = 0; i < stops.length; i++) {
        if (A[i] >= 0) continue;
        const prev = [...known].reverse().find((k) => k < i), next = known.find((k) => k > i);
        let t;
        if (prev !== undefined && next !== undefined) t = D[prev] + (A[next] - D[prev]) * ((d[i] - d[prev]) / (d[next] - d[prev] || 1));
        else if (prev !== undefined) t = D[prev] + this.travel(d[i] - d[prev]);
        else t = A[next] - this.travel(d[next] - d[i]);
        A[i] = D[i] = Math.max(0, Math.round(t));
      }
      stops.forEach((s, i) => {
        const row = kept[i] ? [...kept[i]] : this.table("stop_times.txt").head.map(() => "");
        row[tid] = trip.trip_id; row[sid] = s; row[seq] = String(i + 1); row[arr] = gtfsTime(A[i]); row[dep] = gtfsTime(D[i]); row[dist] = "";
        rows.push(row);
      });
    }
    const t = this.table("stop_times.txt");
    t.rows = t.rows.filter((r) => !ids.has(r[tid])).concat(rows);
    this.touch("stop_times.txt");
  },
  dropTrips(ids) {
    const set = new Set(ids);
    for (const name of ["trips.txt", "stop_times.txt", "frequencies.txt"]) {
      if (!this.project.tables[name]) continue;
      const i = this.col(name, "trip_id");
      this.remove(name, (r) => set.has(r[i]));
    }
  },
  addTrips(vid, { service, first, last, headway, dwell, headsign }) {
    const v = this.variant(vid);
    if (v.stops.length < 2) throw new Error("Il faut au moins deux arrêts sur le parcours.");
    if (!service) throw new Error("Créez d'abord un calendrier.");
    if (first < 0 || (last >= 0 && last < first)) throw new Error("Horaires invalides.");
    const d = this.distances(v), head = headsign || this.stopName(v.stops.at(-1));
    let id = this.tripsOf(v).length, n = 0;
    const used = new Set(this.rows("trips.txt").map((r) => this.get("trips.txt", r, "trip_id")));
    const trips = [], rows = [];
    for (let start = first; start <= (last >= 0 && headway > 0 ? last : first) && n < 500; start += headway > 0 ? headway : 1, n++) {
      let trip;
      do { trip = `${v.route}_${v.dir}_${++id}`; } while (used.has(trip));
      used.add(trip);
      trips.push({ route_id: v.route, service_id: service, trip_id: trip, trip_headsign: head, direction_id: v.dir, shape_id: v.shape ? v.shapeId : "" });
      let t = start;
      v.stops.forEach((s, i) => {
        if (i) t += this.travel(d[i] - d[i - 1]);
        const out = t + (i && i < v.stops.length - 1 ? dwell : 0);
        rows.push({ trip_id: trip, arrival_time: gtfsTime(t), departure_time: gtfsTime(out), stop_id: s, stop_sequence: i + 1 });
        t = out;
      });
    }
    this.add("trips.txt", ...trips);
    this.add("stop_times.txt", ...rows);
    return n;
  },

  /* ---------- suppressions ---------- */
  deleteVariant(vid) {
    const v = this.variant(vid);
    this.dropTrips(this.tripsOf(v).map((t) => t.trip_id));
    this.project.variants = this.project.variants.filter((x) => x.id !== vid);
    const i = this.col("trips.txt", "shape_id");
    if (v.shapeId && !this.rows("trips.txt").some((r) => r[i] === v.shapeId) && !this.project.variants.some((x) => x.shapeId === v.shapeId)) this.remove("shapes.txt", this.where("shapes.txt", "shape_id", v.shapeId));
  },
  deleteRoute(route) {
    for (const v of this.variantsOf(route)) this.deleteVariant(v.id);
    const i = this.col("trips.txt", "route_id"), t = this.col("trips.txt", "trip_id");
    this.dropTrips(this.rows("trips.txt").filter((r) => r[i] === route).map((r) => r[t]));
    this.remove("routes.txt", this.where("routes.txt", "route_id", route));
    if (this.project.tables["fare_rules.txt"]) this.remove("fare_rules.txt", this.where("fare_rules.txt", "route_id", route));
  },
  deleteStop(id) {
    for (const v of this.project.variants.filter((x) => x.stops.includes(id))) this.writeStops(v.id, this.variant(v.id).stops.filter((s) => s !== id));
    if (this.project.tables["stop_times.txt"]) this.remove("stop_times.txt", this.where("stop_times.txt", "stop_id", id));
    this.remove("stops.txt", this.where("stops.txt", "stop_id", id));
    this.update("stops.txt", this.where("stops.txt", "parent_station", id), { parent_station: "" });
    if (this.project.tables["transfers.txt"]) { const a = this.col("transfers.txt", "from_stop_id"), b = this.col("transfers.txt", "to_stop_id"); this.remove("transfers.txt", (r) => r[a] === id || r[b] === id); }
  },
  deleteService(id) {
    const i = this.col("trips.txt", "service_id"), t = this.col("trips.txt", "trip_id");
    this.dropTrips(this.rows("trips.txt").filter((r) => r[i] === id).map((r) => r[t]));
    for (const n of ["calendar.txt", "calendar_dates.txt"]) if (this.project.tables[n]) this.remove(n, this.where(n, "service_id", id));
  },
  services() {
    return [...new Set(["calendar.txt", "calendar_dates.txt"].flatMap((n) => this.rows(n).map((r) => this.get(n, r, "service_id"))))];
  },

  /* ---------- sortie ---------- */
  csv(name) {
    const t = this.project.tables[name], quote = (v) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
    const out = [t.head.map(quote).join(",")];
    for (const r of t.rows) out.push(t.head.map((_, i) => quote(r[i] ?? "")).join(","));
    return out.join("\n") + "\n";
  },
  texts() {
    const required = ["agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt"];
    for (const n of required) this.table(n);
    return Object.fromEntries(Object.entries(this.project.tables).filter(([n, t]) => t.rows.length || required.includes(n)).map(([n]) => [n, this.csv(n)]));
  },
  /* ce qui empêcherait le fichier d'être un GTFS complet */
  problems() {
    const out = [], count = (label, n) => n && out.push(`${label} : ${n}`);
    if (!this.rows("agency.txt").length) out.push(T("Aucun réseau (agency.txt)"));
    count(T("Réseaux incomplets (nom, URL ou fuseau horaire)"), this.list("agency.txt").filter((a) => !a.agency_name || !a.agency_url || !a.agency_timezone).length);
    if (!this.rows("stops.txt").length) out.push(T("Aucun arrêt"));
    if (!this.rows("routes.txt").length) out.push(T("Aucune ligne"));
    if (!this.rows("trips.txt").length) out.push(T("Aucun voyage (horaires à créer)"));
    if (!this.services().length) out.push(T("Aucun calendrier"));
    count(T("Arrêts sans nom"), this.list("stops.txt").filter((s) => !s.stop_name && +s.location_type < 3).length);
    count(T("Lignes sans nom court ni long"), this.list("routes.txt").filter((r) => !r.route_short_name && !r.route_long_name).length);
    const used = new Set(this.rows("trips.txt").map((r) => this.get("trips.txt", r, "route_id")));
    count(T("Lignes sans voyage"), this.list("routes.txt").filter((r) => !used.has(r.route_id)).length);
    count(T("Parcours sans voyage (non enregistrés dans le GTFS)"), this.project.variants.filter((v) => v.stops.length && !this.tripsOf(v).length).length);
    const services = new Set(this.services());
    count(T("Voyages liés à un calendrier inexistant"), this.rows("trips.txt").filter((r) => !services.has(this.get("trips.txt", r, "service_id"))).length);
    return out;
  },
  files() { return [...Object.entries(this.texts()), ...this.project.extras]; },
};
addEventListener("pagehide", () => Edit.project && Edit.dirty.size && Edit.flush());
document.addEventListener("visibilitychange", () => document.hidden && Edit.project && Edit.dirty.size && Edit.flush());
