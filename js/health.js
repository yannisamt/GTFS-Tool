/* « Feed Health » : contrôles de cohérence par flux (ne remplace pas le validateur officiel MobilityData). */
"use strict";
const Health = {
  cache: new WeakMap(), open: new Set(),
  SEV: { error: ["Erreur", "error_circle"], warn: ["Avertissement", "warning"], info: ["Info", "info"] },
  check(feed) {
    let res = this.cache.get(feed.data);
    if (res) return { feed, ...res };
    const d = feed.data, checks = d.issues.map((c) => ({ ...c, samples: [...c.samples] }));
    const add = (sev, title, list, help) => { if (list.length) checks.push({ sev, title, count: list.length, samples: list.slice(0, 50), help }); };
    const today = tzParts(Date.now(), d.agencies[0]?.tz).date;
    let last = 0;
    for (const s of d.services) { if (s.days?.some(Boolean)) last = Math.max(last, s.end); for (const x of s.add) last = Math.max(last, x); }
    if (last && last < today) add("error", "Flux expiré", [T("Dernier jour de service : {d}", { d: dFr(last) })]);
    else if (last && last < addDays(today, 30)) add("warn", "Flux qui expire dans moins de 30 jours", [dFr(last)]);
    for (const f of ["agency.txt"]) if (!d.tables[f]) add("error", "Fichier obligatoire absent", [f]);
    if (!d.tables["calendar.txt"] && !d.tables["calendar_dates.txt"]) add("error", "Aucun calendrier", [T("calendar.txt et calendar_dates.txt absents")]);
    if (!d.tables["shapes.txt"]) add("warn", "Pas de tracés (shapes.txt)", [T("Lignes dessinées en segments droits")]);
    if (!d.tables["feed_info.txt"]) add("info", "feed_info.txt absent", [T("Version et période de validité non déclarées")]);
    add("error", "Réseau sans fuseau horaire", d.agencies.filter((a) => !a.tz).map((a) => a.name));
    const used = new Uint8Array(d.stops.length);
    for (const p of d.patterns) for (const s of p.stops) used[s] = 1;
    const boarding = d.stops.filter((s) => s.type === 0);
    add("error", "Arrêt sans coordonnées ou en (0, 0)", d.stops.filter((s) => s.type < 3 && (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) || (!s.lat && !s.lon))).map((s) => s.id));
    add("error", "Coordonnées hors limites", d.stops.filter((s) => Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180).map((s) => s.id));
    add("warn", "Arrêt jamais desservi", d.stops.map((s, i) => (s.type === 0 && !used[i] ? s.id + " — " + s.name : "")).filter(Boolean));
    const cells = new Map(), twins = [];
    for (const s of boarding) {
      const k = norm(s.name) + "|" + Math.round(s.lat * 20000) + "|" + Math.round(s.lon * 20000);
      if (cells.has(k)) twins.push(`${cells.get(k)} / ${s.id} — ${s.name}`); else cells.set(k, s.id);
    }
    add("info", "Arrêts probablement en double (même nom, même endroit)", twins);
    add("warn", "Ligne sans voyage", d.routes.filter((r) => !r.trips).map((r) => r.id));
    add("error", "Ligne sans nom court ni long", d.routes.filter((r) => !r.short && !r.long).map((r) => r.id));
    const lum = (h) => { const c = [0, 2, 4].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    add("info", "Contraste insuffisant entre route_color et route_text_color", d.routes.filter((r) => hex(r.color) && hex(r.text) && (Math.max(lum(r.color), lum(r.text)) + 0.05) / (Math.min(lum(r.color), lum(r.text)) + 0.05) < 3).map((r) => r.short || r.id));
    add("warn", "Arrêt à plus de 150 m du tracé", [...new Set(d.patterns.filter((p) => p.off > 150).map((p) => `${d.stops[p.offStop].id} — ${d.stops[p.offStop].name} (${Math.round(p.off)} m, ${T("ligne|col")} ${d.routes[p.route].short || d.routes[p.route].id})`))]);
    const LIMIT = { 0: 100, 1: 130, 2: 350, 3: 130, 4: 90 }, fast = [], seen = new Set();
    for (const t of d.trips) {
      if (t.pat < 0) continue;
      const p = d.patterns[t.pat], lim = LIMIT[modeOf(d.routes[p.route].type)] || 80;
      for (let k = 1; k < p.stops.length; k++) {
        const dist = p.dist[k] - p.dist[k - 1], dt = d.arr[t.off + k] - d.dep[t.off + k - 1];
        /* les horaires à la minute rendent peu fiables les vitesses sur de courtes distances */
        const v = (dist / Math.max(dt, 60)) * 3.6, key = p.stops[k - 1] + ">" + p.stops[k];
        if (v > lim && !seen.has(key)) { seen.add(key); fast.push(`${d.stops[p.stops[k - 1]].name} → ${d.stops[p.stops[k]].name} : ${Math.round(v)} km/h (${T("voyage")} ${t.id})`); }
      }
    }
    add("warn", "Vitesse invraisemblable entre deux arrêts", fast);
    add("info", "Voyage sans destination (trip_headsign)", d.trips.filter((t) => !t.headsign).map((t) => t.id));
    const usedSvc = new Set(d.trips.map((t) => t.svc));
    add("info", "Service défini mais jamais utilisé", d.services.filter((_, i) => !usedSvc.has(i)).map((s) => s.id));
    const order = { error: 0, warn: 1, info: 2 };
    checks.sort((a, b) => order[a.sev] - order[b.sev] || b.count - a.count);
    const n = (s) => checks.filter((c) => c.sev === s).length;
    const score = Math.max(0, 100 - 12 * n("error") - 5 * n("warn") - n("info"));
    res = { checks, score, errors: n("error"), warns: n("warn"), infos: n("info") };
    this.cache.set(feed.data, res);
    return { feed, ...res };
  },
  all() { return F ? F.feeds.map((f) => this.check(f)) : []; },
  cls: (s) => (s >= 85 ? "good" : s >= 60 ? "mid" : "bad"),
  render(el) {
    if (!F) return (el.innerHTML = emptyView());
    el.innerHTML = `<div class="scrollbox pad">${this.all().map((h) => `<section class="card"><div class="row"><div class="score ${this.cls(h.score)}">${h.score}</div><div><h3>${esc(h.feed.name)}</h3><div class="mut">${T("Erreurs : {a} · Avertissements : {b} · Infos : {c}", { a: h.errors, b: h.warns, c: h.infos })}</div></div></div>
      ${h.checks.map((c) => { const key = h.feed.id + c.title; return `<details data-key="${esc(key)}" ${this.open.has(key) ? "open" : ""}><summary><span class="sev ${c.sev}">${ic(this.SEV[c.sev][1])} ${T(this.SEV[c.sev][0])}</span> ${esc(T(c.title))} <b>${nf(c.count)}</b></summary><ul>${c.samples.map((s) => `<li>${esc(s)}</li>`).join("")}${c.count > c.samples.length ? `<li class="mut">${T("… et {n} autres", { n: nf(c.count - c.samples.length) })}</li>` : ""}</ul></details>`; }).join("") || `<p>${ic("checkmark_circle")} ${T("Aucune anomalie détectée.")}</p>`}</section>`).join("")}
      <p class="mut">${T("Contrôles de cohérence intégrés. Pour une conformité complète à la spécification, utilisez le validateur GTFS de MobilityData.")}</p></div>`;
    $$("details", el).forEach((d) => (d.ontoggle = () => (d.open ? this.open.add(d.dataset.key) : this.open.delete(d.dataset.key))));
  },
};
