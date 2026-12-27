"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n) => Math.round(n).toLocaleString(I18n.locale());
const APP_VERSION = "27.1.2";
const pad = (n) => String(n).padStart(2, "0");
const hm = (s) => { s = ((s % 86400) + 86400) % 86400; return pad(Math.floor(s / 3600)) + ":" + pad(Math.floor(s / 60) % 60); };
const hms = (s) => hm(s) + ":" + pad(Math.floor(((s % 60) + 60) % 60));
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

/* dates au format entier AAAAMMJJ */
const dObj = (d) => new Date(Date.UTC(Math.floor(d / 10000), (Math.floor(d / 100) % 100) - 1, d % 100));
const dInt = (o) => o.getUTCFullYear() * 10000 + (o.getUTCMonth() + 1) * 100 + o.getUTCDate();
const addDays = (d, n) => { const o = dObj(d); o.setUTCDate(o.getUTCDate() + n); return dInt(o); };
const dIso = (d) => { const s = String(d); return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6); };
const dFr = (d) => (d ? dObj(d).toLocaleDateString(I18n.locale(), { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");

function tzParts(epochMs, tz) {
  const opts = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };
  let f;
  try { f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz || undefined }); } catch { f = new Intl.DateTimeFormat("en-US", opts); }
  const p = Object.fromEntries(f.formatToParts(new Date(epochMs)).map((x) => [x.type, x.value]));
  return { date: +(p.year + p.month + p.day), time: +p.hour * 3600 + +p.minute * 60 + +p.second };
}
/* époque (s) correspondant à « midi moins 12 h » du jour de service, selon la spécification GTFS */
function serviceEpoch(date, tz) {
  const noonUtc = dObj(date).getTime() + 12 * 3600e3;
  const p = tzParts(noonUtc, tz);
  const offset = (dObj(p.date).getTime() + p.time * 1000 - noonUtc) / 1000;
  return noonUtc / 1000 - offset - 12 * 3600;
}

function download(name, data, type = "application/octet-stream") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function toCsv(head, rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=@\t\r]/.test(s) || /^[+-](?![\d.])/.test(s)) s = "'" + s;
    return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
function toast(msg, err) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.textContent = msg;
  $("#toasts").append(t);
  setTimeout(() => t.remove(), err ? 9000 : 4500);
}
function openDialog(html) {
  const d = $("#dialog");
  d.innerHTML = `<form method="dialog" class="dlg-close"><button aria-label="${T("Fermer")}">${ic("dismiss")}</button></form>${html}`;
  if (!d.open) d.showModal();
  return d;
}
