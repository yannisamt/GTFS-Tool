/* Vue « Timeline » : Gantt par ligne, par voyage ou par bloc, et graphique de marche. */
"use strict";
const Timeline = {
  mode: "routes", route: -1, dir: "", zoom: 90, LEFT: 170, ROW: 22, TOP: 26, items: [],
  MODES: [["routes", "Toutes les lignes"], ["trips", "Voyages d'une ligne"], ["blocks", "Blocs (véhicules)"], ["marey", "Graphique de marche"]],
  rows() {
    const runs = [...runsOn(S.date)].filter((i) => routeShown(F.trips[F.runT[i]].route));
    const rows = new Map();
    const add = (key, label, color, run) => { if (!rows.has(key)) rows.set(key, { label, color, runs: [] }); rows.get(key).runs.push(run); };
    for (const i of runs) {
      const t = F.trips[F.runT[i]], r = F.routes[t.route];
      if (this.mode === "routes") add(t.route, r.name, r.col, i);
      else if (this.mode === "blocks") add(t.block ? t.fi + "/" + t.block : "?" + i, t.block ? T("Bloc") + " " + t.block : r.name + " (" + T("sans bloc") + ")", r.col, i);
      else if (t.route === this.route && (this.dir === "" || t.dir === +this.dir)) add(i, hm(F.start[i]) + " → " + headsign(t), r.col, i);
    }
    const list = [...rows.values()];
    if (this.mode !== "trips") list.sort((a, b) => a.label.localeCompare(b.label, I18n.locale(), { numeric: true }));
    return list;
  },
  render(el) {
    if (!F) return (el.innerHTML = emptyView());
    if (!F.routes[this.route]) this.route = Math.max(0, F.routes.findIndex((r) => r.patterns.length));
    el.innerHTML = `<div class="tl"><canvas id="tlc"></canvas><div id="tlscroll"><div id="tlsize"></div></div><div id="tip" hidden></div></div>`;
    this.cv = $("#tlc"); this.sc = $("#tlscroll"); this.tip = $("#tip");
    this.data = this.mode === "marey" ? null : this.rows();
    this.resize();
    this.sc.scrollLeft = Math.max(0, (S.time / 3600) * this.zoom - this.sc.clientWidth / 3);
    this.sc.onscroll = () => this.draw();
    this.sc.onmousemove = (e) => this.hover(e);
    this.sc.onmouseleave = () => (this.tip.hidden = true);
    this.sc.onclick = (e) => {
      const hit = this.hit(e);
      if (hit) return select("trip", hit.run, { date: S.date }, false);
      const x = e.offsetX - this.sc.scrollLeft;
      if (x > this.LEFT) setTime(Math.round((((x + this.sc.scrollLeft - this.LEFT) / this.zoom) * 3600) / 60) * 60);
    };
    this.draw();
  },
  resize() {
    const hours = Math.ceil(F.maxTime / 3600);
    const h = this.mode === "marey" ? 0 : this.data.length * this.ROW + this.TOP;
    $("#tlsize").style.width = this.LEFT + hours * this.zoom + 20 + "px";
    $("#tlsize").style.height = h + "px";
  },
  setZoom(f) {
    const center = (this.sc.scrollLeft + this.sc.clientWidth / 2 - this.LEFT) / this.zoom;
    this.zoom = Math.max(30, Math.min(1200, this.zoom * f));
    this.resize();
    this.sc.scrollLeft = center * this.zoom + this.LEFT - this.sc.clientWidth / 2;
    this.draw();
  },
  draw() {
    if (!F || S.view !== "timeline" || !this.cv?.isConnected) return;
    const w = this.sc.clientWidth, h = this.sc.clientHeight, dpr = devicePixelRatio || 1;
    this.cv.width = w * dpr; this.cv.height = h * dpr; this.cv.style.width = w + "px"; this.cv.style.height = h + "px";
    const g = this.cv.getContext("2d"), css = getComputedStyle(document.documentElement);
    const txt = css.getPropertyValue("--txt"), line = css.getPropertyValue("--line"), panel = css.getPropertyValue("--panel");
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    g.font = "12px system-ui";
    g.textBaseline = "middle";
    const sx = this.sc.scrollLeft, sy = this.sc.scrollTop, X = (s) => this.LEFT + (s / 3600) * this.zoom - sx;
    this.items = [];
    g.strokeStyle = line; g.lineWidth = 1;
    const step = this.zoom >= 360 ? 900 : this.zoom >= 150 ? 1800 : 3600;
    for (let s = 0; s <= F.maxTime + 3600; s += step) {
      const x = X(s);
      if (x < this.LEFT || x > w) continue;
      g.globalAlpha = s % 3600 ? 0.4 : 1;
      g.beginPath(); g.moveTo(x, this.TOP); g.lineTo(x, h); g.stroke();
    }
    g.globalAlpha = 1;
    g.save();
    g.beginPath(); g.rect(this.LEFT, this.TOP, w - this.LEFT, h - this.TOP); g.clip();
    let labels = [];
    if (this.mode === "marey") labels = this.marey(g, X, h);
    else {
      const from = Math.floor(sy / this.ROW), to = Math.min(this.data.length, from + Math.ceil(h / this.ROW) + 1);
      for (let k = from; k < to; k++) {
        const row = this.data[k], y = this.TOP + k * this.ROW - sy;
        labels.push([row.label, y + this.ROW / 2]);
        g.fillStyle = row.color;
        g.globalAlpha = this.mode === "routes" ? 0.55 : 0.9;
        for (const run of row.runs) {
          const x1 = X(F.start[run]), x2 = Math.max(x1 + 2, X(F.end[run]));
          if (x2 < this.LEFT || x1 > w) continue;
          g.fillRect(x1, y + 4, x2 - x1 - 1, this.ROW - 8);
          this.items.push({ run, x1, x2, y1: y + 3, y2: y + this.ROW - 3 });
        }
        g.globalAlpha = 1;
      }
    }
    const now = X(S.time);
    g.strokeStyle = "#f03e3e"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(now, this.TOP); g.lineTo(now, h); g.stroke();
    g.restore();
    g.fillStyle = panel; g.fillRect(0, 0, w, this.TOP); g.fillRect(0, this.TOP, this.LEFT, h);
    g.fillStyle = txt;
    for (let s = 0; s <= F.maxTime + 3600; s += step) if (X(s) >= this.LEFT) g.fillText(hm(s), X(s) - 14, 13);
    for (const [label, y] of labels) {
      if (y < this.TOP + 4) continue;
      let t = label;
      while (t.length > 1 && g.measureText(t).width > this.LEFT - 14) t = t.slice(0, -2) + "…";
      g.fillText(t, 8, y);
    }
    if (this.mode === "marey" ? !this.items.length && !this.segments.length : !this.data.length) g.fillText(T("Aucune course pour cette date et ces filtres."), this.LEFT + 20, this.TOP + 30);
  },
  /* distance en ordonnée, temps en abscisse */
  marey(g, X, h) {
    const r = F.routes[this.route], on = activeServices(S.date);
    const pats = r.patterns.filter((p) => F.runsByPat[p].some((i) => on[F.trips[F.runT[i]].svc]));
    this.segments = [];
    if (!pats.length) return [];
    const ref = [...pats].sort((a, b) => F.patterns[b].stops.length - F.patterns[a].stops.length)[0];
    const p0 = F.patterns[ref], len = p0.dist.at(-1) - p0.dist[0] || 1;
    const pos = new Map(), byName = new Map();
    p0.stops.forEach((s, k) => { const v = (p0.dist[k] - p0.dist[0]) / len; pos.set(s, v); byName.set(F.stops[s].name, v); });
    const Y = (v) => this.TOP + 14 + v * (h - this.TOP - 28);
    const labels = [];
    let lastY = -99;
    g.strokeStyle = "#8886"; g.lineWidth = 1;
    p0.stops.forEach((s) => {
      const y = Y(pos.get(s));
      g.beginPath(); g.moveTo(this.LEFT, y); g.lineTo(this.sc.clientWidth, y); g.stroke();
      if (y - lastY >= 13) { labels.push([F.stops[s].name, y]); lastY = y; }
    });
    g.lineWidth = 1.4;
    for (const pi of pats) {
      const p = F.patterns[pi];
      if (this.dir !== "" && p.dir !== +this.dir) continue;
      for (const run of F.runsByPat[pi]) {
        const t = F.trips[F.runT[run]];
        if (!on[t.svc]) continue;
        g.strokeStyle = p.dir ? "#f08c00" : r.col;
        g.beginPath();
        let prev = null;
        p.stops.forEach((s, k) => {
          const v = pos.get(s) ?? byName.get(F.stops[s].name);
          if (v === undefined) { prev = null; return; }
          const y = Y(v), xa = X(F.arr[t.off + k] + F.runS[run]), xd = X(F.dep[t.off + k] + F.runS[run]);
          if (prev) { g.lineTo(xa, y); this.segments.push([prev[0], prev[1], xa, y, run]); } else g.moveTo(xa, y);
          g.lineTo(xd, y);
          prev = [xd, y];
        });
        g.stroke();
      }
    }
    return labels;
  },
  hit(e) {
    const x = e.offsetX - this.sc.scrollLeft, y = e.offsetY - this.sc.scrollTop;
    if (x < this.LEFT || y < this.TOP) return null;
    if (this.mode !== "marey") return this.items.find((i) => x >= i.x1 && x <= i.x2 && y >= i.y1 && y <= i.y2);
    let best = null, bd = 6;
    for (const [x1, y1, x2, y2, run] of this.segments || []) {
      const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
      if (d < bd) { bd = d; best = { run }; }
    }
    return best;
  },
  hover(e) {
    const hit = this.hit(e);
    this.sc.style.cursor = hit ? "pointer" : "crosshair";
    this.tip.hidden = !hit;
    if (!hit) return;
    const t = F.trips[F.runT[hit.run]];
    this.tip.textContent = `${F.routes[t.route].name} → ${headsign(t)} · ${hm(F.start[hit.run])}–${hm(F.end[hit.run])}`;
    this.tip.style.left = Math.min(e.offsetX - this.sc.scrollLeft + 12, this.sc.clientWidth - 260) + "px";
    this.tip.style.top = e.offsetY - this.sc.scrollTop + 14 + "px";
  },
};
