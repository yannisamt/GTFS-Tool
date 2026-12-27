/* Ruban à onglets : chaque onglet affiche ses groupes de commandes et sa vue. */
"use strict";
const languageSelect = () => `<select data-set="lang" aria-label="${T("Langue")}">${I18n.LANGS.map(([v, l]) => opt(v, l, I18n.lang())).join("")}</select>`;
const TABS = [["file", "Fichier"], ["home", "Accueil"], ["map", "Carte"], ["planner", "Itinéraire"], ["edit", "Édition"], ["tables", "Données"], ["calendar", "Calendrier"], ["timeline", "Timeline"], ["rt", "Temps réel"], ["health", "Santé du flux"]];
const btn = (attrs, icon, label, on) => `<button class="rb ${on ? "on" : ""}" ${attrs}>${ic(icon)}<span>${label}</span></button>`;
const group = (label, html) => `<div class="group"><div class="gbody">${html}</div><div class="glabel">${label}</div></div>`;
const col = (...items) => `<div class="col">${items.join("")}</div>`;
const sm = (attrs, label, on, icon) => `<button class="sm ${on ? "on" : ""}" ${attrs}>${icon ? ic(icon) : ""}${label}</button>`;
const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(label)}</option>`;

function filterGroup() {
  if (!F) return "";
  const modes = [...new Set(F.routes.map((r) => r.mode))];
  return group(T("Filtres"), col(
    `<select data-set="mode">${opt("", T("Tous les modes"), S.mode)}${modes.map((m) => opt(m, T(MODES[m][0]), S.mode)).join("")}</select>`,
    `<select data-set="agency">${opt("", T("Tous les réseaux"), S.agency)}${F.agencies.map((a) => opt(a.key, a.name, S.agency)).join("")}</select>`,
  ) + btn('data-act="routes"', "branch_fork", T("Lignes") + (S.hidden.size ? " (" + T("{n} masquées", { n: S.hidden.size }) + ")" : "")));
}
const dateGroup = () => group(T("Date de service"), col(`<input type="date" data-set="date" value="${dIso(S.date)}">`, `<div class="row">${sm('data-act="prevday"', T("Veille"), false, "chevron_left")}${sm('data-act="nextday"', T("Lendemain"), false, "chevron_right")}</div>`) + btn('data-act="now"', "clock", T("Maintenant"), S.live));

/* boutons compacts d'export, par colonnes de trois */
const exportCols = (items) => { let out = ""; for (let i = 0; i < items.length; i += 3) out += col(...items.slice(i, i + 3).map(([k, label, icon]) => sm(`data-export="${k}"`, label, false, icon))); return out; };
const dbExports = () => exportCols(DB.EXPORTS.map(([k, label, icon]) => ["db-" + k, label, icon]));

const RIBBONS = {
  file: () => group(T("Ajouter des données"), btn('data-act="open"', "folder_open", T("Ouvrir des fichiers")) + btn('data-act="url"', "globe", T("Depuis une URL")) + btn('data-goto="home"', "home", T("Catalogue et démo"))) +
    group(T("Enregistrer"), btn('data-ed="save"', "save", T("Enregistrer en GTFS"))) +
    group(T("Base de données"), btn('data-act="dbimport"', "database", T("Importer")) + dbExports()) +
    group(T("Réglages"), btn('data-act="storage"', "storage", T("Stockage")) + btn('data-act="proxy"', "shield", T("Proxy CORS")) + btn('data-act="theme"', "dark_theme", T("Clair / sombre")) + btn('data-act="color"', "color", T("Couleur"))) +
    group(T("Langue"), col(languageSelect())),
  home: () => group(T("Flux"), btn('data-act="open"', "folder_open", T("Ajouter un ZIP")) + btn('data-act="url"', "globe", T("Ajouter une URL")) + btn('data-act="demo"', "beaker", T("Démo"))) +
    group(T("Mémorisation"), btn('data-act="storage"', "storage", T("Stockage : {s}", { s: Store.label() }))) +
    group(T("Apparence"), btn('data-act="theme"', "dark_theme", T("Clair / sombre")) + btn('data-act="color"', "color", T("Couleur")) + col(`<span class="lbl">${ic("globe")} ${T("Langue")}</span>`, languageSelect())) +
    group(T("Aide"), btn('data-act="about"', "question_circle", T("À propos"))),
  map: () => group(T("Fond de carte"), col(`<select data-set="basemap">${[["liberty", "OSM Liberty"], ["positron", "Clair"], ["bright", "Bright"], ["dark", "Sombre"], ["osm", "OSM raster"], ["none", "Sans fond"]].map(([v, l]) => opt(v, T(l), currentBasemap())).join("")}</select>`, sm('data-act="fit"', T("Recentrer"), false, "arrow_maximize"))) +
    filterGroup() + group(T("Véhicules"), col(sm('data-rtset="showTheo"', T("Théoriques"), RT.settings.showTheo), sm('data-rtset="showVehicles"', T("Temps réel"), RT.settings.showVehicles), sm('data-rtset="adjust"', T("Appliquer les retards"), RT.settings.adjust))) +
    dateGroup() + group(T("Sortie"), btn('data-export="geojson"', "arrow_download", "GeoJSON") + btn('data-export="png"', "image", "PNG") +
      exportCols([["geojson-lines", T("Lignes"), "branch_fork"], ["geojson-stops", T("Arrêts"), "location"], ["geojson-veh", T("Véhicules"), "vehicle_bus"], ["kml", "KML", "code"], ["gpx", "GPX", "arrow_routing"], ["csv-stops", T("CSV arrêts"), "table"]])) +
    group(T("Base de données"), dbExports() + exportCols([["gtfs", "GTFS .zip", "arrow_download"]])),
  planner: () => PlannerUI.ribbon(),
  edit: () => Editor.ribbon(),
  tables: () => group(T("Tableau"), Tables.LIST.map(([k, n, i]) => btn(`data-table="${k}"`, i, T(n), Tables.current === k)).join("")) + filterGroup() + dateGroup() + group(T("Sortie"), btn(`data-export="csv-${Tables.current}"`, "arrow_download", "CSV")),
  calendar: () => group(T("Affichage"), btn('data-cal="month"', "calendar_ltr", T("Mois"), Calendar.mode === "month") + btn('data-cal="year"', "calendar", T("Année"), Calendar.mode === "year")) +
    group(T("Navigation"), btn('data-cal="prev"', "chevron_left", T("Précédent")) + btn('data-cal="next"', "chevron_right", T("Suivant"))) + dateGroup() + group(T("Sortie"), btn('data-export="csv-calendar"', "arrow_download", T("CSV services"))),
  timeline: () => group(T("Mode"), col(...Timeline.MODES.slice(0, 2).map(([k, n]) => sm(`data-tl="${k}"`, T(n), Timeline.mode === k))) + col(...Timeline.MODES.slice(2).map(([k, n]) => sm(`data-tl="${k}"`, T(n), Timeline.mode === k)))) +
    (F && (Timeline.mode === "trips" || Timeline.mode === "marey") ? group(T("Ligne"), col(`<select data-set="tlroute">${F.routes.map((r, i) => opt(i, r.name + " — " + r.long, Timeline.route)).join("")}</select>`, `<select data-set="tldir">${opt("", T("Les deux sens"), Timeline.dir)}${opt(0, T("Sens {n}", { n: 0 }), Timeline.dir)}${opt(1, T("Sens {n}", { n: 1 }), Timeline.dir)}</select>`)) : "") +
    group(T("Zoom"), btn('data-tl="out"', "subtract", T("Dézoomer")) + btn('data-tl="in"', "add", T("Zoomer"))) + filterGroup() + dateGroup(),
  rt: () => group(T("Nouvelle source"), col(`<input type="url" id="rtUrl" placeholder="${T("URL GTFS-Realtime")}" size="34">`, `<input type="text" id="rtHeader" placeholder="${T("En-tête optionnel  Nom: clé")}" size="34">`) +
    col(`<select id="rtFeed">${opt("", T("Tous les flux"), "")}${FEEDS.map((f) => opt(f.id, f.name, "")).join("")}</select>`, `<select id="rtInt">${[10, 15, 30, 60, 120].map((v) => opt(v, T("toutes les {n} s", { n: v }), 30)).join("")}</select>`) + btn('data-act="rtadd"', "add", T("Connecter"))) +
    group(T("Fichier / essai"), btn('data-act="pb"', "live", T("Fichier .pb")) + btn('data-act="rtsim"', "beaker", T("Simuler"))) +
    group(T("Options"), col(sm('data-rtset="showVehicles"', T("Véhicules réels"), RT.settings.showVehicles), sm('data-rtset="adjust"', T("Appliquer les retards"), RT.settings.adjust)) + btn('data-act="proxy"', "shield", T("Proxy CORS")) + btn('data-goto="map"', "map", T("Voir la carte"))) ,
  health: () => group(T("Rapport"), btn('data-export="health"', "arrow_download", T("Exporter JSON")) + btn('data-act="open"', "folder_open", T("Analyser un autre ZIP"))),
};
function renderRibbon() {
  $("#tabs").innerHTML = TABS.map(([k, n]) => `<button data-tab="${k}" class="${k === S.tab ? "on" : ""} ${k === "file" ? "file" : ""}">${T(n)}</button>`).join("");
  const keep = ["rtUrl", "rtHeader", "rtFeed", "rtInt"].map((id) => [id, $("#" + id)?.value]).filter(([, v]) => v !== undefined);
  const active = document.activeElement?.id;
  $("#ribbon").innerHTML = RIBBONS[S.tab]();
  for (const [id, v] of keep) if ($("#" + id)) $("#" + id).value = v;
  if (active && $("#ribbon #" + CSS.escape(active))) $("#" + active).focus();
}

/* ---------- boîtes de dialogue ---------- */
function routesDialog() {
  if (!F) return;
  const list = F.routes.map((r, i) => i).sort((a, b) => F.routes[a].name.localeCompare(F.routes[b].name, I18n.locale(), { numeric: true }));
  const d = openDialog(`<h2>${T("Lignes affichées")}</h2><div class="row"><input type="search" id="rq" class="grow" placeholder="${T("Rechercher")}"><button id="rall">${T("Tout")}</button><button id="rnone">${T("Rien")}</button></div><div id="rlist" class="pick">${list.map((i) => { const r = F.routes[i]; return `<label data-text="${esc(norm(r.name + " " + r.long))}"><input type="checkbox" data-i="${i}" ${S.hidden.has(r.key) ? "" : "checked"}> ${badge(r)} ${esc(r.long)}</label>`; }).join("")}</div>`);
  const apply = () => { refreshMap(); renderRibbon(); if (S.view !== "map") renderView(); };
  $("#rq", d).oninput = (e) => $$("#rlist label", d).forEach((l) => (l.hidden = !l.dataset.text.includes(norm(e.target.value))));
  $("#rlist", d).onchange = (e) => { const k = F.routes[e.target.dataset.i].key; e.target.checked ? S.hidden.delete(k) : S.hidden.add(k); apply(); };
  const all = (on) => { $$("#rlist label:not([hidden]) input", d).forEach((c) => { c.checked = on; const k = F.routes[c.dataset.i].key; on ? S.hidden.delete(k) : S.hidden.add(k); }); apply(); };
  $("#rall", d).onclick = () => all(true);
  $("#rnone", d).onclick = () => all(false);
}
function storageDialog() {
  const choices = [["idb", "IndexedDB", T("Base de données du navigateur : flux GTFS complets, réglages et sources temps réel.")], ["local", T("Stockage local (localStorage)"), T("Réglages et URL des flux (environ 5 Mo). Les flux sont retéléchargés.")], ["cookie", "Cookies", T("Réglages et URL des flux (4 Ko maximum). Nécessite une page servie en http(s).")]];
  const d = openDialog(`<h2>${T("Mémorisation des données")}</h2><p class="mut">${T("Cochez un ou plusieurs stockages. Rien coché : rien n'est conservé.")}</p>
    ${choices.map(([k, t, x]) => `<label class="choice"><input type="checkbox" name="st" value="${k}" ${Store.use[k] ? "checked" : ""}><span><b>${t}</b><br><span class="mut">${x}</span></span></label>`).join("")}
    <label class="choice"><input type="checkbox" id="keys" ${Store.settings.keepKeys ? "checked" : ""}><span>${T("Mémoriser aussi les clés d'API (en clair, jamais dans les cookies)")}</span></label>
    <p class="mut">${T("Les projets d'édition sont toujours enregistrés dans ce navigateur ; ils se suppriment depuis l'onglet Édition.")}</p>
    <p class="mut" id="quota"></p>
    <div class="row"><button type="button" id="persist">${T("Protéger contre l'effacement automatique")}</button><button type="button" id="wipe">${ic("delete")} ${T("Tout effacer")}</button></div>`);
  const quota = async () => {
    const e = await navigator.storage?.estimate?.();
    if (e && $("#quota", d)) $("#quota", d).textContent = T("Espace utilisé par ce site : {a} Mo sur {b} Mo disponibles.", { a: (e.usage / 1e6).toFixed(1), b: nf(e.quota / 1e6) });
  };
  quota();
  d.onchange = async (e) => {
    if (e.target.name === "st") await Store.setUse(e.target.value, e.target.checked);
    else if (e.target.id === "keys") { Store.settings.keepKeys = e.target.checked; Store.save(); }
    else return;
    quota(); renderRibbon();
  };
  $("#persist", d).onclick = async () => toast((await navigator.storage?.persist?.()) ? T("Stockage marqué comme persistant.") : T("Le navigateur n'a pas accordé la persistance."));
  $("#wipe", d).onclick = async () => { await Store.wipe(); d.close(); renderRibbon(); toast(T("Données mémorisées effacées.")); };
}
function proxyDialog() {
  const s = Store.settings;
  const d = openDialog(`<h2>${T("Proxy CORS (optionnel)")}</h2><p class="mut">${T("Nécessaire quand un serveur refuse les requêtes d'un navigateur. Le proxy voit les URL, les clés et les données : préférez le vôtre (dossier proxy/).")}</p>
    <label>${T("Adresse du proxy — \x7Burl} est remplacé par l'URL encodée")}<input type="text" id="px" value="${esc(s.proxy)}" placeholder="http://localhost:8000/proxy?url={url}"></label>
    <label>${T("Utilisation")}<select id="pm">${opt("never", T("Jamais"), s.proxyMode)}${opt("fallback", T("Seulement si l'accès direct échoue"), s.proxyMode)}${opt("always", T("Toujours"), s.proxyMode)}</select></label>
    <div class="row"><button id="pl">${T("Proxy local (server.py)")}</button><button class="primary" id="ok">${T("Enregistrer")}</button></div>`);
  $("#pl", d).onclick = () => ($("#px", d).value = "http://localhost:8000/proxy?url={url}");
  $("#ok", d).onclick = () => { s.proxy = $("#px", d).value.trim(); s.proxyMode = $("#pm", d).value; Store.save(); d.close(); toast(Store.active() ? T("Proxy enregistré.") : T("Proxy enregistré pour cette session.")); };
}
function urlDialog() {
  const d = openDialog(`<h2>${T("Ajouter un GTFS depuis le web")}</h2><textarea id="du" rows="4" placeholder="${T("Une URL http(s) par ligne")}"></textarea><div class="row"><button class="primary" id="go">${T("Télécharger")}</button></div>`);
  $("#go", d).onclick = () => { addUrls($("#du", d).value); d.close(); };
}
function addUrls(text) {
  const urls = text.split(/\s+/).filter(Boolean);
  for (const u of urls) safeUrl(u) ? addFeed({ url: u }) : toast(T("URL ignorée (http ou https attendu) : {u}", { u }), true);
}
function aboutDialog() {
  openDialog(`<h2 class="about"><img src="icons/icon.svg" alt="">GTFS Tool</h2><p class="mut">${T("Version")} ${APP_VERSION}</p><p>${T("Visualiseur GTFS et GTFS-Realtime entièrement côté client.")}</p><p class="mut">${T("Carte : MapLibre GL, OpenFreeMap, © contributeurs OpenStreetMap. Raccourcis : Espace (lecture), Échap (fermer), Ctrl+O (ouvrir).")}</p>`);
}
