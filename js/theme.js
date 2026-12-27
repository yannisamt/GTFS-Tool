/* Couleur d'accent de l'application (en plus du mode clair / sombre). */
"use strict";
const Theme = {
  DEFAULT: "#006d60",
  PRESETS: [["Sarcelle", "#006d60"], ["Bleu", "#0078d7"], ["Cyan", "#007c92"], ["Turquoise", "#008272"], ["Vert", "#107c10"], ["Olive", "#5d6b00"], ["Orange", "#c74a00"], ["Rouge", "#c50f1f"], ["Cramoisi", "#a4004f"], ["Magenta", "#b4009e"], ["Violet", "#5c2d91"], ["Indigo", "#3f3fbf"], ["Acier", "#4a5459"]],
  valid: (c) => /^#[0-9a-f]{6}$/i.test(c || ""),
  contrastWithWhite(c) {
    const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
  },
  /* les teintes trop claires sont assombries pour que le texte blanc reste lisible */
  readable(c) {
    while (this.contrastWithWhite(c) < 4) c = "#" + [1, 3, 5].map((i) => Math.floor(parseInt(c.slice(i, i + 2), 16) * 0.93).toString(16).padStart(2, "0")).join("");
    return c;
  },
  accent() { return this.readable(this.valid(Store.settings.accent) ? Store.settings.accent : this.DEFAULT); },
  apply() {
    const c = this.accent();
    document.documentElement.style.setProperty("--acc", c);
    if (map?.getLayer("j-walk")) map.setPaintProperty("j-walk", "line-color", c);
    drawJourney();
  },
  set(color) {
    if (!this.valid(color)) return;
    Store.settings.accent = color.toLowerCase();
    this.apply();
    Store.save();
  },
  dialog() {
    const current = Store.settings.accent || this.DEFAULT;
    const d = openDialog(`<h2>${T("Couleur du thème")}</h2>
      <div class="swatches">${this.PRESETS.map(([n, c]) => `<button type="button" data-color="${c}" style="background:${c}" title="${T(n)}" aria-label="${T(n)}" class="${c === current ? "on" : ""}">${c === current ? ic("checkmark_circle") : ""}</button>`).join("")}</div>
      <label class="row">${T("Couleur personnalisée")} <input type="color" id="accent" value="${esc(current)}"></label>
      <p class="mut">${T("Les teintes très claires sont assombries pour rester lisibles.")}${Store.active() ? "" : " " + T("Activez un stockage (Fichier > Stockage) pour conserver ce choix.")}</p>
      <div class="row"><button type="button" id="mode">${ic("dark_theme")} ${T("Basculer clair / sombre")}</button><button type="button" id="reset">${T("Couleur par défaut")}</button></div>`);
    d.onchange = null;
    $$("[data-color]", d).forEach((b) => (b.onclick = () => { this.set(b.dataset.color); this.dialog(); }));
    $("#accent", d).oninput = (e) => this.set(e.target.value);
    $("#reset", d).onclick = () => { this.set(this.DEFAULT); this.dialog(); };
    $("#mode", d).onclick = () => ACTIONS.theme();
  },
};
