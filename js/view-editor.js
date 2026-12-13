/* Onglet Édition : ruban, volet, outils sur la carte, grille des fichiers et aperçu en direct. */
"use strict";
const Editor = {
  tool: "select", section: "lines", route: "", vid: "", stop: "", service: "", table: "stops.txt", page: 0, q: "", profile: "bus",
  addToLine: true, markers: [], stale: false, projects: [], queue: Promise.resolve(), _preview: 0,

  variant() { return Edit.project && Edit.variant(this.vid); },
  select(patch) { Object.assign(this, patch); this.redraw(); },
  redraw() {
    if (S.view !== "edit") return;
    renderRibbon();
    const side = $("#side .side-body"), top = side?.scrollTop;
    /* le volet est reconstruit : on garde la saisie des horaires et le champ actif */
    const keep = ["gs", "g1", "g2", "gh", "gd"].map((id) => [id, $("#" + id)?.value]).filter(([, v]) => v !== undefined);
    const a = document.activeElement, d = a?.dataset || {};
    const focus = d.edf ? `[data-edf="${d.edf}"]${d.i !== undefined ? `[data-i="${d.i}"]` : ""}${d.c !== undefined ? `[data-c="${d.c}"]` : ""}${d.trip !== undefined ? `[data-trip="${CSS.escape(d.trip)}"]` : ""}` : "";
    renderSide();
    for (const [id, v] of keep) if ($("#" + id)) $("#" + id).value = v;
    if (top) $("#side .side-body").scrollTop = top;
    if (this.section === "tables") renderView();
    else this.draw();
    if (focus) $(focus)?.focus();
  },
  show(section) { this.section = section; this.page = 0; this.q = ""; setView("edit"); },
  reset() { Object.assign(this, { route: "", vid: "", stop: "", service: "", page: 0, q: "", tool: "select" }); },

  /* ---------- projets ---------- */
  async refreshProjects() { this.projects = await Edit.projects(); if (S.view === "edit") renderSide(); },
  async start() {
    const id = await Edit.activeId();
    if (id && (await Edit.open(id).catch(() => false))) { this.reset(); await this.preview(); }
  },
  async openProject(id) {
    this.dropPreview();
    if (!(await Edit.open(id))) return;
    this.reset();
    await this.preview();
    this.show("lines");
    this.fit();
  },
  newDialog() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris";
    const d = openDialog(`<h2>${T("Nouveau GTFS")}</h2>
      <label>${T("Nom du projet")}<input type="text" id="np" value="${esc(T("Mon réseau"))}"></label>
      <label>${T("Nom du réseau (agence)")}<input type="text" id="na" value="${esc(T("Mon réseau"))}"></label>
      <label>${T("Site web")}<input type="url" id="nu" value="https://example.org"></label>
      <label>${T("Fuseau horaire")}<input type="text" id="nz" value="${esc(tz)}"></label>
      <p class="mut">${T("Deux calendriers sont créés : semaine et week-end.")}</p>
      <div class="row"><button class="primary" id="ok">${T("Créer")}</button></div>`);
    d.onchange = null;
    $("#ok", d).onclick = async () => {
      const name = $("#np", d).value.trim() || T("Mon réseau");
      this.dropPreview();
      const y = new Date().getFullYear(), cal = (id, days) => [id, ...days.map(String), y + "0101", y + 1 + "1231"];
      const table = (n, rows) => ({ head: SCHEMA[n].split(","), rows });
      await Edit.create({ name, tables: {
        "agency.txt": table("agency.txt", [["A1", $("#na", d).value.trim() || name, $("#nu", d).value.trim(), $("#nz", d).value.trim() || tz, I18n.lang()]]),
        "calendar.txt": table("calendar.txt", [cal(T("SEMAINE"), [1, 1, 1, 1, 1, 0, 0]), cal(T("WEEKEND"), [0, 0, 0, 0, 0, 1, 1])]),
      } });
      d.close();
      this.reset();
      await this.preview();
      this.tool = "draw";
      this.show("lines");
    };
  },
  feedsDialog() {
    const feeds = FEEDS.filter((f) => !f.edit);
    const d = openDialog(`<h2>${T("Modifier un flux chargé")}</h2><p class="mut">${T("Une copie modifiable est créée. Le flux d'origine est désactivé mais conservé.")}</p>
      ${feeds.map((f) => `<button type="button" class="item" data-feed="${esc(f.id)}">${ic("document")}<span>${esc(f.name)}</span></button>`).join("") || `<p>${T("Aucun flux chargé.")}</p>`}
      <div class="row"><button type="button" id="more">${ic("folder_open")} ${T("Ouvrir des fichiers")}</button></div>`);
    d.onchange = null;
    $$("[data-feed]", d).forEach((b) => (b.onclick = () => { d.close(); this.fromFeed(b.dataset.feed); }));
    $("#more", d).onclick = () => { d.close(); $("#file").click(); };
  },
  async fromFeed(id) {
    const feed = FEEDS.find((f) => f.id === id);
    if (!feed) return;
    busy(T("Préparation de la copie modifiable…"));
    try {
      this.dropPreview();
      const blob = feed.blob || (await runWorker({ build: Object.entries(feed.texts) })).blob;
      const { tables, extras } = await runWorker({ raw: blob }, (m) => busy(TM(m)));
      await Edit.create({ name: feed.name.replace(/\.zip$/i, ""), tables, extras });
      feed.enabled = false;
      Store.putFeed(feed); Store.save();
      this.reset();
      await this.preview();
      this.show("lines");
      this.fit();
    } catch (e) { toast(TM(e.message), true); }
    busy("");
  },
  async remove() {
    const p = Edit.project;
    if (!p || !confirm(T("Supprimer définitivement le projet « {name} » ?", { name: p.name }))) return;
    this.dropPreview();
    await Edit.destroy(p.id);
    this.reset();
    await this.refreshProjects();
    this.show("lines");
  },
  closeProject() {
    Edit.flush();
    this.dropPreview();
    Edit.project = null;
    this.reset();
    this.refreshProjects();
    this.show("lines");
  },
  /* GTFS du projet ; à défaut, des flux actifs */
  async saveGtfs(force) {
    if (!Edit.project) {
      if (!F) return toast(T("Aucun flux actif."), true);
      return doExport("gtfs");
    }
    await this.queue;
    const problems = Edit.problems();
    if (problems.length && force !== true) {
      const d = openDialog(`<h2>${T("GTFS incomplet")}</h2><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul><div class="row"><button type="button" class="primary" id="ok">${T("Enregistrer quand même")}</button></div>`);
      d.onchange = null;
      $("#ok", d).onclick = () => { d.close(); this.saveGtfs(true); };
      return;
    }
    busy(T("Compression…"));
    try {
      const { blob } = await runWorker({ build: Edit.files() });
      download((Edit.project.name.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim() || "gtfs") + ".zip", blob, "application/zip");
    } catch (e) { toast(TM(e.message), true); }
    busy("");
  },
  check() {
    const problems = Edit.problems();
    const d = openDialog(`<h2>${T("Vérification")}</h2>${problems.length ? `<ul>${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : `<p>${ic("checkmark_circle")} ${T("Aucune anomalie détectée.")}</p>`}<div class="row"><button type="button" id="hl">${ic("heart_pulse")} ${T("Santé du flux")}</button></div>`);
    d.onchange = null;
    $("#hl", d).onclick = async () => { d.close(); await this.preview(); setView("health"); };
  },

  /* ---------- aperçu : le projet apparaît comme un flux dans les autres onglets ---------- */
  dropPreview() {
    clearTimeout(this._preview);
    const i = FEEDS.findIndex((f) => f.edit);
    if (i < 0) return;
    FEEDS.splice(i, 1);
    this.afterFeeds();
  },
  afterFeeds() {
    merge();
    S.sel = S.follow = null;
    $("#insp").classList.remove("open");
    S.mode = S.agency = "";
    Timeline.route = -1; Calendar.cursor = 0; Tables.page = 0; Tables.sort = null;
    RT.rebuild();
    PlannerUI.reset();
    if (F) $("#slider").max = F.maxTime;
    renderRibbon(); syncClock(); refreshMap();
    if (S.view !== "edit") renderView();
  },
  async preview() {
    clearTimeout(this._preview);
    const p = Edit.project;
    if (!p) return;
    this.stale = false;
    try {
      const texts = Edit.texts();
      const { feed } = await runWorker({ texts, lenient: true });
      if (Edit.project !== p) return;
      const i = FEEDS.findIndex((f) => f.edit);
      const entry = { id: "edit-" + p.id, edit: true, name: p.name + " (" + T("édition") + ")", url: "", texts, data: feed, enabled: i < 0 || FEEDS[i].enabled, added: p.created };
      if (i < 0) FEEDS.push(entry); else FEEDS[i] = entry;
      this.afterFeeds();
    } catch (e) { toast(TM(e.message), true); }
  },
  onChange() {
    this.stale = true;
    /* différé : le focus a le temps de passer au champ suivant avant la reconstruction */
    setTimeout(() => this.redraw());
    clearTimeout(this._preview);
    /* au-delà, l'aperçu est recalculé seulement en quittant l'édition */
    if (Edit.rows("stop_times.txt").length < 200000) this._preview = setTimeout(() => this.preview(), 900);
  },

  /* ---------- tracé ---------- */
  run(fn) {
    const p = Edit.project;
    this.queue = this.queue.then(async () => {
      if (Edit.project !== p) return;
      try { await fn(); } catch (e) { toast(TM(e.message), true); }
      busy("");
    });
    return this.queue;
  },
  join(segs) {
    const out = [];
    for (const seg of segs) for (const p of seg) if (!out.length || out.at(-1)[0] !== p[0] || out.at(-1)[1] !== p[1]) out.push(p);
    return out;
  },
  async routed(points, profile) {
    if (profile !== "straight") busy(T("Recherche du tracé sur les routes…"));
    return Routing.route(points, profile);
  },
  commitShape(vid, waypoints, segs, stops) {
    Edit.change([...Edit.SHAPE_TABLES, "frequencies.txt"], () => {
      Edit.setVariant(vid, { waypoints, segs });
      Edit.writeShape(vid, segs.length ? this.join(segs) : null);
      if (stops) Edit.writeStops(vid, stops);
    });
  },
  /* clic avec l'outil Ligne : prolonge le tracé, et ajoute l'arrêt cliqué au parcours */
  extend(point, stopId) {
    const vid = this.vid;
    return this.run(async () => {
      const v = Edit.variant(vid);
      if (!v) return;
      const stops = stopId && v.stops.at(-1) !== stopId ? [...v.stops, stopId] : null;
      /* tracé importé : on le prolonge sans le recalculer */
      if (!v.waypoints && v.shape?.length > 1) {
        const [seg] = await this.routed([v.shape.at(-1), point], v.profile);
        return Edit.change([...Edit.SHAPE_TABLES, "frequencies.txt"], () => {
          Edit.writeShape(vid, this.join([v.shape, seg]));
          if (stops) Edit.writeStops(vid, stops);
        });
      }
      let { waypoints, segs } = v;
      if (!waypoints?.length) {
        waypoints = v.stops.map((s) => Edit.stopPos(s)).filter(Boolean);
        segs = waypoints.length > 1 ? await this.routed(waypoints, v.profile) : [];
      }
      if (waypoints.length) segs = [...segs, ...(await this.routed([waypoints.at(-1), point], v.profile))];
      this.commitShape(vid, [...waypoints, point], segs, stops);
    });
  },
  movePoint(i, point) {
    const vid = this.vid;
    return this.run(async () => {
      const v = Edit.variant(vid), w = [...v.waypoints], segs = [...v.segs];
      w[i] = point;
      if (i > 0) segs[i - 1] = (await this.routed([w[i - 1], point], v.profile))[0];
      if (i < w.length - 1) segs[i] = (await this.routed([point, w[i + 1]], v.profile))[0];
      this.commitShape(vid, w, segs);
    }).then(() => this.draw());
  },
  removePoint(i) {
    const vid = this.vid;
    return this.run(async () => {
      const v = Edit.variant(vid), w = [...v.waypoints], segs = [...v.segs];
      if (i === 0) segs.shift();
      else if (i === w.length - 1) segs.pop();
      else segs.splice(i - 1, 2, (await this.routed([w[i - 1], w[i + 1]], v.profile))[0]);
      w.splice(i, 1);
      this.commitShape(vid, w, segs);
    });
  },
  trace(fromStops) {
    const vid = this.vid;
    return this.run(async () => {
      const v = Edit.variant(vid);
      const points = fromStops || !v.waypoints?.length ? v.stops.map((s) => Edit.stopPos(s)).filter(Boolean) : v.waypoints;
      if (points.length < 2) throw new Error("Il faut au moins deux arrêts sur le parcours.");
      const segs = await this.routed(points, v.profile);
      this.commitShape(vid, points, segs);
    });
  },
  setProfile(profile) {
    this.profile = profile;
    const v = this.variant();
    if (!v || v.profile === profile) return this.redraw();
    Edit.change([], () => Edit.setVariant(v.id, { profile }));
    if (v.waypoints?.length > 1) this.trace(false);
  },
  /* insère l'arrêt là où il allonge le moins le parcours */
  insertIndex(stops, id) {
    const pts = stops.map((s) => Edit.stopPos(s)), p = Edit.stopPos(id);
    if (stops.length < 2 || !p || pts.some((x) => !x)) return stops.length;
    let best = stops.length, cost = metres(pts.at(-1), p);
    for (let i = 0; i < stops.length; i++) {
      const c = i === 0 ? metres(p, pts[0]) : metres(pts[i - 1], p) + metres(p, pts[i]) - metres(pts[i - 1], pts[i]);
      if (c < cost) { cost = c; best = i; }
    }
    return best;
  },
  setStops(stops) { Edit.change(Edit.STOP_TABLES, () => Edit.writeStops(this.vid, stops)); },
  addStopToLine(id) {
    const v = this.variant();
    if (!v || v.stops.includes(id)) return;
    const stops = [...v.stops];
    stops.splice(this.insertIndex(stops, id), 0, id);
    this.setStops(stops);
  },

  /* ---------- créations ---------- */
  newRoute() {
    const id = Edit.newId("L", "routes.txt", "route_id"), n = Edit.rows("routes.txt").length;
    const colors = ["0078D7", "E81123", "107C10", "5C2D91", "D83B01", "008272", "B4009E", "4A5459"];
    this.route = id;
    Edit.change(["routes.txt"], () => {
      Edit.add("routes.txt", { route_id: id, agency_id: Edit.list("agency.txt")[0]?.agency_id || "", route_short_name: String(n + 1), route_long_name: T("Nouvelle ligne"), route_type: 3, route_color: colors[n % colors.length], route_text_color: "FFFFFF" });
      this.vid = Edit.newVariant(id, { profile: this.profile }).id;
    });
  },
  newVariant(reverse) {
    const src = this.variant(), route = this.route;
    const used = new Set(Edit.variantsOf(route).map((v) => v.dir));
    Edit.change([], () => {
      const patch = reverse && src
        ? { dir: 1 - src.dir, profile: src.profile, stops: [...src.stops].reverse() }
        : { dir: used.has(0) ? 1 : 0, profile: this.profile };
      this.vid = Edit.newVariant(route, patch).id;
    });
    /* le retour est retracé, les sens uniques n'étant pas les mêmes */
    if (reverse && this.variant().stops.length > 1) this.trace(true);
    else this.tool = "draw";
    this.redraw();
  },
  newStop(lon, lat) {
    const id = Edit.newId("S", "stops.txt", "stop_id"), v = this.variant();
    const insert = this.addToLine && v && this.section === "lines";
    Edit.change(["stops.txt", ...Edit.STOP_TABLES], () => {
      Edit.add("stops.txt", { stop_id: id, stop_name: T("Arrêt {n}", { n: id.slice(1) }), stop_lat: lat.toFixed(6), stop_lon: lon.toFixed(6), location_type: 0 });
      if (insert) {
        const stops = [...v.stops];
        stops.splice(this.insertIndex(stops, id), 0, id);
        Edit.writeStops(v.id, stops);
      }
    });
    this.select({ stop: id });
  },

  /* ---------- carte ---------- */
  addLayers() {
    for (const id of ["e-lines", "e-stops"]) map.addSource(id, { type: "geojson", data: FC([]) });
    map.addLayer({ id: "e-lines", type: "line", source: "e-lines", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["get", "sel"], 1], 6, 3], "line-opacity": ["case", ["==", ["get", "sel"], 1], 1, 0.45] } });
    map.addLayer({ id: "e-stops", type: "circle", source: "e-stops", paint: { "circle-radius": ["case", ["==", ["get", "sel"], 0], 4.5, 7], "circle-color": ["case", ["==", ["get", "sel"], 2], "#ffd43b", ["==", ["get", "sel"], 1], "#ffffff", "#d0d0d0"], "circle-stroke-color": "#222", "circle-stroke-width": ["case", ["==", ["get", "sel"], 0], 1.2, 2.5] } });
  },
  clearMarkers() { this.markers.forEach((m) => m.remove()); this.markers = []; },
  marker(cls, text, pos, onDrag) {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(pos).addTo(map);
    m.on("dragend", () => { const p = m.getLngLat(); onDrag([+p.lng.toFixed(6), +p.lat.toFixed(6)]); });
    this.markers.push(m);
    return el;
  },
  draw() {
    if (!map?.getSource("e-lines")) return;
    this.clearMarkers();
    const on = S.view === "edit" && Edit.project;
    if (!on) { for (const id of ["e-lines", "e-stops"]) map.getSource(id).setData(FC([])); return; }
    const routes = new Map(Edit.list("routes.txt").map((r) => [r.route_id, r])), sel = this.variant();
    const lines = Edit.project.variants.map((v) => ({ type: "Feature", geometry: { type: "LineString", coordinates: Edit.line(v) }, properties: { vid: v.id, color: hex(routes.get(v.route)?.route_color) || "#0078d7", sel: v.id === this.vid ? 1 : 0 } }))
      .filter((f) => f.geometry.coordinates.length > 1).sort((a, b) => a.properties.sel - b.properties.sel);
    map.getSource("e-lines").setData(FC(lines));
    const inLine = new Set(sel?.stops);
    const ids = Edit.rows("stops.txt").map((r) => Edit.get("stops.txt", r, "stop_id"));
    map.getSource("e-stops").setData(FC(ids.filter((id) => Edit.stopPos(id)).map((id) => ({ type: "Feature", geometry: { type: "Point", coordinates: Edit.stopPos(id) }, properties: { id, sel: id === this.stop ? 2 : inLine.has(id) ? 1 : 0 } }))));
    if (this.tool === "draw" && sel?.waypoints) sel.waypoints.forEach((p, i) => {
      const el = this.marker("waypoint", String(i + 1), p, (q) => this.movePoint(i, q));
      el.title = T("Glisser pour déplacer, clic droit pour supprimer");
      el.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); this.removePoint(i); });
      el.addEventListener("click", (e) => e.stopPropagation());
    });
    const pos = this.stop && Edit.stopPos(this.stop);
    if (pos && this.tool === "select") this.marker("stophandle", "", pos, (q) => {
      const id = this.stop;
      Edit.change(["stops.txt"], () => Edit.update("stops.txt", Edit.where("stops.txt", "stop_id", id), { stop_lon: q[0], stop_lat: q[1] }));
    }).addEventListener("click", (e) => e.stopPropagation());
    $("#count").textContent = { select: T("Sélection : cliquez un arrêt ou une ligne, glissez l'arrêt choisi"), draw: sel ? T("Ligne : cliquez la carte ou un arrêt pour prolonger le tracé") : T("Ligne : choisissez ou créez une ligne"), stop: T("Arrêt : cliquez la carte pour placer un arrêt") }[this.tool];
  },
  mapClick(e) {
    if (!Edit.project) return;
    const box = [[e.point.x - 7, e.point.y - 7], [e.point.x + 7, e.point.y + 7]];
    const hit = (layer) => map.getLayer(layer) && map.queryRenderedFeatures(box, { layers: [layer] })[0]?.properties;
    const stop = hit("e-stops"), { lng, lat } = e.lngLat;
    if (this.tool === "draw") {
      if (!this.variant()) return toast(T("Ligne : choisissez ou créez une ligne"));
      return this.extend(stop ? Edit.stopPos(stop.id) : [+lng.toFixed(6), +lat.toFixed(6)], stop?.id);
    }
    if (this.tool === "stop") {
      if (!stop) return this.newStop(lng, lat);
      if (this.addToLine && this.section === "lines") this.addStopToLine(stop.id);
      return this.select({ stop: stop.id });
    }
    if (stop) return this.select({ stop: stop.id, section: "stops" });
    const line = hit("e-lines");
    if (line) return this.select({ vid: line.vid, route: Edit.variant(line.vid).route, section: "lines", stop: "" });
    this.select({ stop: "" });
  },
  fit() {
    if (!Edit.project) return;
    const pts = [...Edit.rows("stops.txt").map((r) => Edit.stopPos(Edit.get("stops.txt", r, "stop_id"))).filter(Boolean), ...Edit.project.variants.flatMap((v) => v.shape || [])];
    if (pts.length) fit(pts);
  },

  /* ---------- ruban ---------- */
  ribbon() {
    const p = Edit.project, v = this.variant(), profile = v?.profile || this.profile;
    const tool = (k, icon, label) => btn(`data-ed="tool:${k}"`, icon, label, this.tool === k);
    return group(T("Projet"), btn('data-ed="new"', "add", T("Nouveau")) + btn('data-ed="from"', "open", T("Modifier un flux")) + (p ? btn('data-ed="close"', "folder_open", T("Projets")) + btn('data-ed="remove"', "delete", T("Supprimer")) : "")) +
      (p ? group(T("Outils"), tool("select", "my_location", T("Sélection")) + tool("draw", "branch_fork", T("Tracer une ligne")) + tool("stop", "location", T("Placer un arrêt"))) +
        group(T("Suivi des routes"), col(sm('data-ed="profile:bus"', T("En bus"), profile === "bus", "vehicle_bus"), sm('data-ed="profile:car"', T("En voiture"), profile === "car", "arrow_routing"), sm('data-ed="profile:straight"', T("Ligne droite"), profile === "straight", "subtract")) + btn('data-ed="routing"', "globe", T("Routage"))) +
        group(T("Historique"), col(sm('data-ed="undo"', T("Annuler"), false, "chevron_left"), sm('data-ed="redo"', T("Rétablir"), false, "chevron_right"))) +
        group(T("Carte"), col(sm('data-ed="fit"', T("Recentrer"), false, "arrow_maximize"), sm('data-ed="addToLine"', T("Ajouter les arrêts à la ligne"), this.addToLine, "add"))) +
        group(T("Sortie"), btn('data-ed="save"', "save", T("Enregistrer GTFS")) + btn('data-ed="check"', "checkmark_circle", T("Vérifier"))) : "");
  },
  routingDialog() {
    const s = Store.settings;
    const d = openDialog(`<h2>${T("Routage")}</h2>
      <label>${T("Moteur")}<select id="rm">${opt("valhalla", T("Serveur Valhalla (secours : calcul local)"), s.router || "valhalla")}${opt("local", T("Calcul local (données Overpass)"), s.router || "valhalla")}</select></label>
      <label>${T("Serveur Valhalla")}<input type="url" id="rv" value="${esc(s.valhalla || Routing.VALHALLA)}"></label>
      <label>${T("Serveur Overpass")}<input type="url" id="ro" value="${esc(s.overpass || Routing.OVERPASS)}"></label>
      <p class="mut">${T("Les points du tracé sont envoyés au serveur choisi. Les serveurs publics sont limités : usage modéré.")}</p>
      <p class="mut">${T("En bus, les voies de bus et les contresens réservés aux bus sont autorisés. Le calcul local ignore les interdictions de tourner.")}</p>
      <div class="row"><button type="button" class="primary" id="ok">${T("Enregistrer")}</button></div>`);
    d.onchange = null;
    $("#ok", d).onclick = () => {
      s.router = $("#rm", d).value;
      const url = (id, def) => { const u = $(id, d).value.trim(); return safeUrl(u) && u !== def ? u : ""; };
      s.valhalla = url("#rv", Routing.VALHALLA); s.overpass = url("#ro", Routing.OVERPASS);
      Routing.graphs = [];
      Store.save(); d.close();
    };
  },

  /* ---------- volet ---------- */
  render(el) {
    const p = Edit.project;
    const head = `<div class="side-head"><b>${T("Édition")}</b><small id="edStatus">${p ? esc(Edit.status()) : ""}</small></div>`;
    if (!p) {
      el.innerHTML = head + `<div class="side-body"><button class="item" data-ed="new">${ic("add")}<span>${T("Nouveau GTFS")}<small>${T("Partir d'une carte vide")}</small></span></button>
        <button class="item" data-ed="from">${ic("open")}<span>${T("Modifier un flux chargé")}<small>${T("Créer une copie modifiable")}</small></span></button>
        ${this.projects.length ? `<h3>${T("Projets enregistrés dans ce navigateur")}</h3>${this.projects.map((x) => `<button class="item" data-ed="openp:${x.id}">${ic("document")}<span>${esc(x.name)}<small>${new Date(x.updated).toLocaleString(I18n.locale())}</small></span></button>`).join("")}` : ""}</div>`;
      return;
    }
    const tabs = [["lines", "Lignes"], ["stops", "Arrêts"], ["calendars", "Calendriers"], ["agencies", "Réseaux"], ["tables", "Fichiers"]];
    el.innerHTML = head + `<input class="pname" data-edf="project" value="${esc(p.name)}" aria-label="${T("Nom du projet")}">
      <div class="seg">${tabs.map(([k, n]) => `<button data-ed="section:${k}" class="${this.section === k ? "on" : ""}">${T(n)}</button>`).join("")}</div>
      <div class="side-body">${this["panel_" + this.section]()}</div>`;
  },
  field(label, attrs, value, type = "text") { return `<label class="f"><span>${label}</span><input type="${type}" ${attrs} value="${esc(value)}"></label>`; },
  choose(label, attrs, list, cur) { return `<label class="f"><span>${label}</span><select ${attrs}>${list.map(([v, l]) => opt(v, l, cur)).join("")}</select></label>`; },
  badgeOf(r) { return badge({ col: hex(r.route_color) || "#0078d7", fg: hex(r.route_text_color) || "#ffffff", name: r.route_short_name || r.route_long_name || r.route_id }); },

  panel_lines() {
    const routes = Edit.list("routes.txt"), r = routes.find((x) => x.route_id === this.route);
    if (!r) return `<div class="pad-s"><button class="primary" data-ed="newroute">${ic("add")} ${T("Nouvelle ligne")}</button></div>` +
      (routes.map((x) => `<button class="item" data-ed="route:${esc(x.route_id)}">${this.badgeOf(x)}<span>${esc(x.route_long_name)}<small>${T("Parcours")} : ${Edit.variantsOf(x.route_id).length}</small></span></button>`).join("") || `<p class="mut pad">${T("Aucune ligne")}</p>`);
    const variants = Edit.variantsOf(r.route_id), v = this.variant()?.route === r.route_id ? this.variant() : null;
    const agencies = Edit.list("agency.txt").map((a) => [a.agency_id, a.agency_name || a.agency_id]);
    const types = Object.keys(MODES).map((k) => [k, T(MODES[k][0])]);
    if (r.route_type && !MODES[r.route_type]) types.push([r.route_type, r.route_type]);
    const label = (x) => (x.stops.length > 1 ? `${Edit.stopName(x.stops[0])} → ${Edit.stopName(x.stops.at(-1))}` : T("Nouveau parcours"));
    let h = `<button class="item" data-ed="route:">${ic("chevron_left")}<span>${T("Toutes les lignes")}</span></button><div class="pad-s">
      <div class="two">${this.field(T("Numéro"), 'data-edf="route.route_short_name"', r.route_short_name)}${this.choose(T("Mode"), 'data-edf="route.route_type"', types, r.route_type)}</div>
      ${this.field(T("Nom"), 'data-edf="route.route_long_name"', r.route_long_name)}
      <div class="two">${this.field(T("Couleur"), 'data-edf="route.route_color"', hex(r.route_color) || "#0078d7", "color")}${this.field(T("Texte"), 'data-edf="route.route_text_color"', hex(r.route_text_color) || "#ffffff", "color")}</div>
      ${agencies.length > 1 ? this.choose(T("Réseau"), 'data-edf="route.agency_id"', agencies, r.agency_id) : ""}
      <button data-ed="delroute">${ic("delete")} ${T("Supprimer la ligne")}</button></div>
      <h3>${T("Parcours")}</h3>${variants.map((x) => `<button class="item ${x.id === v?.id ? "on" : ""}" data-ed="variant:${x.id}">${ic(x.dir ? "arrow_swap" : "arrow_routing")}<span>${esc(label(x))}<small>${T("Sens {n}", { n: x.dir })} · ${T("Arrêts")} : ${x.stops.length} · ${T("Voyages")} : ${Edit.tripsOf(x).length}</small></span></button>`).join("")}
      <div class="row pad-s"><button data-ed="newvariant">${ic("add")} ${T("Nouveau parcours")}</button>${v && v.stops.length > 1 ? `<button data-ed="reverse">${ic("arrow_swap")} ${T("Créer le retour")}</button>` : ""}</div>`;
    if (!v) return h;
    const options = Edit.list("stops.txt").filter((s) => !+s.location_type && !v.stops.includes(s.stop_id)).slice(0, 2000);
    h += `<h3>${T("Tracé")}</h3><div class="row pad-s"><button data-ed="tracestops">${ic("arrow_routing")} ${T("Tracer par les arrêts")}</button><button data-ed="clearshape">${ic("broom")} ${T("Effacer le tracé")}</button></div>
      <h3>${T("Arrêts")}</h3><ol class="seq">${v.stops.map((s, i) => `<li><button class="name" data-ed="gostop:${i}">${esc(Edit.stopName(s))}</button><button data-ed="up:${i}" ${i ? "" : "disabled"} title="${T("Monter")}">↑</button><button data-ed="down:${i}" ${i < v.stops.length - 1 ? "" : "disabled"} title="${T("Descendre")}">↓</button><button data-ed="unstop:${i}" title="${T("Retirer")}">${ic("dismiss")}</button></li>`).join("")}</ol>
      <div class="pad-s"><select data-edf="addstop">${opt("", T("Ajouter un arrêt existant…"), "")}${options.map((s) => opt(s.stop_id, s.stop_name || s.stop_id, "")).join("")}</select></div>`;
    const services = Edit.services(), trips = Edit.tripsOf(v), times = Edit.timesByTrip(), dep = Edit.col("stop_times.txt", "departure_time");
    h += `<h3>${T("Horaires")}</h3>`;
    if (v.stops.length < 2) return h + `<p class="mut pad-s">${T("Il faut au moins deux arrêts sur le parcours.")}</p>`;
    h += `<div class="pad-s gen"><div class="two">${this.choose(T("Calendrier"), 'id="gs"', services.map((s) => [s, s]), this.service || services[0])}${this.field(T("Vitesse (km/h)"), 'data-edf="speed" min="3" max="300"', Edit.project.speed, "number")}</div>
      <div class="two">${this.field(T("Premier départ"), 'id="g1"', "06:00", "time")}${this.field(T("Dernier départ"), 'id="g2"', "20:00", "time")}</div>
      <div class="two">${this.field(T("Toutes les (min)"), 'id="gh" min="0"', 30, "number")}${this.field(T("Arrêt (s)"), 'id="gd" min="0"', 20, "number")}</div>
      <button class="primary" data-ed="generate">${ic("clock")} ${T("Créer les voyages")}</button></div>`;
    h += trips.slice(0, 200).map((t) => `<div class="trip"><input type="text" data-edf="start" data-trip="${esc(t.trip_id)}" value="${esc(times.get(t.trip_id)[0][dep].slice(0, 5))}" aria-label="${T("Départ")}" size="5"><span>${esc(t.service_id)}</span><button data-ed="times:${esc(t.trip_id)}" title="${T("Horaires détaillés")}">${ic("table")}</button><button data-ed="deltrip:${esc(t.trip_id)}" title="${T("Supprimer")}">${ic("delete")}</button></div>`).join("");
    if (trips.length > 200) h += `<p class="mut pad-s">${T("… et {n} autres", { n: trips.length - 200 })}</p>`;
    if (trips.length) h += `<div class="pad-s"><button data-ed="deltrips">${T("Supprimer tous les voyages")}</button></div>`;
    return h;
  },
  panel_stops() {
    const s = this.stop && Edit.find("stops.txt", "stop_id", this.stop);
    if (s) {
      const stations = Edit.list("stops.txt").filter((x) => x.location_type === "1" && x.stop_id !== s.stop_id).map((x) => [x.stop_id, x.stop_name]);
      const serving = [...new Set(Edit.project.variants.filter((v) => v.stops.includes(s.stop_id)).map((v) => v.route))].map((id) => Edit.find("routes.txt", "route_id", id)).filter(Boolean);
      const f = (label, key, type) => this.field(label, `data-edf="stop.${key}"`, s[key] || "", type);
      return `<button class="item" data-ed="stop:">${ic("chevron_left")}<span>${T("Tous les arrêts")}</span></button><div class="pad-s">
        <p class="mut">ID ${esc(s.stop_id)}</p>${f(T("Nom"), "stop_name")}<div class="two">${f(T("code"), "stop_code")}${f(T("quai"), "platform_code")}</div>${f(T("Description"), "stop_desc")}
        <div class="two">${f(T("Latitude"), "stop_lat")}${f(T("Longitude"), "stop_lon")}</div>
        ${this.choose(T("Type"), 'data-edf="stop.location_type"', [["0", T("Arrêt")], ["1", T("Station")], ["2", T("Accès")], ["3", T("Nœud")], ["4", T("Zone d'embarquement")]], s.location_type || "0")}
        ${this.choose(T("Station parente"), 'data-edf="stop.parent_station"', [["", T("Aucun")], ...stations], s.parent_station || "")}
        ${this.choose(T("Fauteuil roulant"), 'data-edf="stop.wheelchair_boarding"', [["", "?"], ["1", T("oui")], ["2", T("non")]], s.wheelchair_boarding || "")}
        <p>${serving.map((r) => this.badgeOf(r)).join(" ")}</p><button data-ed="delstop">${ic("delete")} ${T("Supprimer l'arrêt")}</button></div>`;
    }
    const q = norm(this.q), all = Edit.list("stops.txt"), list = q ? all.filter((x) => norm(x.stop_name + " " + x.stop_id + " " + x.stop_code).includes(q)) : all;
    return `<div class="pad-s row"><input type="search" class="grow" data-edf="q" value="${esc(this.q)}" placeholder="${T("Rechercher")}"><button data-ed="tool:stop">${ic("add")} ${T("Placer un arrêt")}</button></div>
      ${list.slice(0, 150).map((x) => `<button class="item" data-ed="stop:${esc(x.stop_id)}">${ic("location")}<span>${esc(x.stop_name || x.stop_id)}<small>${esc(x.stop_id)}</small></span></button>`).join("") || `<p class="mut pad">${T("Aucun arrêt")}</p>`}
      ${list.length > 150 ? `<p class="mut pad-s">${T("… et {n} autres", { n: list.length - 150 })}</p>` : ""}`;
  },
  panel_calendars() {
    const services = Edit.services(), id = services.includes(this.service) ? this.service : "";
    let h = `<div class="pad-s"><button class="primary" data-ed="newservice">${ic("add")} ${T("Nouveau calendrier")}</button></div>`;
    h += services.map((s) => {
      const c = Edit.find("calendar.txt", "service_id", s);
      const days = c ? WEEK.map((d, i) => (c[d] === "1" ? Calendar.name({ weekday: "short" }, 0, i + 1) : "")).filter(Boolean).join(" ") : T("exceptions");
      return `<button class="item ${s === id ? "on" : ""}" data-ed="service:${esc(s)}">${ic("calendar_ltr")}<span>${esc(s)}<small>${esc(days)}</small></span></button>`;
    }).join("");
    if (!id) return h;
    const c = Edit.find("calendar.txt", "service_id", id) || {};
    const date = (v) => (v?.length === 8 ? dIso(v) : "");
    const exceptions = Edit.list("calendar_dates.txt").filter((x) => x.service_id === id).sort((a, b) => a.date.localeCompare(b.date));
    return h + `<div class="pad-s"><div class="days">${WEEK.map((d, i) => `<label><input type="checkbox" data-edf="day.${d}" ${c[d] === "1" ? "checked" : ""}>${Calendar.name({ weekday: "short" }, 0, i + 1)}</label>`).join("")}</div>
      <div class="two">${this.field(T("Début"), 'data-edf="cal.start_date"', date(c.start_date), "date")}${this.field(T("Fin"), 'data-edf="cal.end_date"', date(c.end_date), "date")}</div></div>
      <h3>${T("exceptions")}</h3>${exceptions.map((x) => `<div class="trip"><span>${esc(date(x.date))}</span><span>${x.exception_type === "1" ? T("ajouté (exception)") : T("supprimé")}</span><button data-ed="delexc:${esc(x.date)}">${ic("delete")}</button></div>`).join("")}
      <div class="pad-s row"><input type="date" id="exd"><select id="ext">${opt("2", T("Pas de service"), "2")}${opt("1", T("Service ajouté"), "2")}</select><button data-ed="addexc">${ic("add")}</button></div>
      <div class="pad-s"><button data-ed="delservice">${ic("delete")} ${T("Supprimer le calendrier")}</button></div>`;
  },
  panel_agencies() {
    return Edit.rows("agency.txt").map((row, i) => {
      const a = Edit.obj("agency.txt", row), f = (label, key) => this.field(label, `data-edf="agency.${key}" data-i="${i}"`, a[key] || "");
      return `<div class="pad-s">${f(T("Nom"), "agency_name")}${f(T("Site web"), "agency_url")}${f(T("Fuseau horaire"), "agency_timezone")}<div class="two">${f(T("Langue"), "agency_lang")}${f(T("Téléphone"), "agency_phone")}</div>
        <button data-ed="delagency:${i}">${ic("delete")} ${T("Supprimer")}</button></div>`;
    }).join("") + `<div class="pad-s"><button class="primary" data-ed="newagency">${ic("add")} ${T("Nouveau réseau")}</button></div>`;
  },
  panel_tables() {
    const names = [...new Set([...Object.keys(SCHEMA), ...Object.keys(Edit.project.tables)])];
    return `<p class="mut pad-s">${T("Tous les fichiers du GTFS sont modifiables ligne par ligne.")}</p>` + names.map((n) => `<button class="item ${n === this.table ? "on" : ""}" data-ed="table:${esc(n)}">${ic("document_table")}<span>${esc(n)}<small>${T("{n} lignes|rows", { n: nf(Edit.rows(n).length) })}</small></span></button>`).join("");
  },
  /* grille d'édition d'un fichier (zone principale) */
  renderGrid(el) {
    if (!Edit.project) return (el.innerHTML = "");
    const name = this.table, t = Edit.project.tables[name] || { head: (SCHEMA[name] || "").split(",").filter(Boolean), rows: [] };
    const q = norm(this.q), idx = t.rows.map((_, i) => i).filter((i) => !q || norm(t.rows[i].join(" ")).includes(q));
    const pages = Math.max(1, Math.ceil(idx.length / 100));
    this.page = Math.min(this.page, pages - 1);
    el.innerHTML = `<div class="subbar"><b>${esc(name)}</b><button data-ed="addrow">${ic("add")}${T("Ajouter une ligne|row")}</button><button data-ed="addcol">${ic("add")}${T("Ajouter une colonne")}</button><span class="grow"></span><input type="search" data-edf="q" value="${esc(this.q)}" placeholder="${T("Filtrer…")}"></div>
      <div class="tablewrap"><table class="grid edit"><thead><tr><th></th>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${idx.slice(this.page * 100, this.page * 100 + 100).map((i) => `<tr><td><button data-ed="delrow:${i}" title="${T("Supprimer")}">${ic("delete")}</button></td>${t.head.map((h, c) => `<td><input data-edf="cell" data-i="${i}" data-c="${c}" value="${esc(t.rows[i][c] ?? "")}" aria-label="${esc(h)}" size="${Math.min(28, Math.max(6, (t.rows[i][c] ?? "").length))}"></td>`).join("")}</tr>`).join("")}</tbody></table>
      <div class="pager"><button data-ed="page:-1" ${this.page ? "" : "disabled"}>${ic("chevron_left")}</button><span>${T("Page")} ${this.page + 1} / ${pages} · ${T("{n} lignes|rows", { n: nf(idx.length) })}</span><button data-ed="page:1" ${this.page < pages - 1 ? "" : "disabled"}>${ic("chevron_right")}</button></div></div>`;
  },
  rawChange(fn) {
    const name = this.table;
    Edit.change([name], () => { fn(Edit.table(name)); Edit.touch(name); Edit.sync(); });
  },
  timesDialog(trip) {
    const rows = Edit.timesByTrip().get(trip);
    if (!rows) return;
    const g = (r, c) => Edit.get("stop_times.txt", r, c);
    const d = openDialog(`<h2>${T("Horaires détaillés")}</h2><p class="mut">${esc(trip)}</p><div class="pick"><table><tr><th>${T("Arrêt")}</th><th>${T("Arr.")}</th><th>${T("Dép.")}</th></tr>${rows.map((r, i) => `<tr><td>${esc(Edit.stopName(g(r, "stop_id")))}</td><td><input data-k="arrival_time" data-i="${i}" value="${esc(g(r, "arrival_time"))}" size="8"></td><td><input data-k="departure_time" data-i="${i}" value="${esc(g(r, "departure_time"))}" size="8"></td></tr>`).join("")}</table></div>
      <div class="row"><button type="button" class="primary" id="ok">${T("Enregistrer")}</button></div>`);
    d.onchange = null;
    $("#ok", d).onclick = () => {
      let last = -1;
      const values = rows.map((r, i) => {
        const [a, b] = ["arrival_time", "departure_time"].map((k) => { const v = $(`[data-k=${k}][data-i="${i}"]`, d).value.trim(); return v === "" ? -2 : parseTime(v); });
        if (a === -1 || b === -1 || (a >= 0 && a < last) || (b >= 0 && b < Math.max(a, last))) return null;
        last = Math.max(last, a, b);
        return { arrival_time: a < 0 ? "" : gtfsTime(a), departure_time: b < 0 ? "" : gtfsTime(b) };
      });
      if (values.includes(null) || !values[0].departure_time || !values.at(-1).arrival_time) return toast(T("Horaires invalides."), true);
      const map_ = new Map(rows.map((r, i) => [r, values[i]]));
      Edit.change(["stop_times.txt"], () => Edit.update("stop_times.txt", (r) => map_.has(r), (r) => map_.get(r)));
      d.close();
    };
  },
  shiftTrip(trip, value) {
    const rows = Edit.timesByTrip().get(trip), start = parseTime(value);
    if (start < 0) { toast(T("Horaires invalides."), true); return this.redraw(); }
    const dep = Edit.col("stop_times.txt", "departure_time"), arr = Edit.col("stop_times.txt", "arrival_time"), delta = start - parseTime(rows[0][dep]), set = new Set(rows);
    const move = (v) => (parseTime(v) < 0 ? v : gtfsTime(parseTime(v) + delta));
    Edit.change(["stop_times.txt"], () => Edit.update("stop_times.txt", (r) => set.has(r), (r) => ({ arrival_time: move(r[arr]), departure_time: move(r[dep]) })));
  },

  click(cmd) {
    const at = cmd.indexOf(":"), action = at < 0 ? cmd : cmd.slice(0, at), arg = at < 0 ? "" : cmd.slice(at + 1);
    const v = this.variant(), swap = (i, j) => { const s = [...v.stops]; [s[i], s[j]] = [s[j], s[i]]; this.setStops(s); };
    const actions = {
      new: () => this.newDialog(), from: () => this.feedsDialog(), openp: () => this.openProject(arg), close: () => this.closeProject(), remove: () => this.remove(),
      tool: () => { this.tool = arg; if (this.section === "tables") return this.show(arg === "stop" ? "stops" : "lines"); this.redraw(); },
      section: () => this.show(arg), table: () => { this.table = arg; this.show("tables"); },
      profile: () => this.setProfile(arg), routing: () => this.routingDialog(), addToLine: () => this.select({ addToLine: !this.addToLine }),
      undo: () => Edit.undo(), redo: () => Edit.redo(), fit: () => this.fit(), save: () => this.saveGtfs(), check: () => this.check(),
      newroute: () => { this.tool = "draw"; this.newRoute(); },
      route: () => this.select({ route: arg, vid: Edit.variantsOf(arg)[0]?.id || "", stop: "" }),
      delroute: () => { if (confirm(T("Supprimer cette ligne et ses voyages ?"))) { const id = this.route; this.route = this.vid = ""; Edit.change([...Edit.SHAPE_TABLES, "frequencies.txt", "routes.txt", "fare_rules.txt"], () => Edit.deleteRoute(id)); } },
      variant: () => this.select({ vid: arg }), newvariant: () => this.newVariant(false), reverse: () => this.newVariant(true),
      tracestops: () => this.trace(true),
      clearshape: () => this.commitShape(v.id, [], []),
      gostop: () => { const p = Edit.stopPos(v.stops[+arg]); if (p) map?.easeTo({ center: p, zoom: Math.max(map.getZoom(), 15) }); this.select({ stop: v.stops[+arg] }); },
      up: () => swap(+arg, +arg - 1), down: () => swap(+arg, +arg + 1),
      unstop: () => this.setStops(v.stops.filter((_, i) => i !== +arg)),
      generate: () => {
        const time = (id) => parseTime($(id).value);
        this.service = $("#gs").value;
        const opts = { service: this.service, first: time("#g1"), last: time("#g2"), headway: +$("#gh").value * 60, dwell: Math.max(0, +$("#gd").value), headsign: "" };
        let n = 0;
        if (Edit.change([...Edit.STOP_TABLES], () => { n = Edit.addTrips(v.id, opts); })) toast(T("Voyages créés : {n}", { n }));
      },
      times: () => this.timesDialog(arg),
      deltrip: () => Edit.change(Edit.STOP_TABLES, () => Edit.dropTrips([arg])),
      deltrips: () => { if (confirm(T("Supprimer tous les voyages de ce parcours ?"))) Edit.change(Edit.STOP_TABLES, () => Edit.dropTrips(Edit.tripsOf(v).map((t) => t.trip_id))); },
      stop: () => this.select({ stop: arg }),
      delstop: () => { const id = this.stop; if (confirm(T("Supprimer cet arrêt, y compris des parcours ?"))) { this.stop = ""; Edit.change(["stops.txt", "transfers.txt", ...Edit.STOP_TABLES], () => Edit.deleteStop(id)); } },
      newservice: () => {
        const id = Edit.newId("C", "calendar.txt", "service_id"), y = new Date().getFullYear();
        this.service = id;
        Edit.change(["calendar.txt"], () => Edit.add("calendar.txt", { service_id: id, ...Object.fromEntries(WEEK.map((d, i) => [d, i < 5 ? 1 : 0])), start_date: y + "0101", end_date: y + 1 + "1231" }));
      },
      service: () => this.select({ service: arg }),
      addexc: () => {
        const date = $("#exd").value.replaceAll("-", ""), type = $("#ext").value, id = this.service;
        if (!date) return;
        Edit.change(["calendar_dates.txt"], () => { Edit.remove("calendar_dates.txt", (r) => Edit.get("calendar_dates.txt", r, "service_id") === id && Edit.get("calendar_dates.txt", r, "date") === date); Edit.add("calendar_dates.txt", { service_id: id, date, exception_type: type }); });
      },
      delexc: () => Edit.change(["calendar_dates.txt"], () => Edit.remove("calendar_dates.txt", (r) => Edit.get("calendar_dates.txt", r, "service_id") === this.service && Edit.get("calendar_dates.txt", r, "date") === arg)),
      delservice: () => { const id = this.service; if (confirm(T("Supprimer ce calendrier et les voyages qui l'utilisent ?"))) { this.service = ""; Edit.change(["calendar.txt", "calendar_dates.txt", ...Edit.STOP_TABLES], () => Edit.deleteService(id)); } },
      newagency: () => Edit.change(["agency.txt"], () => Edit.add("agency.txt", { agency_id: Edit.newId("A", "agency.txt", "agency_id"), agency_name: T("Nouveau réseau"), agency_url: "https://example.org", agency_timezone: Edit.list("agency.txt")[0]?.agency_timezone || "Europe/Paris" })),
      delagency: () => {
        const row = Edit.rows("agency.txt")[+arg], id = Edit.get("agency.txt", row, "agency_id");
        if (Edit.list("routes.txt").some((r) => r.agency_id === id)) return toast(T("Des lignes utilisent encore ce réseau."), true);
        Edit.change(["agency.txt"], () => Edit.remove("agency.txt", (r) => r === row));
      },
      addrow: () => { this.q = ""; this.page = 1e9; this.rawChange((t) => t.rows.push(t.head.map(() => ""))); },
      delrow: () => this.rawChange((t) => t.rows.splice(+arg, 1)),
      addcol: () => { const col = prompt(T("Nom de la colonne"))?.trim(); if (col) this.rawChange(() => Edit.col(this.table, col)); },
      page: () => { this.page += +arg; renderView(); },
    };
    actions[action]?.();
  },
  input(el) {
    const key = el.dataset.edf, value = el.type === "checkbox" ? (el.checked ? "1" : "0") : el.value;
    const [kind, field] = key.split(".");
    if (key === "q") { this.q = value; this.page = 0; this.redraw(); const i = $('[data-edf="q"]'); i?.focus(); i?.setSelectionRange?.(value.length, value.length); return; }
    if (key === "project") { Edit.project.name = value.trim() || Edit.project.name; return Edit.changed(); }
    if (key === "speed") { Edit.project.speed = Math.max(3, Math.min(300, +value || 18)); return Edit.changed(); }
    if (key === "start") return this.shiftTrip(el.dataset.trip, value);
    if (key === "addstop") return value && this.setStops([...this.variant().stops, value]);
    if (key === "cell") return this.rawChange((t) => { const r = t.head.map((_, i) => t.rows[+el.dataset.i][i] ?? ""); r[+el.dataset.c] = value; t.rows[+el.dataset.i] = r; });
    if (kind === "route") return Edit.change(["routes.txt"], () => Edit.update("routes.txt", Edit.where("routes.txt", "route_id", this.route), { [field]: field.includes("color") ? value.slice(1).toUpperCase() : value }));
    if (kind === "stop") {
      if ((field === "stop_lat" || field === "stop_lon") && !(Math.abs(+value) <= (field === "stop_lat" ? 90 : 180) && value.trim())) return this.redraw();
      return Edit.change(["stops.txt"], () => Edit.update("stops.txt", Edit.where("stops.txt", "stop_id", this.stop), { [field]: value }));
    }
    if (kind === "agency") { const row = Edit.rows("agency.txt")[+el.dataset.i]; return Edit.change(["agency.txt"], () => Edit.update("agency.txt", (r) => r === row, { [field]: value })); }
    if (kind === "day" || kind === "cal") {
      const id = this.service, v = kind === "cal" ? value.replaceAll("-", "") : value;
      return Edit.change(["calendar.txt"], () => {
        if (!Edit.find("calendar.txt", "service_id", id)) Edit.add("calendar.txt", { service_id: id, ...Object.fromEntries(WEEK.map((d) => [d, 0])) });
        Edit.update("calendar.txt", Edit.where("calendar.txt", "service_id", id), { [field]: v });
      });
    }
  },
};
Edit.onChange = () => Editor.onChange();
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-ed]");
  if (el && !el.disabled) Editor.click(el.dataset.ed);
});
document.addEventListener("change", (e) => e.target.dataset.edf && Edit.project && Editor.input(e.target));
document.addEventListener("keydown", (e) => {
  if (S.view !== "edit" || !Edit.project || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || $("#dialog").open) return;
  if (e.key === "Escape") Editor.select({ tool: "select" });
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === "z") { e.preventDefault(); e.shiftKey ? Edit.redo() : Edit.undo(); }
  if (k === "y") { e.preventDefault(); Edit.redo(); }
});
