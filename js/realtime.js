/* GTFS-Realtime : décodeur protobuf minimal, interrogation périodique et rapprochement avec le théorique. */
"use strict";
const PB = (() => {
  const text = new TextDecoder();
  function decode(buf, schema) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let p = 0;
    const varint = () => {
      let low = 0, mul = 1, n = 0, b;
      const start = p;
      do { if (p >= u8.length) throw new Error("protobuf tronqué"); b = u8[p++]; low += (b & 127) * mul; mul *= 128; n++; } while (b & 128);
      if (n < 8) return low;
      let v = 0n;
      for (let i = p - 1; i >= start; i--) v = (v << 7n) | BigInt(u8[i] & 127);
      return Number(BigInt.asIntN(64, v));
    };
    const out = {};
    while (p < u8.length) {
      const tag = varint(), field = Math.floor(tag / 8), wire = tag & 7;
      const def = schema[field];
      let v;
      if (wire === 0) v = varint();
      else if (wire === 1) { v = view.getFloat64(p, true); p += 8; }
      else if (wire === 5) { v = view.getFloat32(p, true); p += 4; }
      else if (wire === 2) {
        const len = varint();
        if (p + len > u8.length) throw new Error("protobuf tronqué");
        const sub = u8.subarray(p, p + len);
        p += len;
        if (!def) continue;
        v = def[1] === "s" ? text.decode(sub) : typeof def[1] === "object" ? decode(sub, def[1]) : sub;
      } else throw new Error("Ce fichier n'est pas un flux GTFS-Realtime");
      if (!def) continue;
      if (def[2]) (out[def[0]] ||= []).push(v); else out[def[0]] = v;
    }
    return out;
  }
  const s = (n) => [n, "s"], i = (n) => [n], m = (n, x) => [n, x], r = (n, x) => [n, x, true];
  const trip = { 1: s("tripId"), 2: s("startTime"), 3: s("startDate"), 4: i("rel"), 5: s("routeId"), 6: i("directionId") };
  const event = { 1: i("delay"), 2: i("time") };
  const vehicle = { 1: s("id"), 2: s("label"), 3: s("plate") };
  const translated = { 1: r("t", { 1: s("text"), 2: s("lang") }) };
  const entity = {
    1: s("id"), 2: i("deleted"),
    3: m("tripUpdate", { 1: m("trip", trip), 2: r("stu", { 1: i("seq"), 2: m("arr", event), 3: m("dep", event), 4: s("stopId"), 5: i("rel") }), 3: m("vehicle", vehicle), 4: i("timestamp"), 5: i("delay") }),
    4: m("vehicle", { 1: m("trip", trip), 2: m("position", { 1: i("lat"), 2: i("lon"), 3: i("bearing"), 5: i("speed") }), 3: i("seq"), 4: i("status"), 5: i("timestamp"), 7: s("stopId"), 8: m("vehicle", vehicle), 9: i("occupancy") }),
    5: m("alert", { 1: r("periods", { 1: i("start"), 2: i("end") }), 5: r("informed", { 1: s("agencyId"), 2: s("routeId"), 3: i("routeType"), 4: m("trip", trip), 5: s("stopId") }), 6: i("cause"), 7: i("effect"), 8: m("url", translated), 10: m("header", translated), 11: m("description", translated) }),
  };
  const message = { 1: m("header", { 1: s("version"), 3: i("timestamp") }), 2: r("entity", entity) };
  return { read: (buf) => decode(buf, message) };
})();

const tr1 = (t) => ([I18n.lang(), "en"].map((l) => t?.t?.find((x) => x.lang?.toLowerCase().startsWith(l))).find(Boolean) || t?.t?.[0])?.text || "";
const EFFECTS = ["", "Aucun service", "Service réduit", "Retards importants", "Déviation", "Service supplémentaire", "Service modifié", "Autre effet", "Effet inconnu", "Arrêt déplacé", "Aucun effet", "Accessibilité"];

const RT = {
  sources: [],   // {url, feedId, interval, enabled, header, status, timestamp, count, matched, total, message, timer}
  settings: { adjust: true, showVehicles: true, showTheo: true },
  trips: new Map(),   // index de voyage -> [mises à jour]
  vehicles: [], alerts: [], _cache: new Map(),

  add(src) {
    const s = { url: "", feedId: "", interval: 30, enabled: true, header: "", status: "en attente", ...src };
    this.sources.push(s);
    if (s.enabled) this.start(s);
    Store.save();
    return s;
  },
  start(s) {
    this.stop(s);
    s.enabled = true;
    if (!s.url) return;
    const loop = async () => {
      await this.poll(s);
      if (s.enabled && this.sources.includes(s)) s.timer = setTimeout(loop, Math.max(5, s.interval) * 1000);
    };
    loop();
  },
  stop(s) { clearTimeout(s.timer); s.enabled = false; },
  remove(i) { const s = this.sources[i]; this.stop(s); this.sources.splice(i, 1); this.rebuild(); Store.save(); },
  async poll(s) {
    if (s.busy) return;
    s.busy = true;
    try {
      s.status = "chargement…";
      const buf = await (await netFetch(s.url, s.header)).arrayBuffer();
      this.ingest(s, PB.read(buf));
    } catch (e) { s.status = "erreur : " + e.message; }
    s.busy = false;
    this.changed();
  },
  async loadFile(file) {
    try {
      const msg = PB.read(await file.arrayBuffer());
      const s = { url: "", name: file.name, feedId: "", interval: 0, enabled: false, header: "" };
      this.sources.push(s);
      this.ingest(s, msg);
      this.changed();
      toast(T("{name} : entités temps réel : {n}.", { name: file.name, n: s.count }));
    } catch (e) { toast(`${file.name} : ${TM(e.message)}`, true); }
  },
  ingest(s, msg) {
    if (!msg.header) throw new Error("Ce fichier n'est pas un flux GTFS-Realtime");
    s.message = msg;
    s.timestamp = msg.header.timestamp || Math.floor(Date.now() / 1000);
    s.count = msg.entity?.length || 0;
    s.status = "ok";
    this.rebuild();
  },
  /* rapproche les messages des flux statiques chargés */
  rebuild() {
    this.trips.clear(); this.vehicles = []; this.alerts = []; this._cache.clear();
    if (!F) return;
    for (const s of this.sources) {
      if (!s.message) continue;
      const targets = F.maps.filter((m) => !s.feedId || m.feed.id === s.feedId);
      const find = (kind, id) => { if (!id) return undefined; for (const m of targets) { const v = m[kind].get(id); if (v !== undefined) return { i: v, m }; } };
      s.matched = 0; s.total = 0;
      for (const e of s.message.entity || []) {
        if (e.deleted) continue;
        const u = e.tripUpdate || e.vehicle;
        if (u) {
          const t = find("trips", u.trip?.tripId), route = t ? F.trips[t.i].route : find("routes", u.trip?.routeId)?.i;
          if (u.trip?.tripId) { s.total++; if (t) s.matched++; }
          if (e.tripUpdate && t) {
            if (!this.trips.has(t.i)) this.trips.set(t.i, []);
            this.trips.get(t.i).push(e.tripUpdate);
          }
          if (e.vehicle?.position) this.vehicles.push({ ...e.vehicle, id: e.vehicle.vehicle?.label || e.vehicle.vehicle?.id || e.id, tripIx: t?.i, routeIx: route });
        }
        if (e.alert) {
          const routes = new Set(), stops = new Set();
          for (const x of e.alert.informed || []) {
            const r = find("routes", x.routeId), st = find("stops", x.stopId), t = find("trips", x.trip?.tripId);
            if (r) routes.add(r.i);
            if (st) stops.add(st.i);
            if (t) routes.add(F.trips[t.i].route);
          }
          this.alerts.push({ id: e.id, header: (s.simulated ? TM(tr1(e.alert.header)) : tr1(e.alert.header)) || T("Alerte"), description: s.simulated ? TM(tr1(e.alert.description)) : tr1(e.alert.description), url: safeUrl(tr1(e.alert.url)), effect: EFFECTS[e.alert.effect] ? T(EFFECTS[e.alert.effect]) : "", periods: e.alert.periods || [], routes, stops });
        }
      }
    }
  },
  /* état temps réel d'une course : null si aucune information */
  forTrip(trip, date, run) {
    const list = this.trips.get(trip);
    if (!list) return null;
    const key = run + "/" + date;
    let r = this._cache.get(key);
    if (r !== undefined) return r;
    const today = nowInFeed().date;
    const u = list.find((x) => {
      const d = +x.trip.startDate || today;
      if (d !== date) return false;
      if (x.trip.startTime && F.runsByTrip.get(trip).length > 1) return x.trip.startTime.slice(0, 5) === hm(F.start[run]);
      return true;
    });
    r = u ? this.resolve(u, trip, date, run) : null;
    this._cache.set(key, r);
    return r;
  },
  resolve(u, trip, date, run) {
    const tr = F.trips[trip], p = F.patterns[tr.pat], n = p.stops.length, shift = F.runS[run];
    const base = serviceEpoch(date, F.agencies.find((a) => a.fi === tr.fi)?.tz);
    const delays = new Array(n).fill(null), skipped = new Set();
    const bySeq = new Map(), byStop = new Map();
    for (let k = n - 1; k >= 0; k--) { bySeq.set(F.seq[tr.off + k], k); byStop.set(F.stops[p.stops[k]].id, k); }
    const value = (ev, sched) => (!ev ? null : ev.delay !== undefined ? ev.delay : ev.time ? ev.time - (base + sched + shift) : null);
    const marks = [];
    for (const s of u.stu || []) {
      const k = s.seq !== undefined ? bySeq.get(s.seq) : byStop.get(s.stopId);
      if (k === undefined) continue;
      if (s.rel === 1) skipped.add(k);
      const a = value(s.arr, F.arr[tr.off + k]), d = value(s.dep, F.dep[tr.off + k]);
      if (s.rel === 2) marks.push([k, null]);
      else if (a !== null || d !== null) marks.push([k, d ?? a]);
    }
    marks.sort((a, b) => a[0] - b[0]);
    if (!marks.length && u.delay !== undefined) marks.push([0, u.delay]);
    for (const [k, d] of marks) for (let j = k; j < n; j++) delays[j] = d;
    return {
      canceled: u.trip.rel === 3,
      skipped,
      delayStop: (k) => delays[k],
      delayAt: (t) => {
        let last = delays.find((d) => d !== null) ?? 0;
        for (let k = 0; k < n; k++) {
          if (F.dep[tr.off + k] + shift + (delays[k] || 0) > t) return delays[k] ?? last;
          last = delays[k] ?? last;
        }
        return last;
      },
    };
  },
  vehicleFeatures() {
    if (!F) return [];
    return this.vehicles.map((v, i) => {
      if (v.routeIx !== undefined && !routeShown(v.routeIx)) return null;
      const r = F.routes[v.routeIx];
      return { type: "Feature", geometry: { type: "Point", coordinates: [v.position.lon, v.position.lat] }, properties: { rt: i, vehicle: v.id, color: r?.col || "#495057", fg: r?.fg || "#fff", name: (r?.name || String(v.id)).slice(0, 5) } };
    }).filter(Boolean);
  },
  changed() {
    this._cache.clear();
    drawVehicles();
    if (S.sel) renderInsp();
    if (S.tab === "rt") renderRibbon();
    if (S.view === "rt") renderView();
  },
  snapshot() {
    return { sources: this.sources.map((s) => ({ url: s.url || s.name, status: s.status, timestamp: s.timestamp, entities: s.message?.entity || [] })) };
  },
  /* flux simulé à partir du théorique, pour découvrir la fonction sans flux réel */
  simulate() {
    if (!F) return toast(T("Chargez d'abord un flux statique."), true);
    const now = nowInFeed();
    S.date = now.date; S.time = now.time; S.live = true; S.playing = true;
    const entity = [];
    vehicles().slice(0, 400).forEach((v, k) => {
      const trip = F.trips[F.runT[v.i]], st = runState(v.i, v.t), delay = ((k * 97) % 9 - 2) * 60;
      const startDate = String(v.date);
      entity.push({ id: "tu" + k, tripUpdate: { trip: { tripId: trip.id, startDate, rel: k % 29 === 28 ? 3 : 0, startTime: hms(F.start[v.i]) }, stu: [{ seq: F.seq[trip.off], dep: { delay } }] } });
      if (k % 29 !== 28) entity.push({ id: "vp" + k, vehicle: { trip: { tripId: trip.id }, vehicle: { label: "SIM-" + (k + 1) }, position: { lat: st.pos[1] + 0.00015, lon: st.pos[0] + 0.00015 } } });
    });
    const route = F.routes[0];
    entity.push({ id: "al", alert: { header: { t: [{ text: "Alerte simulée : travaux sur la ligne " + route.name }] }, description: { t: [{ text: "Données fictives destinées à la démonstration." }] }, effect: 4, informed: [{ routeId: route.id }] } });
    this.sources = this.sources.filter((s) => !s.simulated);
    const s = { url: "", name: "Simulation (fictive)", simulated: true, feedId: "", enabled: false, header: "" };
    this.sources.push(s);
    this.ingest(s, { header: { version: "2.0" }, entity });
    this.changed();
    syncClock();
  },
};
