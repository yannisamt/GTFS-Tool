/* Vue « Calendrier » : année (carte de chaleur) ou mois. */
"use strict";
const Calendar = {
  mode: "month", cursor: 0,
  name(options, month, day = 1) {
    const s = new Date(Date.UTC(2024, month, day)).toLocaleDateString(I18n.locale(), { ...options, timeZone: "UTC" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  },
  move(dir) {
    const o = dObj(this.cursor || S.date);
    o.setUTCDate(1);
    if (this.mode === "month") o.setUTCMonth(o.getUTCMonth() + dir);
    else o.setUTCFullYear(o.getUTCFullYear() + dir);
    this.cursor = dInt(o);
    renderView();
  },
  grid(year, month, big, max) {
    const first = year * 10000 + (month + 1) * 100 + 1;
    const lead = (dObj(first).getUTCDay() + 6) % 7;
    const len = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    let h = `<div class="cal ${big ? "big" : ""}">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<div class="dow">${this.name({ weekday: "narrow" }, 0, d)}</div>`).join("")}${"<div></div>".repeat(lead)}`;
    for (let k = 0; k < len; k++) {
      const d = first + k, inRange = d >= F.minDate && d <= F.maxDate, v = inRange ? F.days.get(d) ?? countOn(d) : 0;
      const exc = F.services.some((s) => s.addSet.has(d) || s.delSet.has(d));
      const level = inRange && v ? 0.15 + 0.75 * (v / max) : 0;
      h += `<button class="day ${d === S.date ? "sel" : ""} ${d === nowInFeed().date ? "today" : ""} ${inRange ? "" : "out"}" data-day="${d}" style="--l:${level.toFixed(2)}" title="${dFr(d)} : ${T("courses : {n}", { n: nf(v) })}${exc ? " (" + T("exceptions") + ")" : ""}"><span>${k + 1}${exc ? "<sup>*</sup>" : ""}</span>${big ? `<small>${inRange ? nf(v) + " " + T("courses|col") : ""}</small>` : ""}</button>`;
    }
    return h + "</div>";
  },
  render(el) {
    if (!F) return (el.innerHTML = emptyView());
    this.cursor ||= S.date;
    const year = Math.floor(this.cursor / 10000), month = (Math.floor(this.cursor / 100) % 100) - 1;
    const max = Math.max(1, ...F.days.values());
    const main = this.mode === "month"
      ? `<h2>${this.name({ month: "long" }, month)} ${year}</h2>${this.grid(year, month, true, max)}`
      : `<h2>${year}</h2><div class="year">${[...Array(12).keys()].map((m) => `<div><h4>${this.name({ month: "long" }, m)}</h4>${this.grid(year, m, false, max)}</div>`).join("")}</div>`;
    const on = activeServices(S.date), wd = (dObj(S.date).getUTCDay() + 6) % 7;
    const active = F.services.map((s, i) => [s, i]).filter(([, i]) => on[i]);
    const removed = F.services.filter((s) => s.delSet.has(S.date));
    const perRoute = new Map();
    for (const i of runsOn(S.date)) { const r = F.trips[F.runT[i]].route; perRoute.set(r, (perRoute.get(r) || 0) + 1); }
    el.innerHTML = `<div class="split"><div class="scrollbox pad">${main}<p class="mut">${T("Intensité = nombre de courses. * = exception (calendar_dates).")} ${T("Couverture")} : ${dFr(F.minDate)} → ${dFr(F.maxDate)}.</p></div>
    <div class="scrollbox side pad"><h3>${dFr(S.date)}</h3><p>${T("courses : {n}", { n: `<b>${nf(runsOn(S.date).length)}</b>` })} · ${T("services actifs : {n}", { n: `<b>${active.length}</b>` })}</p>
      <button data-goto="map">${T("Voir sur la carte")}</button> <button data-goto="timeline">${T("Timeline")}</button>
      <h4>${T("Services actifs")}</h4><table>${active.map(([s, i]) => `<tr><td>${esc(s.id)}</td><td class="mut">${s.addSet.has(S.date) ? T("ajouté (exception)") : s.days?.[wd] ? T("régulier") : ""}</td><td>${nf(F.perSvc[i])}</td></tr>`).join("") || `<tr><td>${T("Aucun")}</td></tr>`}</table>
      ${removed.length ? `<h4>${T("Services retirés ce jour")}</h4><p>${removed.map((s) => esc(s.id)).join(", ")}</p>` : ""}
      <h4>${T("Courses par ligne")}</h4><table>${[...perRoute].sort((a, b) => b[1] - a[1]).map(([r, n]) => `<tr class="click" data-go="route:${r}"><td>${badge(F.routes[r])}</td><td>${nf(n)}</td></tr>`).join("")}</table></div></div>`;
  },
};
