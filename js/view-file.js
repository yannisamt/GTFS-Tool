/* Volet « Fichier » : ajouter, importer, exporter, réglages, à côté de la carte. */
"use strict";
const FilePanel = {
  render(el) {
    const item = (attrs, icon, label, hint = "") => `<button class="item" ${attrs}>${ic(icon)}<span>${T(label)}${hint ? `<small>${T(hint)}</small>` : ""}</span></button>`;
    const section = (title, items) => `<h3>${T(title)}</h3>${items.join("")}`;
    el.innerHTML = `<div class="side-head"><b>${T("Fichier")}</b><button data-tab="file" title="${T("Fermer")}">${ic("dismiss")}</button></div><div class="side-body">
    ${section("Ajouter des données", [
      item('data-act="open"', "folder_open", "Ouvrir des GTFS", "Un ou plusieurs fichiers .zip"),
      item('data-act="url"', "globe", "Depuis une URL", "http(s), avec proxy si nécessaire"),
      item('data-goto="home"', "home", "Catalogue et démo"),
    ])}
    ${section("Enregistrer", [
      item('data-ed="save"', "save", "Enregistrer en GTFS", Edit.project ? "Projet en cours d'édition" : "Flux actifs (.zip)"),
    ])}
    ${section("Importer", [
      item('data-act="overlay"', "layer", "Couche GeoJSON / KML"),
      item('data-act="pb"', "live", "GTFS-Realtime .pb"),
      item('data-act="project"', "document", "Projet .json"),
      item('data-act="dbimport"', "database", "Base de données", "SQL, SQLite, JSON, XML, Excel, Access"),
      ...(S.overlays.length ? [item('data-act="clearOverlays"', "broom", "Retirer les couches", T("Couches chargées : {n}", { n: S.overlays.length }))] : []),
    ])}
    ${section("Exporter la géométrie", [
      item('data-export="geojson"', "map", "GeoJSON réseau", "Lignes et arrêts affichés"),
      item('data-export="geojson-lines"', "branch_fork", "GeoJSON lignes"),
      item('data-export="geojson-stops"', "location", "GeoJSON arrêts"),
      item('data-export="geojson-veh"', "vehicle_bus", "GeoJSON véhicules", "À l'heure affichée"),
      item('data-export="kml"', "code", "KML"),
      item('data-export="gpx"', "arrow_routing", "GPX"),
      item('data-export="png"', "image", "Image PNG de la carte"),
    ])}
    ${section("Exporter les données", [
      item('data-export="csv-routes"', "table", "CSV lignes"),
      item('data-export="csv-stops"', "table", "CSV arrêts"),
      item('data-export="csv-trips"', "table", "CSV voyages"),
      item('data-export="csv-calendar"', "calendar_ltr", "CSV calendrier"),
      item('data-export="health"', "heart_pulse", "Rapport Feed Health"),
      item('data-export="rt"', "live", "Temps réel JSON"),
      item('data-export="gtfs"', "arrow_download", "GTFS d'origine"),
      item('data-export="gtfs-filtered"', "filter", "GTFS filtré", "Lignes affichées uniquement"),
      item('data-export="project"', "save", "Projet .json", "Réglages et URL"),
    ])}
    ${section("Exporter en base de données", [
      item('data-export="db-sql"', "database", "SQL", "Script PostgreSQL / SQLite"),
      item('data-export="db-sqlite"', "storage", "SQLite", "Base .sqlite"),
      item('data-export="db-json"', "code", "JSON statique", "Toutes les tables"),
      item('data-export="db-xml"', "code", "XML", "Compatible Microsoft Access"),
      item('data-export="db-xlsx"', "table", "Excel", "Une feuille par table (.xlsx)"),
    ])}
    ${section("Réglages", [
      item('data-act="storage"', "storage", "Stockage", Store.label()),
      item('data-act="proxy"', "shield", "Proxy CORS"),
      item('data-act="theme"', "dark_theme", "Thème clair / sombre"),
      item('data-act="color"', "color", "Couleur du thème"),
      item('data-act="about"', "question_circle", "À propos"),
    ])}
    <h3>${T("Langue")}</h3><div class="pad-s">${languageSelect()}</div></div>`;
  },
};
