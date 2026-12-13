/* Panneau de détail : arrêt, ligne, voyage, véhicule temps réel. */
"use strict";
function select(type, i, extra = {}, zoom = true) {
  S.sel = { type, i, ...extra };
  S.follow = type === "trip" ? { i, date: S.sel.date, center: zoom } : null;
  $("#insp").classList.add("open");
  highlight();
  renderInsp(true);
  if (zoom && map && S.view === "map") {
    if (type === "route") fit(F.routes[i].patterns.flatMap((p) => F.patterns[p].stops.map((s) => [F.stops[s].lon, F.stops[s].lat])));
    if (type === "stop") {
      const s = [F.stops[i], ...F.children[i].map((c) => F.stops[c])].find((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon));
      if (s) map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15) });
    }
    if (type === "trip") {
      const t = S.sel.date === S.date ? S.time : S.time + 86400;
      map.easeTo({ center: runState(i, Math.max(F.start[i], Math.min(F.end[i], t))).pos, zoom: Math.max(map.getZoom(), 14), duration: 0 });
    }
  }
  drawVehicles();
}
function closeInsp() { S.sel = S.follow = null; $("#insp").classList.remove("open"); highlight(); drawVehicles(); }
function delayTag(d) {
  if (d === null || d === undefined) return "";
  const m = Math.round(d / 60);
  return `<span class="delay ${m > 1 ? "late" : m < -1 ? "early" : "ok"}">${m > 0 ? "+" + m : m < 0 ? m : T("à l'heure")}${m ? " min" : ""}</span>`;
}
function alertsHtml(test) {
  return RT.alerts.filter(test).map((a) => `<div class="alert"><b>${ic("warning")} ${esc(a.header)}</b>${a.effect ? ` <span class="mut">(${a.effect})</span>` : ""}<div>${esc(a.description)}</div>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${T("En savoir plus")}</a>` : ""}</div>`).join("");
}
function renderInsp(reset) {
  const sel = S.sel;
  if (!sel || !F) return;
  const head = $("#inspHead"), body = $("#inspBody"), scroll = body.scrollTop;
  const title = (h, sub) => (head.innerHTML = `<div class="grow"><h2>${h}</h2><div class="mut">${sub}</div></div><button data-close aria-label="${T("Fermer")}">${ic("dismiss")}</button>`);
  if (sel.type === "stop") {
    const s = F.stops[sel.i];
    title(esc(s.name), `ID ${esc(s.id)}${s.code ? " · " + T("code") + " " + esc(s.code) : ""}${s.wc === 1 ? " · " + ic("accessibility") + " " + T("accessible") : ""}${F.feeds.length > 1 ? " · " + esc(F.feeds[s.fi].name) : ""}`);
    const deps = departures(sel.i);
    body.innerHTML = alertsHtml((a) => a.stops.has(sel.i)) + `<div class="sec">${[...F.stopRoutes[sel.i]].map((r) => `<span data-route="${r}" class="link">${badge(F.routes[r])}</span>`).join(" ")}</div>
    <div class="sec row"><button data-plan="stopfrom">${ic("flag")} ${T("Partir d'ici")}</button><button data-plan="stopto">${ic("location")} ${T("Aller ici")}</button></div>
    <div class="sec"><b>${T("Prochains passages")}</b><table><tr><th>${T("Heure")}</th><th>${T("Dans")}</th><th>${T("Ligne")}</th><th>${T("Destination")}</th></tr>${deps.map((d) => {
      const wait = Math.floor((d.eta - S.time) / 60);
      const skipped = d.rt && d.rt.skipped.has(d.p.stops.indexOf(d.stop)), canceled = d.rt?.canceled;
      return `<tr class="click ${canceled || skipped ? "cancel" : ""}" data-run="${d.run}" data-date="${d.date}" data-at="${d.t}"><td>${hm(d.eta)}${d.eta >= 86400 ? " <span class=mut>+1</span>" : ""}<br>${canceled ? `<span class="delay late">${T("supprimé")}</span>` : skipped ? `<span class="delay late">${T("non desservi")}</span>` : delayTag(d.delay)}</td><td>${wait < 1 ? "&lt;1 min" : wait < 60 ? wait + " min" : Math.floor(wait / 60) + " h " + pad(wait % 60)}</td><td>${badge(F.routes[d.tr.route])}</td><td>${esc(headsign(d.tr))}${d.stop !== sel.i && F.stops[d.stop].plat ? ` <span class="mut">${T("quai")} ${esc(F.stops[d.stop].plat)}</span>` : ""}</td></tr>`;
    }).join("")}</table>${deps.length ? "" : `<div class="mut">${T("Aucun passage dans les 24 h suivantes.")}</div>`}</div>`;
  } else if (sel.type === "route") {
    const r = F.routes[sel.i], on = activeServices(S.date);
    title(badge(r) + " " + esc(r.long), T(MODES[r.mode][0]) + " · " + T("Voyages dans le flux : {n}", { n: nf(r.trips) }));
    const counts = r.patterns.map((p) => [p, F.runsByPat[p].filter((i) => on[F.trips[F.runT[i]].svc])]);
    if (sel.pat === undefined) sel.pat = [...counts].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    if (sel.pat === undefined) { body.innerHTML = `<div class="sec mut">${T("Aucun voyage exploitable.")}</div>`; return; }
    const p = F.patterns[sel.pat], runs = counts.find((c) => c[0] === sel.pat)[1].sort((a, b) => F.start[a] - F.start[b]);
    body.innerHTML = alertsHtml((a) => a.routes.has(sel.i)) + `<div class="sec row"><button data-timeline="${sel.i}">${T("Timeline de la ligne")}</button></div>
    <div class="sec"><select id="pat" style="width:100%">${counts.map(([i, rs]) => { const q = F.patterns[i]; return `<option value="${i}" ${i === sel.pat ? "selected" : ""}>${esc(F.stops[q.stops[0]].name)} → ${esc(F.stops[q.stops.at(-1)].name)} (${rs.length})</option>`; }).join("")}</select></div>
    <div class="sec"><b>${T("Départs du {d}", { d: dFr(S.date) })}</b><div class="chips">${runs.map((i) => `<button data-run="${i}" data-date="${S.date}" data-at="${F.start[i]}" style="${F.end[i] < S.time ? "opacity:.45" : ""}">${hm(F.start[i])}</button>`).join("") || `<span class="mut">${T("Aucun départ.")}</span>`}</div></div>
    <div class="sec"><b>${T("Arrêts")} : ${p.stops.length}</b><table>${p.stops.map((s, k) => `<tr class="click" data-stop="${s}"><td>${k + 1}</td><td>${esc(F.stops[s].name)}</td><td class="mut">${((p.dist[k] - p.dist[0]) / 1000).toFixed(1)} km</td></tr>`).join("")}</table></div>`;
    $("#pat").onchange = (e) => { sel.pat = +e.target.value; renderInsp(); };
  } else if (sel.type === "trip") {
    const trip = F.runT[sel.i], tr = F.trips[trip], p = F.patterns[tr.pat], r = F.routes[tr.route], shift = F.runS[sel.i];
    const rt = RT.forTrip(trip, sel.date, sel.i);
    const t = S.time + (sel.date === addDays(S.date, -1) ? 86400 : sel.date === addDays(S.date, 1) ? -86400 : sel.date === S.date ? 0 : sel.date < S.date ? 1e7 : -1e7);
    const late = (k) => rt?.delayStop(k) || 0;
    const state = rt?.canceled ? T("Supprimé") : t < F.start[sel.i] + late(0) ? T("Pas encore parti") : t > F.end[sel.i] + late(p.stops.length - 1) ? T("Arrivé au terminus") : T("En circulation");
    title(badge(r) + " " + esc(headsign(tr)), `${state} · ${dFr(sel.date)} · ${T("voyage")} ${esc(tr.id)}${tr.block ? " · " + T("bloc") + " " + esc(tr.block) : ""}`);
    let next = -1;
    for (let k = 0; k < p.stops.length; k++) if (F.dep[tr.off + k] + shift + late(k) >= t) { next = k; break; }
    body.innerHTML = `<div class="sec row"><button id="follow">${S.follow?.center ? T("Ne plus suivre") : T("Suivre le véhicule")}</button><button data-route="${tr.route}">${T("Voir la ligne")}</button></div>
    <div class="sec"><table><tr><th>${T("Arr.")}</th><th>${T("Dép.")}</th><th>${T("Arrêt")}</th><th></th></tr>${p.stops.map((s, k) => `<tr class="click ${rt?.canceled || rt?.skipped.has(k) ? "cancel" : F.dep[tr.off + k] + shift + late(k) < t ? "past" : k === next ? "next" : ""}" data-stop="${s}"><td>${hm(F.arr[tr.off + k] + shift)}</td><td>${hm(F.dep[tr.off + k] + shift)}</td><td>${esc(F.stops[s].name)}</td><td>${delayTag(rt?.delayStop(k))}</td></tr>`).join("")}</table></div>`;
    $("#follow").onclick = () => { S.follow = { i: sel.i, date: sel.date, center: !S.follow?.center }; if (S.view !== "map") setView("map"); renderInsp(); drawVehicles(); };
  } else if (sel.type === "rtveh") {
    const v = RT.vehicles[sel.i];
    if (!v) return closeInsp();
    const r = F.routes[v.routeIx];
    title((r ? badge(r) + " " : "") + T("Véhicule") + " " + esc(v.id), T("Position temps réel"));
    body.innerHTML = `<div class="sec"><table>
      <tr><td>${T("Voyage")}</td><td>${esc(v.trip?.tripId || "—")}${v.trip?.tripId && v.tripIx === undefined ? " (" + T("absent du GTFS") + ")" : ""}</td></tr>
      <tr><td>${T("Position")}</td><td>${v.position.lat.toFixed(5)}, ${v.position.lon.toFixed(5)}</td></tr>
      <tr><td>${T("Vitesse")}</td><td>${v.position.speed !== undefined ? Math.round(v.position.speed * 3.6) + " km/h" : "—"}</td></tr>
      <tr><td>${T("Horodatage")}</td><td>${v.timestamp ? hms(tzParts(v.timestamp * 1000, feedTz()).time) : "—"}</td></tr></table></div>`;
  }
  body.scrollTop = reset ? 0 : scroll;
}
