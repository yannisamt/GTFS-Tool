/* Écran d'accueil (plusieurs flux) et vue temps réel. */
"use strict";
const emptyView = () => `<div class="empty"><p>${T("Aucun flux actif.")}</p><button class="primary" data-goto="home">${T("Aller à l'accueil")}</button></div>`;
const Home = {
  catalog: null, hits: "",
  render(el) {
    const cards = FEEDS.map((f) => {
      const d = f.data, h = Health.check(f);
      let a = Infinity, b = 0;
      for (const s of d.services) { if (s.days?.some(Boolean)) { a = Math.min(a, s.start); b = Math.max(b, s.end); } for (const x of s.add) { a = Math.min(a, x); b = Math.max(b, x); } }
      return `<div class="card feed ${f.enabled ? "" : "off"}"><div class="row"><label class="grow"><input type="checkbox" data-toggle="${f.id}" ${f.enabled ? "checked" : ""}> <b>${esc(f.name)}</b></label><span class="score small ${Health.cls(h.score)}" title="${T("Santé du flux")}">${h.score}</span></div>
        <div>${d.agencies.map((x) => esc(x.name)).join(", ")}</div>
        <div class="mut">${T("Lignes")} : ${nf(d.routes.length)} · ${T("Arrêts")} : ${nf(d.stops.length)} · ${T("Voyages")} : ${nf(d.trips.length)}<br>${b ? dFr(a) + " → " + dFr(b) : T("Pas de calendrier")}</div>
        <div class="row"><button data-open="${f.id}">${T("Ouvrir la carte")}</button><button data-health="${f.id}">${T("Santé")}</button><button data-remove="${f.id}">${T("Retirer")}</button></div></div>`;
    }).join("");
    el.innerHTML = `<div class="scrollbox pad home">
      <h1>${T("Vos flux GTFS")}</h1><p class="mut">${T("Tout est traité dans ce navigateur. Plusieurs flux peuvent être activés en même temps.")}</p>
      ${cards ? `<div class="cards">${cards}</div>` : ""}
      <div class="cards add">
        <div class="card drop" id="drop" tabindex="0">${ic("folder_open", "big")}<b>${T("Fichiers locaux")}</b><span>${T("Glissez un ou plusieurs GTFS .zip ici, ou cliquez")}</span></div>
        <div class="card"><b>${ic("globe")} ${T("Depuis le web")}</b><textarea id="urls" rows="3" placeholder="${T("Une URL http(s) de GTFS .zip par ligne")}"></textarea><div class="row"><button class="primary" data-act="urls">${T("Télécharger")}</button><button data-act="proxy">${T("Proxy CORS…")}</button></div></div>
        <div class="card"><b>${ic("database")} transport.data.gouv.fr</b><div class="row"><input type="search" id="catQ" class="grow" placeholder="${T("Ville, réseau…")}"><button data-act="catalog">${T("Chercher")}</button></div><div id="catRes">${this.hits}</div></div>
        <div class="card"><b>${ic("beaker")} ${T("Découvrir")}</b><span class="mut">${T("Un réseau fictif avec tarifs et exceptions de calendrier.")}</span><button data-act="demo">${T("Charger la démo")}</button></div>
      </div></div>`;
    $("#catQ").onkeydown = (e) => e.key === "Enter" && this.search();
  },
  async search() {
    const q = norm($("#catQ").value.trim()), out = () => $("#catRes");
    if (!q) return;
    out().textContent = T("Recherche…");
    try {
      this.catalog ||= await (await netFetch("https://transport.data.gouv.fr/api/datasets")).json();
      const hits = [];
      for (const d of this.catalog) {
        const hay = norm([d.title, d.aom?.name, d.publisher?.name, ...(Array.isArray(d.covered_area) ? d.covered_area.map((a) => a.nom) : [])].join(" "));
        if (hay.includes(q)) for (const r of d.resources || []) if (r.format === "GTFS") hits.push([d.title + (r.title ? " — " + r.title : ""), r.url || r.original_url]);
      }
      this.hits = hits.slice(0, 40).map(([t, u]) => `<button class="hit" data-url="${esc(u)}" data-name="${esc(t)}">${esc(t)}</button>`).join("") || `<span class="mut">${T("Aucun GTFS trouvé.")}</span>`;
    } catch (e) {
      this.hits = `<span class="mut">${T("Catalogue inaccessible")} (${esc(TM(e.message))}). <a href="https://transport.data.gouv.fr/datasets?type=public-transit" target="_blank" rel="noopener">${T("Ouvrir le site")}</a></span>`;
    }
    if (out()) out().innerHTML = this.hits;
  },
};

const RtView = {
  render(el) {
    const rows = RT.sources.map((s, i) => `<tr><td>${esc(s.url || (s.simulated ? TM(s.name) : s.name))}</td><td>${esc(F?.feeds.find((f) => f.id === s.feedId)?.name || T("tous"))}</td><td>${esc(TM(s.status))}</td><td>${s.timestamp ? hms(tzParts(s.timestamp * 1000, feedTz()).time) : "—"}</td><td>${nf(s.count || 0)}</td><td>${s.total ? Math.round((100 * s.matched) / s.total) + " %" : "—"}</td>
      <td>${s.url ? `<button data-rt="${s.enabled ? "stop" : "start"}:${i}">${ic(s.enabled ? "pause" : "play")}</button>` : ""} <button data-rt="del:${i}">${ic("dismiss")}</button></td></tr>`).join("");
    const delays = [];
    if (F) for (const [trip, list] of RT.trips) {
      const runs = F.runsByTrip.get(trip);
      if (!runs) continue;
      const date = +list[0].trip.startDate || nowInFeed().date;
      const run = runs.length > 1 && list[0].trip.startTime ? runs.find((r) => hm(F.start[r]) === list[0].trip.startTime.slice(0, 5)) ?? runs[0] : runs[0];
      const st = RT.forTrip(trip, date, run);
      if (st) delays.push({ run, date, st, d: st.canceled ? Infinity : st.delayAt(S.time) });
    }
    delays.sort((a, b) => b.d - a.d);
    el.innerHTML = `<div class="scrollbox pad">
      <section class="card"><h3>${T("Sources GTFS-Realtime")}</h3>${rows ? `<div class="hscroll"><table><tr><th>${T("Source")}</th><th>${T("Flux statique")}</th><th>${T("État")}</th><th>${T("Horodatage")}</th><th>${T("Entités")}</th><th>${T("Voyages reconnus")}</th><th></th></tr>${rows}</table></div>` : `<p class="mut">${T("Aucune source. Ajoutez une URL (TripUpdates, VehiclePositions ou Alerts) depuis le ruban, chargez un fichier .pb, ou lancez la simulation.")}</p>`}</section>
      ${RT.alerts.length ? `<section class="card"><h3>${T("Alertes")} (${RT.alerts.length})</h3>${RT.alerts.slice(0, 200).map((a) => `<div class="alert"><b>${esc(a.header)}</b> ${F ? [...a.routes].map((r) => badge(F.routes[r])).join(" ") : ""}<div>${esc(a.description)}</div></div>`).join("")}</section>` : ""}
      ${delays.length ? `<section class="card"><h3>${T("Retards par voyage")} (${delays.length})</h3><table><tr><th>${T("Ligne")}</th><th>${T("Départ")}</th><th>${T("Destination")}</th><th>${T("Écart")}</th></tr>${delays.slice(0, 300).map((x) => { const t = F.trips[F.runT[x.run]]; return `<tr class="click" data-run="${x.run}" data-date="${x.date}" data-at="${S.time}"><td>${badge(F.routes[t.route])}</td><td>${hm(F.start[x.run])}</td><td>${esc(headsign(t))}</td><td>${x.st.canceled ? `<span class="delay late">${T("supprimé")}</span>` : delayTag(x.d)}</td></tr>`; }).join("")}</table></section>` : ""}</div>`;
  },
};
