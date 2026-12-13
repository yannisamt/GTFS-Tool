/* Interface du calculateur d'itinéraire : options dans le ruban, saisie et résultats dans le volet. */
"use strict";
const PlannerUI = {
  opts: { arriveBy: false, date: 0, time: null, maxTransfers: 3, margin: 120, maxWalk: 800, transferRadius: 250, speed: 4.5, results: 4, sort: "time", wheelchair: false, realtime: true, visibleOnly: false, modesOff: new Set() },
  from: null, to: null, pick: null, journeys: null, selected: 0, error: "", markers: [],

  reset() { this.from = this.to = this.pick = this.journeys = null; this.error = ""; this.selected = 0; this.clearMarkers(); },
  current() { return this.journeys?.[this.selected] || null; },
  date() { return this.opts.date || S.date; },
  time() { return this.opts.time ?? Math.floor(S.time / 60) * 60; },

  ribbon() {
    const o = this.opts;
    const sel = (key, list) => `<select data-plan-set="${key}">${list.map(([v, l]) => opt(v, T(String(l)), o[key])).join("")}</select>`;
    const labelled = (text, control) => `<label class="lbl"><span>${T(text)}</span>${control}</label>`;
    const modes = F ? [...new Set(F.routes.map((r) => r.mode))] : [];
    return group(T("Horaire"), col(sm('data-plan="depart"', T("Partir à"), !o.arriveBy, "flag"), sm('data-plan="arrive"', T("Arriver avant"), o.arriveBy, "location")) +
        col(`<input type="date" data-plan-set="date" value="${dIso(this.date())}">`, `<input type="time" data-plan-set="time" value="${hm(this.time())}">`) + btn('data-plan="now"', "clock", T("Maintenant"))) +
      group(T("Correspondances"), col(labelled("Maximum", sel("maxTransfers", [0, 1, 2, 3, 4, 5].map((v) => [v, v]))), labelled("Marge", sel("margin", [[0, "aucune"], [60, "1 min"], [120, "2 min"], [300, "5 min"], [600, "10 min"]])))) +
      group(T("Marche"), col(labelled("Accès max", sel("maxWalk", [200, 400, 800, 1200, 2000, 3000].map((v) => [v, v + " m"]))), labelled("Entre arrêts", sel("transferRadius", [0, 100, 250, 400, 600].map((v) => [v, v + " m"]))), labelled("Vitesse", sel("speed", [[3, "lente 3 km/h"], [4.5, "normale 4,5 km/h"], [6, "rapide 6 km/h"]])))) +
      group(T("Résultats"), col(labelled("Nombre", sel("results", [1, 2, 4, 6, 8].map((v) => [v, v]))), labelled("Tri", sel("sort", [["time", "heure"], ["duration", "durée"], ["transfers", "correspondances"], ["walk", "marche"]])))) +
      group(T("Options"), col(sm('data-plan="wheelchair"', T("Fauteuil roulant"), o.wheelchair, "accessibility"), sm('data-plan="realtime"', T("Temps réel"), o.realtime, "live"), sm('data-plan="visibleOnly"', T("Lignes affichées"), o.visibleOnly, "filter"))) +
      (modes.length > 1 ? group(T("Modes"), col(...modes.slice(0, 3).map((m) => sm(`data-plan="mode:${m}"`, T(MODES[m][0]), !o.modesOff.has(m)))) + (modes.length > 3 ? col(...modes.slice(3).map((m) => sm(`data-plan="mode:${m}"`, T(MODES[m][0]), !o.modesOff.has(m)))) : "")) : "") +
      group(T("Calcul"), btn('data-plan="go"', "directions", T("Calculer")));
  },

  name(p) { return !p ? "" : p.stop !== undefined ? F.stops[p.stop].name : `${T("Point")} ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`; },
  render(el) {
    const field = (which, label, letter) => `<div class="endpoint"><b class="pin ${which}">${letter}</b><div class="grow"><input type="search" id="pl-${which}" placeholder="${label}" value="${esc(this.name(this[which]))}" autocomplete="off"><div class="suggest" hidden></div></div>
      <button data-plan="pick:${which}" class="${this.pick === which ? "on" : ""}" title="${T("Choisir sur la carte")}">${ic("my_location")}</button></div>`;
    el.innerHTML = `<div class="side-head"><b>${T("Itinéraire")}</b></div><div class="side-body">
      ${F ? `${field("from", T("Départ : arrêt ou point"), "A")}${field("to", T("Destination : arrêt ou point"), "B")}
      <div class="row pad-s"><button data-plan="swap">${ic("arrow_swap")} ${T("Inverser")}</button><span class="grow"></span><button class="primary" data-plan="go">${ic("directions")} ${T("Calculer")}</button></div>
      ${this.pick ? `<p class="hint">${T("Cliquez sur la carte pour placer le point.")}</p>` : ""}
      <div id="journeys">${this.results()}</div>` : `<p class="pad">${T("Chargez d'abord un flux GTFS.")}</p>`}</div>`;
    for (const which of ["from", "to"]) this.bind(which);
  },
  bind(which) {
    const input = $("#pl-" + which);
    if (!input) return;
    const box = input.nextElementSibling;
    input.oninput = () => {
      const q = norm(input.value.trim()), seen = new Set(), hits = [];
      for (let i = 0; q && i < F.stops.length && hits.length < 12; i++) {
        const s = F.stops[i];
        if (s.type > 1 || !norm(s.name + " " + s.code + " " + s.id).includes(q)) continue;
        const key = s.fi + "|" + s.name; // un seul résultat par nom : les quais proches sont rejoints à pied
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push([s.parent >= 0 ? s.parent : i, s]);
      }
      box.hidden = !hits.length;
      box.innerHTML = hits.map(([i, s]) => `<button data-plan="set:${which}:${i}">${esc(s.name)} <span class="mut">${[...F.stopRoutes[i]].slice(0, 6).map((r) => esc(F.routes[r].name)).join(" ")}</span></button>`).join("");
    };
    input.onkeydown = (e) => e.key === "Enter" && (box.querySelector("button")?.click() ?? this.compute());
  },
  stopPoint(i) {
    const s = [F.stops[i], ...F.children[i].map((c) => F.stops[c])].find((x) => Number.isFinite(x.lat));
    return s && { stop: i, lat: s.lat, lon: s.lon };
  },

  results() {
    if (this.error) return `<p class="alert">${ic("warning")} ${esc(TM(this.error))}</p>`;
    if (!this.journeys) return `<p class="mut pad">${T("Saisissez deux arrêts, ou faites un clic droit sur la carte. Les distances à pied sont estimées à vol d'oiseau (+25 %).")}</p>`;
    if (!this.journeys.length) return `<p class="pad">${T("Aucun itinéraire trouvé avec ces options. Essayez d'augmenter la marche « Entre arrêts » ou le nombre de correspondances, ou changez l'heure.")}</p>`;
    const clock = (t) => hm(t) + (t >= 86400 ? " +1" : t < 0 ? " -1" : ""), dur = (s) => { const m = Math.round(s / 60); return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + pad(m % 60); };
    const place = (x) => esc(x === "origin" ? this.name(this.from) : x === "destination" ? this.name(this.to) : F.stops[x].name);
    return this.journeys.map((j, n) => {
      const chips = j.legs.map((l) => (l.type === "walk" ? `<span class="walk">${ic("person_walking")}${Math.round(l.sec / 60)}</span>` : badge(F.routes[F.trips[F.runT[l.run]].route]))).join(ic("chevron_right", "sep"));
      const detail = n !== this.selected ? "" : `<ol class="legs">${j.legs.map((l) => {
        if (l.type === "walk") return `<li style="--c:var(--mut)"><time>${clock(l.dep)}</time><div>${ic("person_walking")} ${T("Marche")} ${dur(l.sec)}<small>${place(l.from)} → ${place(l.to)}</small></div></li>`;
        const tr = F.trips[F.runT[l.run]], r = F.routes[tr.route];
        const delay = this.opts.realtime ? RT.forTrip(F.runT[l.run], l.date, l.run)?.delayStop(l.fromPos) : null;
        return `<li style="--c:${r.col}"><time>${clock(l.dep)}</time><div>${badge(r)} → ${esc(headsign(tr))} ${delayTag(delay)}<small>${T("Monter à")} <b>${place(l.from)}</b></small><small>${T("Arrêts")} : ${l.toPos - l.fromPos}, ${dur(l.arr - l.dep)}</small><small>${T("Descendre à")} <b>${place(l.to)}</b> (${clock(l.arr)})</small></div></li>`;
      }).join("")}</ol>`;
      return `<div class="journey ${n === this.selected ? "on" : ""}"><button class="jhead" data-plan="show:${n}"><span class="jtime">${clock(j.dep)} - ${clock(j.arr)}</span><span class="jdur">${dur(j.arr - j.dep)}</span><span class="jchips">${chips}</span><small>${T("Correspondances")} : ${j.transfers} · ${T("Marche")} : ${dur(j.walk)}</small></button>${detail}</div>`;
    }).join("");
  },

  click(cmd, el) {
    const [action, a, b] = cmd.split(":"), o = this.opts;
    if (action === "stopfrom" || action === "stopto") {
      const p = this.stopPoint(S.sel.i);
      closeInsp();
      return this.setPoint(action === "stopfrom" ? "from" : "to", p);
    }
    if (action === "depart" || action === "arrive") o.arriveBy = action === "arrive";
    else if (action === "now") { const n = nowInFeed(); o.date = n.date; o.time = Math.floor(n.time / 60) * 60; }
    else if (["wheelchair", "realtime", "visibleOnly"].includes(action)) o[action] = !o[action];
    else if (action === "mode") o.modesOff.has(+a) ? o.modesOff.delete(+a) : o.modesOff.add(+a);
    else if (action === "swap") [this.from, this.to] = [this.to, this.from];
    else if (action === "pick") { this.pick = this.pick === a ? null : a; return renderSide(); }
    else if (action === "set") return this.setPoint(a, this.stopPoint(+b));
    else if (action === "ctx") { $("#ctx").hidden = true; return this.setPoint(a, this.ctxPoint); }
    else if (action === "show") { this.selected = +a; renderSide(); drawJourney(); return this.fit(); }
    else if (action === "go") return this.compute();
    renderRibbon();
    if (this.journeys) this.compute();
    else renderSide();
  },
  setPoint(which, p) {
    if (!p) return toast(T("Cet arrêt n'a pas de coordonnées."), true);
    this[which] = p; this.pick = null; this.journeys = null; this.error = "";
    if (S.view !== "planner") setView("planner"); else { renderSide(); drawJourney(); }
    if (this.from && this.to) this.compute();
  },
  compute() {
    if (!F) return;
    if (!this.from || !this.to) { toast(T("Choisissez un départ et une destination.")); return; }
    if (S.view !== "planner") setView("planner");
    busy(T("Calcul de l'itinéraire…"));
    setTimeout(() => {
      const o = this.opts;
      const modes = o.modesOff.size ? new Set(F.routes.map((r) => r.mode).filter((m) => !o.modesOff.has(m))) : null;
      try {
        this.journeys = Planner.plan(this.from, this.to, { ...o, modes, date: this.date(), time: this.time() });
        this.error = "";
      } catch (e) { this.journeys = null; this.error = e.message; }
      this.selected = 0;
      busy("");
      renderSide(); drawJourney(); this.fit();
    }, 30);
  },

  mapClick(lngLat) {
    if (S.view !== "planner" || !this.pick) return false;
    this.setPoint(this.pick, { lat: lngLat.lat, lon: lngLat.lng });
    return true;
  },
  contextMenu(e) {
    if (!F) return;
    this.ctxPoint = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    const box = $("#ctx");
    box.innerHTML = `<button data-plan="ctx:from">${ic("flag")} ${T("Partir d'ici")}</button><button data-plan="ctx:to">${ic("location")} ${T("Aller ici")}</button>`;
    box.style.left = e.point.x + "px"; box.style.top = e.point.y + "px";
    box.hidden = false;
  },
  coords(leg) {
    const pt = (x) => (x === "origin" ? [this.from.lon, this.from.lat] : x === "destination" ? [this.to.lon, this.to.lat] : [F.stops[x].lon, F.stops[x].lat]);
    if (leg.type === "walk") return [pt(leg.from), pt(leg.to)];
    const p = F.patterns[F.trips[F.runT[leg.run]].pat], sh = F.shapes[p.shape], a = p.dist[leg.fromPos], b = p.dist[leg.toPos];
    const out = [pointAt(sh, a)];
    for (let i = 0; i < sh.cum.length; i++) if (sh.cum[i] > a && sh.cum[i] < b) out.push([sh.c[2 * i], sh.c[2 * i + 1]]);
    out.push(pointAt(sh, b));
    return out;
  },
  clearMarkers() { this.markers.forEach((m) => m.remove()); this.markers = []; },
  fit() {
    const j = this.current();
    if (j) fit(j.legs.flatMap((l) => this.coords(l)));
  },
};

function drawJourney() {
  if (!map) return;
  PlannerUI.clearMarkers();
  const show = S.view === "planner" && F;
  const j = show ? PlannerUI.current() : null;
  map.getSource("journey")?.setData(FC((j?.legs || []).map((l) => ({ type: "Feature", geometry: { type: "LineString", coordinates: PlannerUI.coords(l) }, properties: { walk: l.type === "walk" ? 1 : 0, color: l.type === "walk" ? Theme.accent() : F.routes[F.trips[F.runT[l.run]].route].col } }))));
  highlight();
  if (!show) return;
  for (const [p, letter, cls] of [[PlannerUI.from, "A", "from"], [PlannerUI.to, "B", "to"]]) {
    if (!p) continue;
    const el = document.createElement("div");
    el.className = "pin " + cls;
    el.textContent = letter;
    PlannerUI.markers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map));
  }
}
document.addEventListener("change", (e) => {
  const k = e.target.dataset.planSet, v = e.target.value;
  if (!k || !v) return;
  const o = PlannerUI.opts;
  if (k === "date") o.date = +v.replaceAll("-", "");
  else if (k === "time") o.time = +v.slice(0, 2) * 3600 + +v.slice(3, 5) * 60;
  else if (k === "sort") o.sort = v;
  else o[k] = +v;
  if (PlannerUI.journeys) PlannerUI.compute();
});
