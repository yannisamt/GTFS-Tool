# GTFS Tool

Visualiseur GTFS statique et GTFS-Realtime, 100 % côté client (HTML/CSS/JavaScript, sans build).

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
