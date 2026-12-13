/* Suivi des routes OpenStreetMap, en voiture ou en bus.
   Deux moteurs : serveur Valhalla, ou calcul local à partir des données Overpass. */
"use strict";
const Routing = {
  VALHALLA: "https://valhalla1.openstreetmap.de/route",
  OVERPASS: "https://overpass-api.de/api/interpreter",
  cache: new Map(), graphs: [], last: 0,

  /* points [[lon,lat]…] → un tracé par paire de points consécutifs */
  async route(points, profile) {
    if (points.length < 2) return [];
    if (profile === "straight") return points.slice(1).map((p, i) => [points[i], p]);
    const engine = Store.settings.router || "valhalla";
    if (engine === "local") return this.local(points, profile);
    try { return await this.valhalla(points, profile); }
    catch (e) {
      try { const out = await this.local(points, profile); toast(T("Serveur de routage indisponible : tracé calculé localement.")); return out; }
      catch { throw e; }
    }
  },

  async valhalla(points, profile) {
    const out = [];
    /* 20 points au maximum par requête, et une requête par seconde */
    for (let i = 0; i < points.length - 1; i += 19) {
      const chunk = points.slice(i, i + 20);
      const body = { locations: chunk.map((p, k) => ({ lat: +p[1].toFixed(6), lon: +p[0].toFixed(6), type: k && k < chunk.length - 1 ? "break_through" : "break" })), costing: profile === "bus" ? "bus" : "auto" };
      const wait = this.last + 1100 - Date.now();
      this.last = Date.now() + Math.max(0, wait);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const res = await fetch((Store.settings.valhalla || this.VALHALLA) + "?json=" + encodeURIComponent(JSON.stringify(body)), { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(res.status === 400 ? "Aucune route trouvée entre ces points." : "HTTP " + res.status);
      const legs = (await res.json()).trip?.legs;
      if (legs?.length !== chunk.length - 1) throw new Error("Aucune route trouvée entre ces points.");
      for (const leg of legs) out.push(this.decode(leg.shape, 1e6));
    }
    return out;
  },
  decode(str, factor) {
    const out = [];
    let i = 0, lat = 0, lon = 0;
    const next = () => { let b, shift = 0, v = 0; do { b = str.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32); return v & 1 ? ~(v >> 1) : v >> 1; };
    while (i < str.length) { lat += next(); lon += next(); out.push([lon / factor, lat / factor]); }
    return out;
  },

  /* ---------- moteur local ---------- */
  /* sens autorisés d'une voie OSM : null si interdite, sinon [avant, arrière] */
  access(tags, profile) {
    const hw = tags.highway, bus = profile === "bus";
    const no = (v) => v === "no" || v === "private";
    const yes = (v) => ["yes", "designated", "permissive", "destination", "official"].includes(v);
    const busTag = tags.bus ?? tags.psv;
    if (hw === "busway" || hw === "bus_guideway") { if (!bus) return null; }
    else if (hw === "pedestrian" || hw === "track" || hw === "path" || hw === "footway" || hw === "cycleway") { if (!(bus && yes(busTag))) return null; }
    const general = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
    if (bus) {
      if (no(busTag)) return null;
      if (!yes(busTag) && hw !== "busway" && hw !== "bus_guideway" && no(tags.motor_vehicle ?? tags.vehicle ?? tags.access)) return null;
    } else if (no(general)) return null;
    let one = tags.oneway;
    if (one === undefined && (tags.junction === "roundabout" || tags.junction === "circular" || hw === "motorway")) one = "yes";
    let fwd = true, back = true;
    if (one === "yes" || one === "1" || one === "true") back = false;
    else if (one === "-1" || one === "reverse") fwd = false;
    if (bus) {
      const exempt = tags["oneway:bus"] === "no" || tags["oneway:psv"] === "no" || ["busway", "busway:left", "busway:right", "busway:both"].some((k) => String(tags[k] || "").startsWith("opposite"))
        || tags["lanes:bus:backward"] > 0 || tags["lanes:psv:backward"] > 0;
      if (exempt) fwd = back = true;
      /* sens propre aux bus */
      if (tags["oneway:bus"] === "yes" && one === undefined) back = false;
    }
    return fwd || back ? [fwd, back] : null;
  },
  async fetchArea([w, s, e, n]) {
    const hit = this.graphs.find((g) => g.box[0] <= w && g.box[1] <= s && g.box[2] >= e && g.box[3] >= n);
    if (hit) return hit.ways;
    const area = `(${s},${w},${n},${e})`;
    const roads = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|busway|bus_guideway|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
    /* les chemins ne sont demandés que si les bus y sont autorisés */
    const data = `[out:json][timeout:25];(way["highway"~"^(${roads})$"]${area};way["highway"~"^(track|footway|path|cycleway)$"]["bus"~"^(yes|designated)$"]${area};);out body geom;`;
    const res = await fetch(Store.settings.overpass || this.OVERPASS, { method: "POST", body: new URLSearchParams({ data }), signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error("Overpass : HTTP " + res.status);
    const ways = (await res.json()).elements.filter((x) => x.type === "way" && x.geometry);
    this.graphs.push({ box: [w, s, e, n], ways });
    if (this.graphs.length > 12) this.graphs.shift();
    return ways;
  },
  build(ways, profile) {
    const pos = new Map(), adj = new Map(), segs = [];
    const link = (a, b, d) => { let l = adj.get(a); if (!l) adj.set(a, (l = [])); l.push([b, d]); };
    for (const way of ways) {
      const dirs = this.access(way.tags || {}, profile);
      if (!dirs) continue;
      for (let i = 0; i < way.nodes.length; i++) if (way.geometry[i]) pos.set(way.nodes[i], [way.geometry[i].lon, way.geometry[i].lat]);
      for (let i = 1; i < way.nodes.length; i++) {
        const a = way.nodes[i - 1], b = way.nodes[i];
        if (!pos.has(a) || !pos.has(b)) continue;
        /* les voies lentes sont pénalisées */
        const weight = { service: 1.4, living_street: 1.6, pedestrian: 2, residential: 1.15, track: 2.5 }[way.tags.highway] || 1;
        const d = metres(pos.get(a), pos.get(b)) * weight;
        if (dirs[0]) link(a, b, d);
        if (dirs[1]) link(b, a, d);
        segs.push([a, b, dirs, d]);
      }
    }
    return { pos, adj, segs };
  },
  snap(g, p) {
    let best = null, bd = 250;
    const k = Math.cos((p[1] * Math.PI) / 180);
    for (const seg of g.segs) {
      const a = g.pos.get(seg[0]), b = g.pos.get(seg[1]), dx = (b[0] - a[0]) * k, dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      const q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], d = metres(p, q);
      if (d < bd) { bd = d; best = { seg, t, q }; }
    }
    if (!best) throw new Error("Aucune route praticable à moins de 250 m d'un des points.");
    return best;
  },
  /* plus court chemin entre deux points projetés sur le réseau (Dijkstra avec tas binaire) */
  path(g, from, to) {
    const [a, b, dirs, len] = from.seg, [c, d, dirs2, len2] = to.seg;
    if (from.seg === to.seg && ((dirs[0] && to.t >= from.t) || (dirs[1] && to.t <= from.t))) return [from.q, to.q];
    const ends = new Map();
    if (dirs2[0]) ends.set(c, len2 * to.t);
    if (dirs2[1]) ends.set(d, len2 * (1 - to.t));
    const dist = new Map(), prev = new Map(), heap = [];
    const push = (node, cost, parent) => {
      if (cost >= (dist.get(node) ?? Infinity)) return;
      dist.set(node, cost); prev.set(node, parent);
      let i = heap.push([cost, node]) - 1;
      while (i > 0) { const up = (i - 1) >> 1; if (heap[up][0] <= heap[i][0]) break; [heap[up], heap[i]] = [heap[i], heap[up]]; i = up; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let m = i;
          for (const j of [2 * i + 1, 2 * i + 2]) if (j < heap.length && heap[j][0] < heap[m][0]) m = j;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
        }
      }
      return top;
    };
    if (dirs[0]) push(b, len * (1 - from.t), null);
    if (dirs[1]) push(a, len * from.t, null);
    let best = Infinity, end = null;
    while (heap.length) {
      const [cost, node] = pop();
      if (cost >= best) break;
      if (cost > dist.get(node)) continue;
      if (ends.has(node) && cost + ends.get(node) < best) { best = cost + ends.get(node); end = node; }
      for (const [next, w] of g.adj.get(node) || []) push(next, cost + w, node);
    }
    if (end === null) throw new Error("Aucune route trouvée entre ces points.");
    const nodes = [];
    for (let n = end; n !== null; n = prev.get(n)) nodes.push(g.pos.get(n));
    return [from.q, ...nodes.reverse(), to.q];
  },
  box(points) {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const w = Math.min(...xs), e = Math.max(...xs), s = Math.min(...ys), n = Math.max(...ys);
    const mx = Math.max(0.008, (e - w) * 0.25), my = Math.max(0.006, (n - s) * 0.25);
    return [w - mx, s - my, e + mx, n + my].map((v) => +v.toFixed(5));
  },
  async local(points, profile) {
    const small = (b) => (b[2] - b[0]) * (b[3] - b[1]) < 0.04;
    const all = this.box(points), out = [];
    let graph = small(all) ? this.build(await this.fetchArea(all), profile) : null;
    for (let i = 1; i < points.length; i++) {
      let g = graph;
      if (!g) {
        const box = this.box([points[i - 1], points[i]]);
        if (!small(box)) throw new Error("Points trop éloignés pour le calcul local : ajoutez des points intermédiaires.");
        g = this.build(await this.fetchArea(box), profile);
      }
      out.push(this.path(g, this.snap(g, points[i - 1]), this.snap(g, points[i])));
    }
    return out;
  },
};
