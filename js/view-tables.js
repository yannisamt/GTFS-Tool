/* Vue « Données ». */
"use strict";
/* les identifiants GTFS (route_id…) ne se traduisent pas */
const column = (c) => (c.includes("_") ? c : T(c + "|col"));
const Tables = {
  current: "routes", q: "", sort: null, page: 0, raw: "", PAGE: 200,
  LIST: [["routes", "Lignes", "branch_fork"], ["stops", "Arrêts", "location"], ["trips", "Voyages", "vehicle_bus"], ["calendar", "Calendrier de service", "calendar_ltr"], ["agencies", "Réseaux", "building"], ["fares", "Tarifs", "money"], ["raw", "Fichiers bruts", "document_table"]],
  rawNames() { return F ? [...new Set(F.feeds.flatMap((f) => Object.keys(f.data.tables)))].sort() : []; },
  /* concatène un fichier brut sur tous les flux actifs */
  files(names) {
    const FEED = T("flux"), FILE = T("fichier"), cols = [FEED], rows = [];
    for (const name of names) for (const f of F.feeds) {
      const t = f.data.tables[name];
      if (!t) continue;
      if (names.length > 1 && !cols.includes(FILE)) cols.push(FILE);
      for (const h of t.head) if (!cols.includes(h)) cols.push(h);
      for (const r of t.rows) {
        const o = { [FEED]: f.name, [FILE]: name };
        t.head.forEach((h, i) => (o[h] = r[i] ?? ""));
        rows.push(o);
      }
    }
    return { cols, rows: rows.map((o) => ({ v: cols.map((c) => o[c] ?? "") })) };
  },
  build(kind) {
    const feed = (x) => F.feeds[x.fi].name;
    if (kind === "routes") return {
      cols: ["flux", "route_id", "ligne", "nom", "mode", "route_type", "couleur", "voyages", "parcours"].map(column),
      rows: F.routes.map((r, i) => ({ go: ["route", i], color: r.col, v: [feed(r), r.id, r.short, r.long, T(MODES[r.mode][0]), r.type, r.col, r.trips, r.patterns.length] })),
    };
    if (kind === "stops") return {
      cols: ["flux", "stop_id", "code", "nom", "latitude", "longitude", "type", "station", "quai", "zone", "PMR", "lignes"].map(column),
      rows: F.stops.map((s, i) => ({ go: ["stop", i], v: [feed(s), s.id, s.code, s.name, s.lat, s.lon, s.type >= 0 && s.type <= 4 ? T(["Arrêt", "Station", "Accès", "Nœud", "Zone d'embarquement"][s.type]) : s.type, s.parentId, s.plat, s.zone, s.wc === 1 ? T("oui") : s.wc === 2 ? T("non") : "", [...F.stopRoutes[i]].map((r) => F.routes[r].name).join(" ")] })),
    };
    if (kind === "trips") return {
      cols: ["flux", "trip_id", "ligne", "destination", "sens", "service_id", "départ", "arrivée", "arrêts", "shape_id", "block_id", "actif ce jour"].map(column),
      rows: F.trips.map((t, i) => {
        const runs = F.runsByTrip.get(i), on = activeServices(S.date)[t.svc], p = F.patterns[t.pat];
        return { go: runs ? ["trip", runs[0]] : null, v: [feed(t), t.id, F.routes[t.route].name, headsign(t), t.dir, F.services[t.svc].id, runs ? hm(F.start[runs[0]]) + (runs.length > 1 ? ` (×${runs.length})` : "") : "", runs ? hm(F.end[runs.at(-1)]) : "", p ? p.stops.length : 0, t.shape, t.block, on ? T("oui") : T("non")] };
      }),
    };
    if (kind === "calendar") return {
      cols: ["flux", "service_id", "lun", "mar", "mer", "jeu", "ven", "sam", "dim", "début", "fin", "ajouts", "retraits", "courses", "actif ce jour"].map(column),
      rows: F.services.map((s, i) => ({ v: [feed(s), s.id, ...(s.days || [0, 0, 0, 0, 0, 0, 0]).map((d) => (d ? T("oui") : "")), s.start ? dIso(s.start) : "", s.end ? dIso(s.end) : "", s.add.length, s.del.length, F.perSvc[i], activeServices(S.date)[i] ? T("oui") : T("non")] })),
    };
    if (kind === "agencies") return this.files(["agency.txt"]);
    if (kind === "fares") return this.files(["fare_attributes.txt", "fare_rules.txt", "fare_products.txt", "fare_leg_rules.txt", "fare_transfer_rules.txt", "fare_media.txt", "rider_categories.txt", "areas.txt", "stop_areas.txt", "networks.txt", "route_networks.txt", "timeframes.txt"]);
    return this.files([this.raw || this.rawNames()[0]]);
  },
  render(el) {
    if (!F) return (el.innerHTML = emptyView());
    el.innerHTML = `<div class="subbar">${this.LIST.map(([k, n, i]) => `<button data-table="${k}" class="${k === this.current ? "on" : ""}">${ic(i)}${T(n)}</button>`).join("")}
      ${this.current === "raw" ? `<select id="rawSel">${this.rawNames().map((n) => `<option ${n === this.raw ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
      <span class="grow"></span><input type="search" id="tq" placeholder="${T("Filtrer…")}" value="${esc(this.q)}"><button data-export="csv-${this.current}">${ic("arrow_download")}CSV</button></div><div id="tbody" class="tablewrap"></div>`;
    $("#tq").oninput = (e) => { this.q = e.target.value; this.page = 0; this.body(); };
    if ($("#rawSel")) $("#rawSel").onchange = (e) => { this.raw = e.target.value; this.page = 0; this.sort = null; this.render(el); };
    this.data = this.build(this.current);
    this.body();
  },
  body() {
    const { cols, rows } = this.data, q = norm(this.q);
    let list = q ? rows.filter((r) => norm(r.v.join(" ")).includes(q)) : [...rows];
    if (this.sort) {
      const [c, dir] = this.sort;
      list.sort((a, b) => dir * String(a.v[c] ?? "").localeCompare(String(b.v[c] ?? ""), I18n.locale(), { numeric: true }));
    }
    const pages = Math.max(1, Math.ceil(list.length / this.PAGE));
    this.page = Math.min(this.page, pages - 1);
    const truncated = this.current === "raw" && F.feeds.some((f) => { const t = f.data.tables[this.raw || this.rawNames()[0]]; return t && t.count > t.rows.length; });
    $("#tbody").innerHTML = `<table class="grid"><thead><tr>${cols.map((c, i) => `<th data-sort="${i}">${esc(c)}${this.sort?.[0] === i ? (this.sort[1] > 0 ? " (A-Z)" : " (Z-A)") : ""}</th>`).join("")}</tr></thead><tbody>${list.slice(this.page * this.PAGE, (this.page + 1) * this.PAGE).map((r) => `<tr ${r.go ? `class="click" data-go="${r.go.join(":")}"` : ""}>${r.v.map((v, i) => `<td>${r.color && cols[i] === column("couleur") ? `<span class="swatch" style="background:${r.color}"></span>` : ""}${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <div class="pager"><button data-page="-1" ${this.page ? "" : "disabled"}>${ic("chevron_left")}</button><span>${T("Page")} ${this.page + 1} / ${pages} · ${T("{n} lignes|rows", { n: nf(list.length) })}${truncated ? " (" + T("aperçu limité pour ce fichier") + ")" : ""}</span><button data-page="1" ${this.page < pages - 1 ? "" : "disabled"}>${ic("chevron_right")}</button></div>
      ${rows.length ? "" : `<p class="mut pad">${T("Aucune donnée de ce type dans les flux actifs.")}</p>`}`;
  },
};
