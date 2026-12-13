/* Import / export en formats de base de données : SQL, SQLite, JSON statique, XML, XLSX, Access (lecture).
   Modèle commun : { nom: { head: [colonnes], rows: [[valeurs texte]] } }, sans le « .txt ». */
"use strict";
const DB = {
  EXPORTS: [["json", "JSON", "code"], ["sql", "SQL", "database"], ["sqlite", "SQLite", "storage"], ["xml", "XML", "code"], ["xlsx", "Excel", "table"]],
  EXTS: ["sql", "sqlite", "sqlite3", "db", "json", "xml", "xlsx", "mdb", "accdb"],
  baseName: (n) => n.replace(/\.(zip|sql|sqlite3?|db|json|xml|xlsx|mdb|accdb)$/i, ""),

  loaded: {},
  script(src) {
    return (this.loaded[src] ||= new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.src = src; s.onload = ok;
      s.onerror = () => { delete this.loaded[src]; s.remove(); ko(new Error(T("Module introuvable : {f}", { f: src }))); };
      document.head.append(s);
    }));
  },
  async sqlite(bytes) {
    await this.script("vendor/sql.js");
    this.SQL ||= await initSqlJs();
    return new this.SQL.Database(bytes);
  },

  /* ---------- lecture des flux chargés ---------- */
  async sources() {
    const list = F ? F.feeds.map((f) => ({ name: f.name, blob: f.blob, texts: f.texts })) : [];
    if (!list.length && Edit.project) list.push({ name: Edit.project.name, texts: Edit.texts() });
    return list;
  },
  async read(src) {
    const blob = src.blob || (await runWorker({ build: Object.entries(src.texts) })).blob;
    const { tables } = await runWorker({ raw: blob }, (m) => busy(TM(m)));
    const out = {};
    for (const [file, t] of Object.entries(tables)) {
      if (!t.head.length) continue;
      const seen = new Set();
      const head = t.head.map((h, i) => { let n = h || "col" + (i + 1); while (seen.has(n.toLowerCase())) n += "_2"; seen.add(n.toLowerCase()); return n; });
      out[file.replace(/\.txt$/, "")] = { head, rows: t.rows.map((r) => head.map((_, i) => r[i] ?? "")) };
    }
    return out;
  },

  /* ---------- exports ---------- */
  async export(kind) {
    const list = await this.sources();
    if (!list.length) return toast(T("Aucun flux actif."), true);
    try {
      for (const src of list) {
        busy(T("Préparation de l'export…"));
        const tables = await this.read(src);
        await new Promise((r) => setTimeout(r, 30));
        const ext = { json: "json", sql: "sql", sqlite: "sqlite", xml: "xml", xlsx: "xlsx" }[kind];
        download(this.baseName(src.name) + "." + ext, await this.writers[kind].call(this, tables));
      }
    } catch (e) { toast(T("Export impossible : {m}", { m: TM(e.message) }), true); }
    finally { busy(""); }
  },
  writers: {
    json(tables) {
      const parts = ['{"format":"gtfs-json","version":1,"tables":{'];
      Object.entries(tables).forEach(([name, t], i) => {
        parts.push((i ? "," : "") + "\n" + JSON.stringify(name) + ":[");
        t.rows.forEach((r, k) => parts.push((k ? ",\n" : "\n") + JSON.stringify(Object.fromEntries(t.head.map((h, c) => [h, r[c]])))));
        parts.push("\n]");
      });
      parts.push("\n}}\n");
      return new Blob(parts, { type: "application/json" });
    },
    sql(tables) {
      const id = (s) => '"' + s.replace(/"/g, '""') + '"', str = (s) => "'" + s.replace(/'/g, "''") + "'";
      const parts = ["-- GTFS Tool\nBEGIN;\n"];
      for (const [name, t] of Object.entries(tables)) {
        parts.push(`\nDROP TABLE IF EXISTS ${id(name)};\nCREATE TABLE ${id(name)} (\n  ${t.head.map((h) => id(h) + " TEXT").join(",\n  ")}\n);\n`);
        for (let i = 0; i < t.rows.length; i += 200)
          parts.push(`INSERT INTO ${id(name)} VALUES\n${t.rows.slice(i, i + 200).map((r) => "(" + r.map(str).join(",") + ")").join(",\n")};\n`);
      }
      parts.push("\nCOMMIT;\n");
      return new Blob(parts, { type: "application/sql" });
    },
    async sqlite(tables) {
      const db = await this.sqlite(), id = (s) => '"' + s.replace(/"/g, '""') + '"';
      db.run("BEGIN");
      for (const [name, t] of Object.entries(tables)) {
        db.run(`CREATE TABLE ${id(name)} (${t.head.map((h) => id(h) + " TEXT").join(",")})`);
        const st = db.prepare(`INSERT INTO ${id(name)} VALUES (${t.head.map(() => "?").join(",")})`);
        for (const r of t.rows) st.run(r);
        st.free();
      }
      db.run("COMMIT");
      const bytes = db.export();
      db.close();
      return new Blob([bytes], { type: "application/vnd.sqlite3" });
    },
    /* structure « dataroot » : celle que Microsoft Access importe et exporte */
    xml(tables) {
      const parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<dataroot generator="GTFS Tool">\n'];
      for (const [name, t] of Object.entries(tables)) {
        const tag = xmlName(name), cols = t.head.map(xmlName);
        for (const r of t.rows) parts.push(`<${tag}>${cols.map((c, i) => (r[i] === "" ? `<${c}/>` : `<${c}>${xmlText(r[i])}</${c}>`)).join("")}</${tag}>\n`);
      }
      parts.push("</dataroot>\n");
      return new Blob(parts, { type: "application/xml" });
    },
    async xlsx(tables) {
      const entries = Object.entries(tables), head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
      const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
      const files = entries.map(([name, t], n) => {
        if (t.rows.length >= 1048576) throw new Error(T("La table {t} dépasse la limite d'Excel (1 048 576 lignes) : choisissez SQL ou SQLite.", { t: name }));
        /* nombres écrits comme tels seulement si leur texte est conservé à l'identique */
        const textCol = t.head.map((h) => /(^id|_id|_code|_name|_station|_number)$/.test(h));
        const cell = (v, i) => (v === "" ? "<c/>" : !textCol[i] && /^-?\d{1,15}(\.\d+)?$/.test(v) && String(+v) === v ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`);
        const parts = [head + `<worksheet xmlns="${main}"><sheetData>`, `<row>${t.head.map((h) => `<c t="inlineStr"><is><t>${xmlText(h)}</t></is></c>`).join("")}</row>`];
        for (const r of t.rows) parts.push(`<row>${r.map(cell).join("")}</row>`);
        parts.push("</sheetData></worksheet>");
        return [`xl/worksheets/sheet${n + 1}.xml`, new Blob(parts)];
      });
      const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
      files.unshift(
        ["[Content_Types].xml", head + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/>${entries.map((_, n) => `<Override PartName="/xl/worksheets/sheet${n + 1}.xml" ContentType="${type}worksheet+xml"/>`).join("")}</Types>`],
        ["_rels/.rels", head + `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ["xl/workbook.xml", head + `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${entries.map(([name], n) => `<sheet name="${xmlText(name.slice(0, 31))}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join("")}</sheets></workbook>`],
        ["xl/_rels/workbook.xml.rels", head + `<Relationships xmlns="${pkg}">${entries.map((_, n) => `<Relationship Id="rId${n + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join("")}</Relationships>`],
      );
      const { blob } = await runWorker({ build: files });
      return new Blob([blob], { type: type + "sheet" });
    },
  },

  /* ---------- imports ---------- */
  async importFile(file) {
    const ext = file.name.split(".").pop().toLowerCase();
    try {
      busy(T("Lecture de {name}…", { name: file.name }));
      const kind = ext === "accdb" ? "mdb" : ext === "db" || ext === "sqlite3" ? "sqlite" : ext;
      const tables = await this.readers[kind].call(this, file);
      await this.load(file.name, tables);
    } catch (e) { toast(`${file.name} : ${TM(e.message)}`, true); busy(""); }
  },
  /* tables lues -> ZIP GTFS -> chargement normal */
  async load(name, tables) {
    const quote = (v) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
    const files = [];
    for (const [raw, t] of Object.entries(tables)) {
      const n = raw.toLowerCase().replace(/\.txt$|_txt$/, "");
      if (!/^[a-z0-9_]+$/.test(n) || !t.head.length) continue;
      const parts = [t.head.map((h) => quote(String(h).trim().toLowerCase())).join(",") + "\n"];
      for (let i = 0; i < t.rows.length; i += 20000) parts.push(t.rows.slice(i, i + 20000).map((r) => r.map(quote).join(",")).join("\n") + "\n");
      files.push([n + ".txt", new Blob(parts)]);
    }
    const missing = ["stops", "routes", "trips", "stop_times"].filter((n) => !files.some(([f]) => f === n + ".txt"));
    if (missing.length) throw new Error(T("Tables GTFS absentes : {t}", { t: missing.join(", ") }));
    const { blob } = await runWorker({ build: files });
    await addFeed({ blob, name });
  },
  readers: {
    async sql(file) {
      const db = await this.sqlite();
      try { db.exec((await file.text()).replace(/^﻿/, "")); }
      catch (e) { throw new Error(T("SQL non compris (syntaxe SQLite attendue) : {m}", { m: e.message })); }
      return dumpSqlite(db);
    },
    async sqlite(file) {
      return dumpSqlite(await this.sqlite(new Uint8Array(await file.arrayBuffer())));
    },
    async json(file) {
      const tables = jsonTables(JSON.parse(await file.text()));
      if (!tables) throw new Error(T("JSON sans tables GTFS"));
      return tables;
    },
    async xml(file) {
      const doc = new DOMParser().parseFromString(await file.text(), "application/xml");
      if (doc.querySelector("parsererror")) throw new Error(T("XML invalide"));
      const groups = new Map(), kids = (el) => [...el.children];
      const add = (name, el) => {
        const rec = new Map();
        for (const a of el.attributes) if (!a.name.startsWith("xmlns")) rec.set(a.localName, a.value);
        for (const c of el.children) rec.set(xmlUnname(c.localName), c.textContent);
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(rec);
      };
      for (const el of doc.documentElement.children) {
        if (el.prefix === "xsd" || el.prefix === "xs") continue;
        const name = xmlUnname(el.getAttribute("name") || el.localName);
        /* <stops><row>…</row></stops> ou un élément par enregistrement (Access) */
        const wrapper = el.children.length && kids(el).every((c) => c.children.length || (!c.textContent && c.attributes.length));
        if (wrapper) for (const row of el.children) add(name, row);
        else add(name, el);
      }
      return Object.fromEntries([...groups].map(([n, recs]) => [n, fromRecords(recs)]));
    },
    async xlsx(file) {
      const { entries } = await runWorker({ unzip: file });
      const map = new Map(entries);
      const xml = async (p) => (map.has(p) ? new DOMParser().parseFromString(await map.get(p).text(), "application/xml") : null);
      const all = (node, tag) => [...node.getElementsByTagNameNS("*", tag)];
      const book = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels");
      if (!book || !rels) throw new Error(T("Classeur Excel invalide"));
      const target = new Map(all(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
      const text = (el) => all(el, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("");
      const sst = await xml("xl/sharedStrings.xml"), shared = sst ? all(sst, "si").map(text) : [];
      const tables = {};
      for (const sheet of all(book, "sheet")) {
        const t = target.get(sheet.getAttribute("r:id")) || "";
        const doc = await xml(t.startsWith("/") ? t.slice(1) : "xl/" + t);
        if (!doc) continue;
        const rows = all(doc, "row").map((row) => {
          const out = []; let next = 0;
          for (const c of all(row, "c")) {
            const ref = c.getAttribute("r");
            const col = ref ? [...ref.match(/^[A-Z]+/)[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
            next = col + 1;
            const type = c.getAttribute("t"), v = all(c, "v")[0]?.textContent ?? "";
            out[col] = type === "s" ? shared[+v] : type === "inlineStr" ? text(c) : type === "str" || type === "b" || !v ? v : String(+(+v).toPrecision(15));
          }
          return Array.from(out, (v) => v ?? "");
        }).filter((r) => r.some((v) => v !== ""));
        if (!rows.length) continue;
        const [head, ...body] = rows;
        /* Excel transforme volontiers les heures et les dates en nombres */
        const fix = head.map((h) => (/^(arrival_time|departure_time|start_time|end_time)$/.test(h) ? (v) => (/^\d*\.\d+$|^[01]$/.test(v) ? dbTime(Math.round(+v * 86400)) : v)
          : /^(date|start_date|end_date|feed_start_date|feed_end_date)$/.test(h) ? (v) => (/^\d{5}$/.test(v) ? dbDate(new Date(Date.UTC(1899, 11, 30) + +v * 864e5)) : v) : null));
        tables[sheet.getAttribute("name")] = { head, rows: body.map((r) => head.map((_, i) => (fix[i] ? fix[i](r[i] ?? "") : r[i] ?? ""))) };
      }
      return tables;
    },
    async mdb(file) {
      await this.script("vendor/mdb-reader.js");
      let reader;
      try { reader = MdbReader.open(await file.arrayBuffer()); }
      catch (e) { throw new Error(T("Base Access illisible (mot de passe ou format non pris en charge) : {m}", { m: e.message })); }
      const tables = {};
      for (const name of reader.getTableNames()) {
        const table = reader.getTable(name), head = table.getColumnNames();
        const value = (v, col) => {
          if (v === null || v === undefined) return "";
          if (v instanceof Date) return /date/i.test(col) ? dbDate(v) : dbTime((v.getTime() - Date.UTC(1899, 11, 30)) / 1000 % 86400);
          if (typeof v === "boolean") return v ? "1" : "0";
          if (typeof v === "number") return String(+v.toPrecision(15));
          return typeof v === "object" ? "" : String(v);
        };
        tables[name] = { head, rows: table.getData().map((r) => head.map((h) => value(r[h], h))) };
      }
      return tables;
    },
  },
};

const dbTime = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.round(s % 60)].map((n) => String(n).padStart(2, "0")).join(":");
const dbDate = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
/* caractères interdits en XML 1.0 retirés, retour chariot préservé */
const xmlText = (s) => String(s).replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, "").replace(/[&<>"\r]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\r": "&#13;" }[c]));
/* noms d'éléments à la manière d'Access : espace -> _x0020_ */
const xmlName = (s) => s.replace(/[^A-Za-z0-9_.\-À-ÖØ-öø-˿]|^[^A-Za-z_À-ÖØ-öø-˿]|_(?=x[0-9A-Fa-f]{4}_)/g, (c) => "_x" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "_");
const xmlUnname = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

function dumpSqlite(db) {
  const id = (s) => '"' + s.replace(/"/g, '""') + '"', tables = {};
  try {
    const names = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")[0]?.values.map((v) => v[0]) || [];
    for (const name of names) {
      const st = db.prepare("SELECT * FROM " + id(name)), head = st.getColumnNames(), rows = [];
      while (st.step()) rows.push(st.get().map((v) => (v === null || v instanceof Uint8Array ? "" : String(v))));
      st.free();
      tables[name] = { head, rows };
    }
  } finally { db.close(); }
  return tables;
}
/* objets (colonnes éventuellement incomplètes) -> table */
function fromRecords(records) {
  const cols = new Set();
  for (const r of records) for (const k of r.keys()) cols.add(k);
  const head = [...cols];
  return { head, rows: records.map((r) => head.map((h) => String(r.get(h) ?? ""))) };
}
/* accepte {tables:{stops:[{…}]}}, {stops:[…]} ou {stops:{head,rows}} ; null si ce n'est pas une base GTFS */
function jsonTables(data) {
  const src = data?.tables || data;
  if (!src || typeof src !== "object" || !Object.keys(src).some((k) => /^stops(\.txt)?$/i.test(k))) return null;
  const text = (v) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  const out = {};
  for (const [name, t] of Object.entries(src)) {
    if (Array.isArray(t)) out[name] = fromRecords(t.map((o) => new Map(Object.entries(o).map(([k, v]) => [k, text(v)]))));
    else if (Array.isArray(t?.head) && Array.isArray(t.rows)) out[name] = { head: t.head, rows: t.rows.map((r) => r.map(text)) };
  }
  return out;
}
