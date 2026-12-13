/* Mémorisation au choix : IndexedDB, localStorage et/ou cookies. */
"use strict";
const Store = {
  use: { idb: false, local: false, cookie: false },
  KEY: "gtfsx",
  settings: { basemap: "", theme: "", accent: "", lang: "", router: "", valhalla: "", overpass: "", proxy: "", proxyMode: "fallback", keepKeys: false },
  active() { return this.use.idb || this.use.local || this.use.cookie; },
  label() { return [this.use.idb && "IndexedDB", this.use.local && "localStorage", this.use.cookie && "cookies"].filter(Boolean).join(" + ") || T("aucun"); },

  readCookie() {
    const m = document.cookie.match(/(?:^|; )gtfsx=([^;]*)/);
    try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch { return null; }
  },
  /* état le plus récent parmi les trois stockages */
  async read() {
    const found = [this.readCookie()];
    try { found.push(JSON.parse(localStorage.getItem(this.KEY))); } catch { /* stockage bloqué */ }
    try { found.push(await this.db("meta", "readonly", (s) => s.get("state"))); } catch { /* IndexedDB indisponible */ }
    const state = found.filter(Boolean).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
    if (state && !state.use) {
      const old = ["local", "both"].includes(state.mode);
      state.use = { idb: old, local: old, cookie: ["cookies", "both"].includes(state.mode) };
    }
    return state || null;
  },
  snapshot(forCookie) {
    const sources = RT.sources.map((s) => ({ url: s.url, feedId: s.feedId, interval: s.interval, enabled: s.enabled, header: this.settings.keepKeys && !forCookie ? s.header : "" })).filter((s) => s.url);
    const feeds = FEEDS.filter((f) => f.url).map((f) => ({ url: f.url, name: f.name, enabled: f.enabled }));
    return { use: this.use, savedAt: Date.now(), settings: this.settings, rt: sources, feeds };
  },
  save() {
    try {
      if (this.use.local) localStorage.setItem(this.KEY, JSON.stringify(this.snapshot(false)));
      else localStorage.removeItem(this.KEY);
    } catch { toast(T("Stockage local indisponible ou plein."), true); }
    const state = this.use.idb ? this.snapshot(false) : null;
    this.db("meta", "readwrite", (s) => (state ? s.put(JSON.parse(JSON.stringify(state)), "state") : s.delete("state"))).catch(() => { if (state) toast(T("IndexedDB indisponible."), true); });
    document.cookie = "gtfsx=; Max-Age=0; path=/; SameSite=Strict";
    if (!this.use.cookie) return;
    const v = encodeURIComponent(JSON.stringify(this.snapshot(true)));
    if (v.length > 3800) return toast(T("Trop de données pour un cookie : utilisez IndexedDB."), true);
    document.cookie = `gtfsx=${v}; Max-Age=31536000; path=/; SameSite=Strict`;
    if (!this.readCookie()) toast(T("Les cookies ne sont pas disponibles ici (page ouverte en fichier local ?)."), true);
  },
  db(store, mode, fn) {
    return new Promise((res, rej) => {
      const o = indexedDB.open("gtfs-explorer-v2", 2);
      o.onupgradeneeded = () => {
        const names = o.result.objectStoreNames;
        if (!names.contains("feeds")) o.result.createObjectStore("feeds", { keyPath: "id" });
        if (!names.contains("meta")) o.result.createObjectStore("meta");
      };
      o.onerror = () => rej(o.error);
      o.onblocked = () => rej(new Error("base ouverte dans un autre onglet"));
      o.onsuccess = () => {
        const tx = o.result.transaction(store, mode), q = fn(tx.objectStore(store));
        tx.oncomplete = () => { o.result.close(); res(q?.result); };
        tx.onerror = tx.onabort = () => { o.result.close(); rej(tx.error); };
      };
    });
  },
  async putFeed(f) {
    if (!this.use.idb || !f.blob) return;
    try { await this.db("feeds", "readwrite", (s) => s.put({ id: f.id, name: f.name, url: f.url, blob: f.blob, enabled: f.enabled, added: f.added })); }
    catch { toast(T("« {name} » n'a pas pu être enregistré (quota du navigateur ?).", { name: f.name }), true); }
  },
  dropFeed(id) { return this.db("feeds", "readwrite", (s) => s.delete(id)).catch(() => {}); },
  savedFeeds() { return this.db("feeds", "readonly", (s) => s.getAll()).catch(() => []); },
  async setUse(key, on) {
    this.use[key] = on;
    if (key === "idb") {
      if (on) for (const f of FEEDS) await this.putFeed(f);
      else await this.db("feeds", "readwrite", (s) => s.clear()).catch(() => {});
    }
    this.save();
  },
  async wipe() {
    this.use = { idb: false, local: false, cookie: false };
    this.save();
    await this.db("feeds", "readwrite", (s) => s.clear()).catch(() => {});
  },
};
