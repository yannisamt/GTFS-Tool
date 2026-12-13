/* Calcul d'itinéraire (algorithme RAPTOR) sur les horaires théoriques, entièrement dans le navigateur. */
"use strict";
const Planner = {
  DETOUR: 1.25, // marche réelle estimée à partir de la distance à vol d'oiseau

  dist(a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
    return Math.hypot((a.lon - b.lon) * k, a.lat - b.lat) * 111195;
  },
  walkSec(meters, opts) { return Math.round((meters * this.DETOUR) / (opts.speed / 3.6)); },

  /* grille spatiale des arrêts desservis */
  grid(cell) {
    const g = new Map();
    F.stops.forEach((s, i) => {
      if (!F.stopPats[i].length || !Number.isFinite(s.lat)) return;
      const k = Math.floor(s.lat / cell) + ":" + Math.floor(s.lon / cell);
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(i);
    });
    return (pt, radius) => {
      const out = [], y = Math.floor(pt.lat / cell), x = Math.floor(pt.lon / cell);
      const ry = Math.ceil(radius / 111195 / cell), rx = Math.ceil(radius / (111195 * Math.max(0.2, Math.cos(pt.lat * Math.PI / 180))) / cell);
      for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) for (const i of g.get(y + dy + ":" + (x + dx)) || []) {
        const d = this.dist(pt, F.stops[i]);
        if (d <= radius) out.push([i, d]);
      }
      return out;
    };
  },

  footpaths(near, opts) {
    const links = F.stops.map(() => new Map());
    F.stops.forEach((s, i) => {
      if (!F.stopPats[i].length) return;
      if (opts.transferRadius > 0 && Number.isFinite(s.lat)) for (const [j, d] of near(s, opts.transferRadius)) if (j !== i) links[i].set(j, this.walkSec(d, opts));
      if (s.parent >= 0) for (const j of F.children[s.parent]) if (j !== i && F.stopPats[j].length && !links[i].has(j)) links[i].set(j, Math.max(60, this.walkSec(this.dist(s, F.stops[j]) || 0, opts)));
    });
    /* transfers.txt : temps minimal (type 2) ou correspondance impossible (type 3) */
    F.maps.forEach((m) => {
      const t = m.feed.data.tables["transfers.txt"];
      if (!t) return;
      const col = (n) => t.head.indexOf(n);
      const [a, b, type, min, r1, r2, t1, t2] = ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time", "from_route_id", "to_route_id", "from_trip_id", "to_trip_id"].map(col);
      const expand = (id) => { const i = m.stops.get(id); return i === undefined ? [] : F.children[i].length ? F.children[i] : [i]; };
      for (const row of t.rows) {
        if ([r1, r2, t1, t2].some((c) => c >= 0 && row[c])) continue; // règles propres à une ligne ou un voyage : ignorées
        for (const i of expand(row[a])) for (const j of expand(row[b])) {
          if (i === j) continue;
          if (row[type] === "3") links[i].delete(j);
          else if (row[type] === "2" && row[min] !== "") links[i].set(j, +row[min]);
          else if (!links[i].has(j)) links[i].set(j, this.walkSec(this.dist(F.stops[i], F.stops[j]), opts));
        }
      }
    });
    return links;
  },

  /* courses circulant dans la fenêtre, regroupées en files qui ne se doublent pas */
  timetable(opts, lo, hi) {
    const byPat = new Map();
    const wcStop = (i) => F.stops[i].wc || (F.stops[i].parent >= 0 ? F.stops[F.stops[i].parent].wc : 0);
    for (const off of [-1, 0, 1]) {
      const date = addDays(opts.date, off), base = off * 86400;
      for (const run of runsOn(date)) {
        if (F.end[run] + base < lo - 3600 || F.start[run] + base > hi) continue;
        const trip = F.runT[run], tr = F.trips[trip], route = F.routes[tr.route];
        if (opts.modes && !opts.modes.has(route.mode)) continue;
        if (opts.visibleOnly && !routeShown(tr.route)) continue;
        if (opts.wheelchair && tr.wc === "2") continue;
        const rt = opts.realtime ? RT.forTrip(trip, date, run) : null;
        if (rt?.canceled) continue;
        const stops = F.patterns[tr.pat].stops, n = stops.length;
        const x = { run, date, arr: new Array(n), dep: new Array(n), on: new Array(n), off: new Array(n), k: null };
        for (let k = 0; k < n; k++) {
          const delay = rt?.delayStop(k) || 0, t = F.runS[run] + base + delay;
          x.arr[k] = F.arr[tr.off + k] + t;
          x.dep[k] = F.dep[tr.off + k] + t;
          const usable = !rt?.skipped.has(k) && !(opts.wheelchair && wcStop(stops[k]) === 2);
          x.on[k] = usable && !(F.nopick[tr.off + k] & 1);
          x.off[k] = usable && !(F.nopick[tr.off + k] & 2);
        }
        if (!byPat.has(tr.pat)) byPat.set(tr.pat, []);
        byPat.get(tr.pat).push(x);
      }
    }
    return byPat;
  },

  /* reverse = true : on remonte le temps (recherche « arriver avant ») */
  groups(byPat, reverse) {
    const groups = [];
    for (const [pat, list] of byPat) {
      const stops = reverse ? [...F.patterns[pat].stops].reverse() : F.patterns[pat].stops;
      const trips = !reverse ? list : list.map((x) => ({ run: x.run, date: x.date, arr: x.dep.map((t) => -t).reverse(), dep: x.arr.map((t) => -t).reverse(), on: [...x.off].reverse(), off: [...x.on].reverse() }));
      trips.sort((a, b) => a.dep[0] - b.dep[0] || a.arr.at(-1) - b.arr.at(-1));
      /* une file ne mélange pas des courses aux règles de montée / descente différentes */
      const own = [];
      for (const t of trips) {
        const rules = t.on.map(Number).join("") + t.off.map(Number).join("");
        let g = own.find((g) => { const last = g.trips.at(-1); return g.rules === rules && t.dep.every((d, k) => d >= last.dep[k] && t.arr[k] >= last.arr[k]); });
        if (!g) { g = { stops, trips: [], rules }; own.push(g); }
        g.trips.push(t);
      }
      groups.push(...own);
    }
    const byStop = F.stops.map(() => []);
    groups.forEach((g, gi) => g.stops.forEach((s, k) => byStop[s].push([gi, k])));
    return { groups, byStop };
  },

  /* tau = heure à laquelle on peut monter ; best = meilleure arrivée obtenue après au moins un trajet.
     La marche d'accès et de sortie ne passe que par sources / targets, la marche entre arrêts seulement entre deux trajets. */
  raptor(net, links, sources, targets, t0, opts) {
    const n = F.stops.length, K = opts.maxTransfers + 1;
    const best = new Array(n).fill(Infinity), bestRide = new Array(n).fill(Infinity);
    const tau = [new Array(n).fill(Infinity)], kind = [new Map()], ride = [new Map()], walk = [new Map()];
    let marked = new Set();
    for (const [s, sec] of sources) { tau[0][s] = t0 + sec; kind[0].set(s, 3); marked.add(s); }
    const found = [];
    let bound = Infinity;
    for (let k = 1; k <= K && marked.size; k++) {
      tau[k] = tau[k - 1].slice(); kind[k] = new Map(); ride[k] = new Map(); walk[k] = new Map();
      const queue = new Map(), next = new Set(), arrived = new Map();
      const reach = (s, t, type) => {
        if (t >= best[s] || t >= bound) return false;
        best[s] = t;
        if (t >= tau[k][s]) return false;
        tau[k][s] = t; kind[k].set(s, type); next.add(s);
        return true;
      };
      for (const s of marked) for (const [g, pos] of net.byStop[s]) if (!(queue.get(g) <= pos)) queue.set(g, pos);
      for (const [gi, start] of queue) {
        const g = net.groups[gi];
        let cur = -1, from = 0;
        for (let i = start; i < g.stops.length; i++) {
          const s = g.stops[i];
          if (cur >= 0 && g.trips[cur].off[i]) {
            const a = g.trips[cur].arr[i];
            if (a < bestRide[s] && a < bound) {
              bestRide[s] = a; ride[k].set(s, { g, trip: cur, from, to: i }); arrived.set(s, a);
              reach(s, a, 1);
            }
          }
          const prev = tau[k - 1][s];
          if (prev === Infinity) continue;
          const ready = prev + (k > 1 ? opts.margin : 0);
          if (cur >= 0 && ready > g.trips[cur].dep[i]) continue;
          let lo = 0, hi = cur >= 0 ? cur : g.trips.length;
          while (lo < hi) { const m = (lo + hi) >> 1; if (g.trips[m].dep[i] < ready) lo = m + 1; else hi = m; }
          while (lo < g.trips.length && !g.trips[lo].on[i]) lo++;
          if (lo < g.trips.length && (cur < 0 || lo < cur)) { cur = lo; from = i; }
        }
      }
      for (const [s, a] of arrived) for (const [to, sec] of links[s]) if (reach(to, a + sec, 2)) walk[k].set(to, { from: s, sec });
      marked = next;
      let end = null;
      for (const [s, a] of arrived) if (targets.has(s) && a + targets.get(s) < bound) { bound = a + targets.get(s); end = s; }
      if (end !== null) found.push(this.trace(k, end, { kind, ride, walk }, sources, targets));
    }
    return found;
  },

  /* reconstitue le trajet, dans le sens de la recherche, à partir de la descente finale */
  trace(k, s, label, sources, targets) {
    const legs = [], last = s;
    const board = (r) => {
      const x = label.ride[r].get(s), trip = x.g.trips[x.trip];
      legs.unshift({ type: "ride", run: trip.run, date: trip.date, from: x.g.stops[x.from], to: x.g.stops[x.to], fromPos: x.from, toPos: x.to, n: x.g.stops.length, dep: trip.dep[x.from], arr: trip.arr[x.to] });
      s = x.g.stops[x.from];
    };
    board(k);
    for (let r = k - 1; r >= 0; r--) {
      const type = label.kind[r].get(s);
      if (!type) continue;
      if (type === 3) break;
      if (type === 2) {
        const w = label.walk[r].get(s);
        legs.unshift({ type: "walk", from: w.from, to: s, sec: w.sec });
        s = w.from;
      }
      board(r);
    }
    return { legs, first: s, last, access: sources.get(s), egress: targets.get(last) };
  },

  /* remet le trajet à l'endroit et calcule les horaires de marche */
  finish(j, opts) {
    let { legs, first, last, access, egress } = j;
    if (opts.arriveBy) {
      legs = legs.reverse().map((l) => (l.type === "walk" ? { ...l, from: l.to, to: l.from } : { ...l, from: l.to, to: l.from, dep: -l.arr, arr: -l.dep, fromPos: l.n - 1 - l.toPos, toPos: l.n - 1 - l.fromPos }));
      [first, last, access, egress] = [last, first, egress, access];
    }
    const rides = legs.filter((l) => l.type === "ride");
    if (!rides.length) return null;
    let t = rides[0].dep;
    for (let i = legs.indexOf(rides[0]) - 1; i >= 0; i--) { legs[i].arr = t; t = legs[i].dep = t - legs[i].sec; }
    const dep = t - access;
    let clock = rides[0].dep;
    for (const l of legs.slice(legs.indexOf(rides[0]))) {
      if (l.type === "walk") { l.dep = clock; l.arr = clock + l.sec; }
      clock = l.arr;
    }
    const out = [...(access ? [{ type: "walk", from: "origin", to: first, sec: access, dep, arr: dep + access }] : []), ...legs, ...(egress ? [{ type: "walk", from: last, to: "destination", sec: egress, dep: clock, arr: clock + egress }] : [])];
    return { legs: out, dep, arr: clock + egress, transfers: rides.length - 1, walk: out.reduce((a, l) => a + (l.type === "walk" ? l.sec : 0), 0) };
  },

  /* from / to : {lat, lon, stop?} ; time en secondes ; arriveBy : l'heure est une limite d'arrivée */
  plan(from, to, opts) {
    const near = this.grid(0.005);
    const ends = (p) => {
      const m = new Map(near(p, opts.maxWalk).map(([i, d]) => [i, this.walkSec(d, opts)]));
      if (p.stop !== undefined) for (const i of [p.stop, ...F.children[p.stop]]) if (F.stopPats[i].length) m.set(i, 0);
      return m;
    };
    const origin = ends(from), dest = ends(to);
    if (!origin.size) throw new Error("Aucun arrêt desservi à distance de marche du départ.");
    if (!dest.size) throw new Error("Aucun arrêt desservi à distance de marche de la destination.");
    const byPat = this.timetable(opts, opts.arriveBy ? opts.time - 86400 : opts.time, opts.arriveBy ? opts.time : opts.time + 86400);
    const net = this.groups(byPat, opts.arriveBy);
    let links = this.footpaths(near, opts);
    if (opts.arriveBy) {
      const back = F.stops.map(() => new Map());
      links.forEach((m, i) => m.forEach((sec, j) => back[j].set(i, sec)));
      links = back;
    }
    const sources = opts.arriveBy ? dest : origin, targets = opts.arriveBy ? origin : dest;
    const results = new Map();
    let t0 = opts.arriveBy ? -opts.time : opts.time, kept = [];
    for (let round = 0; round < opts.results * 3; round++) {
      const found = this.raptor(net, links, sources, targets, t0, opts).map((j) => this.finish(j, opts)).filter(Boolean)
        .filter((j) => (opts.arriveBy ? j.arr <= opts.time : j.dep >= opts.time));
      if (!found.length) break;
      for (const j of found) results.set(j.legs.filter((l) => l.type === "ride").map((l) => `${l.run}@${l.date}:${l.from}>${l.to}`).join("|"), j);
      const all = [...results.values()];
      /* on écarte les trajets qui partent plus tôt, arrivent plus tard et ne gagnent aucune correspondance */
      kept = all.filter((a) => !all.some((b) => b !== a && b.dep >= a.dep && b.arr <= a.arr && b.transfers <= a.transfers && (b.dep > a.dep || b.arr < a.arr || b.transfers < a.transfers || b.walk < a.walk)));
      if (kept.length >= opts.results) break;
      t0 = Math.min(...found.map((j) => (opts.arriveBy ? -j.arr : j.dep))) + 1;
    }
    kept.sort((a, b) => (opts.arriveBy ? b.dep - a.dep : a.arr - b.arr));
    kept = kept.slice(0, opts.results);
    const d = this.dist(from, to);
    if (d <= opts.maxWalk * 2) {
      const sec = this.walkSec(d, opts), dep = opts.arriveBy ? opts.time - sec : opts.time;
      kept.push({ legs: [{ type: "walk", from: "origin", to: "destination", sec, dep, arr: dep + sec }], dep, arr: dep + sec, transfers: 0, walk: sec });
    }
    const order = { time: (a, b) => (opts.arriveBy ? b.dep - a.dep : a.arr - b.arr), transfers: (a, b) => a.transfers - b.transfers || a.arr - b.arr, walk: (a, b) => a.walk - b.walk || a.arr - b.arr, duration: (a, b) => a.arr - a.dep - (b.arr - b.dep) };
    return kept.sort(order[opts.sort] || order.time);
  },
};
