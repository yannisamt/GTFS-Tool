# GTFS Tool

**A powerful, open-source, standalone workspace for public transport data.**

GTFS Tool is a feature-rich application designed to explore, visualize, create, edit, analyze and convert public transport data.

Originally conceived as a simple GTFS viewer, the project evolved into a comprehensive toolkit combining interactive visualization, data editing, real-time monitoring, multiple import/export formats and much more.

The goal is simple: provide a powerful, versatile and accessible environment for anyone interested in working with public transport data.
![](/screenshots/MAP.png)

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

![](/screenshots/DATA.png)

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

![](/screenshots/EDIT.png)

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

  
## Getting Started

- **Simple**: open index.html (an internet connection is required for the map).
- **With CORS and cookie proxy**: run python3 proxy/server.py, then open [http://localhost:8000](http://localhost:8000) (the proxy is detected automatically).
- **Proxy with ****index.html**** opened via double-click**: add --allow-file-origin, then enter http://localhost:8000/proxy?url={url} in the "CORS Proxy" field.
- **Online**: upload the folder to a static hosting provider; for proxy setup, see proxy/cloudflare-worker.js.

http:// URLs cannot be accessed from an https:// page without a proxy.

## Project Structure

| File | Purpose |
| --- | --- |
| js/worker.js | ZIP/CSV reading, indexing, filtered GTFS export |
| js/data.js | Feed merging, calendars, vehicles, stop times |
| js/realtime.js | GTFS-RT decoder, delays, alerts |
| js/map.js, inspector.js | Map and detail panels |
| js/view-*.js, health.js | Home, tables, calendar, timeline, feed health |
| js/storage.js, io.js | Persistence (IndexedDB, localStorage, cookies), imports, exports |
| js/planner.js, view-planner.js | Journey planner (RAPTOR) |
| js/view-file.js | File pane |
| js/edit-model.js, view-editor.js | GTFS editing and creation, projects saved in IndexedDB |
| js/routing.js | Route geometry following OSM roads (bus / car) |
| icons/, js/icons.js | Fluent System Icons (Microsoft, MIT) |
| js/ribbon.js, app.js | Ribbon UI and event handling |
| js/i18n.js | Interface languages: English (default), French, Spanish, German, Italian, Portuguese |
