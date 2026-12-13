# GTFS Tool

**A powerful, open-source, standalone workspace for public transport data.**

GTFS Tool is a feature-rich application designed to explore, visualize, create, edit, analyze and convert public transport data.

Originally conceived as a simple GTFS viewer, the project evolved into a comprehensive toolkit combining interactive visualization, data editing, real-time monitoring, multiple import/export formats and much more.

The goal is simple: provide a powerful, versatile and accessible environment for anyone interested in working with public transport data.

## 🖥️ A complete desktop-style workspace

GTFS Tool features a ribbon-based interface inspired by classic Microsoft Office applications and the Metro UI design philosophy.

Rather than hiding functionality behind layers of menus, the ribbon organizes tools into dedicated tabs and functional groups.

This approach provides:
- Clearly organized tools and commands.
- Quick access to frequently used features.
- Dedicated workspaces for different tasks.
- A consistent interface across the application.
- A high-density, productivity-oriented user experience.

The interface is deliberately designed to feel like a full-featured desktop productivity application rather than a conventional minimalist web dashboard.

## 🏠 Local-first architecture

GTFS Tool is a standalone client-side application.

**There is no GTFS Tool server infrastructure running in the background.**

Unlike client-server platforms, GTFS Tool does not rely on a central server to prepare, host or distribute transport feeds.

Instead, each user manages their own data sources and works directly with them.

This means:
- Users configure their own GTFS feed URLs.
- Users configure their own GTFS-RT endpoints.
- Local GTFS archives can be imported and explored.
- Data can be created and edited locally.
- Each user maintains their own collection of data sources.
- No central GTFS Tool database or feed catalogue is required.

External services and data providers may still require their own servers, but GTFS Tool itself does not operate a central backend.

**Your data sources, your workspace, your environment.**

## 🗺️ Interactive visualization

Explore public transport networks through an interactive map and visualize scheduled and real-time transport information.

The application provides tools for exploring transport networks, stops, routes, trips and vehicle movements.

## ✏️ Integrated GTFS editor

GTFS Tool is not limited to reading existing datasets.

Its integrated editing environment allows users to create and modify their own GTFS datasets.

This makes it useful both for exploring existing transport networks and for producing custom datasets.

## 📡 Real-time data

GTFS Tool also supports GTFS Realtime (GTFS-RT), allowing users to work with real-time transport information through externally configured feeds.

## 🔄 Import and export

The application supports multiple data formats, making it possible to move information between GTFS Tool and other software or workflows.

Available formats and data interfaces include:
- GTFS
- GTFS Realtime
- SQL
- SQLite
- KML
- XML
- Additional supported formats and export options.

## 🧰 A comprehensive toolkit

Beyond basic visualization, GTFS Tool brings together multiple specialized tools in one application.

Its ribbon interface provides dedicated areas for different workflows, including:

- Map visualization.
- Journey planning.
- GTFS editing.
- Data management.
- Calendar exploration.
- Timeline visualization.
- Real-time monitoring.
- Feed health and data inspection.

The objective is to avoid having to switch between several independent applications to perform common public transport data tasks.

## 🌍 Open source and community-driven

GTFS Tool is an open-source project.

Users are free to explore its implementation, adapt the interface, extend its functionality and develop their own modifications according to the project's license.

Whether you simply want to visualize a transport network or build and manipulate your own GTFS datasets, GTFS Tool aims to provide a flexible foundation for your work.

---

**Built for public transport data enthusiasts, GTFS developers, mapping enthusiasts and anyone who enjoys exploring the world of public transportation.**

## Lancer

- **Simple** : ouvrir `index.html` (connexion requise pour la carte).
- **Avec proxy CORS et cookies** : `python3 proxy/server.py` puis http://localhost:8000 (le proxy est détecté automatiquement).
- **Proxy avec `index.html` ouvert par double-clic** : ajouter `--allow-file-origin`, puis saisir `http://localhost:8000/proxy?url={url}` dans « Proxy CORS ».
- **En ligne** : déposer le dossier sur un hébergement statique ; pour un proxy, voir `proxy/cloudflare-worker.js`.

Les URL en `http://` ne sont pas accessibles depuis une page `https://` sans proxy.

## Organisation

| Fichier | Rôle |
|---|---|
| js/worker.js | lecture ZIP/CSV, indexation, export GTFS filtré |
| js/data.js | fusion des flux, calendrier, véhicules, passages |
| js/realtime.js | décodeur GTFS-RT, retards, alertes |
| js/map.js, inspector.js | carte et fiches |
| js/view-*.js, health.js | accueil, tableaux, calendrier, timeline, santé |
| js/storage.js, io.js | mémorisation (IndexedDB, localStorage, cookies), imports, exports |
| js/planner.js, view-planner.js | calculateur d'itinéraire (RAPTOR) |
| js/view-file.js | volet Fichier |
| js/edit-model.js, view-editor.js | édition et création de GTFS, projets enregistrés dans IndexedDB |
| js/routing.js | tracés suivant les routes OSM (bus / voiture) |
| icons/, js/icons.js | Fluent System Icons (Microsoft, MIT) |
| js/ribbon.js, app.js | ruban et événements |
| js/i18n.js | langues de l'interface : anglais (défaut), français, espagnol, allemand, italien, portugais |

## Édition

Onglet « Édition » : nouveau GTFS ou copie modifiable d'un flux chargé. Chaque modification est enregistrée dans le navigateur (IndexedDB), même si aucun autre stockage n'est activé. « Fichier > Enregistrer en GTFS » produit le ZIP.

Suivi des routes : serveur Valhalla public (profils `bus` / `auto`), ou calcul local à partir des données Overpass. Adresses modifiables dans « Routage » ; les serveurs publics sont à utiliser modérément.

## Bases de données
Onglet Fichier (et ruban Carte) : export de toutes les tables en SQL, SQLite, JSON statique, XML (structure `dataroot`, celle de Microsoft Access) ou Excel (.xlsx), et réimport de ces mêmes formats.

- Access (`.mdb`, `.accdb`) : **import seulement** (aucune bibliothèque JavaScript ne sait écrire ce format). Pour aller vers Access, exportez en XML puis « Données externes > Fichier XML ». Cet import n'a pas été testé sur un vrai fichier Access.
- Import SQL : le script est exécuté par SQLite ; un dump MySQL ou SQL Server peut nécessiter des retouches.
- Excel : 1 048 576 lignes maximum par table.
- Les fichiers non tabulaires d'un GTFS (ex. `locations.geojson`) ne sont pas inclus.
- Bibliothèques embarquées dans `vendor/` (licences jointes), chargées à la demande : sql.js, mdb-reader.

## Limites

- Le calcul local ignore les interdictions de tourner.
- L'historique d'annulation n'est pas conservé après fermeture de la page.

- Les véhicules théoriques sont calculés à partir des horaires, ce ne sont pas des positions réelles.
- Avec plusieurs flux actifs, l'horloge suit le fuseau du premier.
- Itinéraires : marche estimée à vol d'oiseau (+25 %), sans réseau piéton ; tarifs et correspondances propres à une ligne (transfers.txt) non pris en compte.
- « Feed Health » ne remplace pas le validateur officiel MobilityData.
