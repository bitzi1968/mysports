/* dabei. – Ergebnisdienst, Schritt 1 (Tennis, Klipper THC)
   Liest data/saisons.json + data/saison/*.json (vom GitHub-Actions-Abruf erzeugt) und config/auswahl.json.
   Die Mannschaftsauswahl speichert Namen (z. B. "Herren 60"), damit sie für alle Saisons gilt. */
"use strict";

// GitHub-Projekt aus der Pages-Adresse ableiten (bitzi1968.github.io/mysports)
const REPO = (() => {
  const h = location.hostname, p = location.pathname.split("/").filter(Boolean);
  if (h.endsWith(".github.io")) return { owner: h.split(".")[0], name: p[0] || h };
  return { owner: "bitzi1968", name: "mysports" };
})();
const WORKFLOW = "abruf.yml";
const SPEICHER = { auswahl: "dabei.auswahl", token: "dabei.token", ansicht: "dabei.ansicht" };

const zustand = { daten: null, saisons: [], saison: null, auswahl: null, mehr: {}, ansicht: location.hash.slice(1) || "wochenende" };
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ------------------------------------------------------------ Daten laden

async function json(pfad) {
  const r = await fetch(`${pfad}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${pfad}: ${r.status}`);
  return r.json();
}

async function laden() {
  try {
    const v = await json("data/saisons.json");
    zustand.saisons = v.saisons || [];
    if (!zustand.saison || !zustand.saisons.some((x) => x.name === zustand.saison)) zustand.saison = v.aktuell;
    const eintrag = zustand.saisons.find((x) => x.name === zustand.saison);
    zustand.daten = await json(eintrag.datei);
  } catch (e) {
    zustand.daten = null;
  }
  if (!zustand.auswahl) {
    const lokal = localStorage.getItem(SPEICHER.auswahl);
    let liste = [];
    if (lokal) liste = JSON.parse(lokal);
    else { try { liste = (await json("config/auswahl.json")).mannschaften || []; } catch {} }
    // Umstellung: früher wurden nuLiga-Team-IDs gespeichert, jetzt Namen
    if (liste.some((x) => /^\d+$/.test(x)) && zustand.daten) {
      liste = liste.map((x) => (/^\d+$/.test(x) ? zustand.daten.mannschaften.find((m) => m.id === x)?.name : x)).filter(Boolean);
      localStorage.setItem(SPEICHER.auswahl, JSON.stringify(liste));
    }
    zustand.auswahl = new Set(liste);
  }
  saisonAuswahl();
  zeigen();
}

function saisonAuswahl() {
  const sel = $("#saison");
  sel.innerHTML = zustand.saisons.map((x) => `<option value="${esc(x.name)}" ${x.name === zustand.saison ? "selected" : ""}>${esc(x.name)}${x.aktuell ? " (aktuell)" : ""}</option>`).join("");
  sel.hidden = !zustand.saisons.length;
}

const istAktuell = () => !!zustand.daten?.aktuell;

// ------------------------------------------------------------ Hilfen

const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WT_LANG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MON = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];

function tagDatum(iso) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
function isoTag(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function heute() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function kurzDatum(iso) { const d = tagDatum(iso); return `${WT[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`; }
function langDatum(iso) {
  const d = tagDatum(iso), h = heute(), diff = Math.round((d - h) / 864e5);
  const rel = diff === 0 ? "Heute, " : diff === 1 ? "Morgen, " : diff === -1 ? "Gestern, " : "";
  return `${rel}${WT_LANG[d.getDay()]}, ${d.getDate()}. ${MON[d.getMonth()]}`;
}

function wochenende() {
  const h = heute(), t = h.getDay();
  const sa = new Date(h);
  if (t === 0) sa.setDate(h.getDate() - 1); else sa.setDate(h.getDate() + (6 - t));
  const so = new Date(sa); so.setDate(sa.getDate() + 1);
  return [isoTag(sa), isoTag(so)];
}

const mannschaftNach = (id) => zustand.daten?.mannschaften.find((m) => m.id === id);
const gewaehlt = (id) => zustand.auswahl.has(mannschaftNach(id)?.name);
const gespielt = (s) => !!s.matchpunkte || (!!s.status?.trim() && s.datum < isoTag(heute()));
const meineSpiele = () => (zustand.daten?.spiele || []).filter((s) => s.mannschaften.some(gewaehlt));

// Sicht einer eigenen Mannschaft auf ein Spiel
function sicht(s, teamId) {
  const heimEigen = s.heim.id === teamId || (s.heim.eigen && !s.gast.eigen);
  const wir = heimEigen ? s.heim : s.gast, die = heimEigen ? s.gast : s.heim;
  let klasse = "";
  if (s.matchpunkte) {
    const [a, b] = s.matchpunkte.split(":").map(Number);
    const [x, y] = heimEigen ? [a, b] : [b, a];
    klasse = x > y ? "sieg" : x < y ? "niederlage" : "remis";
    return { heim: heimEigen, wir, die, klasse, mp: `${x}:${y}`, saetze: dreh(s.saetze, !heimEigen), spiele: dreh(s.spiele, !heimEigen) };
  }
  return { heim: heimEigen, wir, die, klasse };
}
function dreh(e, d) { if (!e || !d) return e; const [a, b] = e.split(":"); return `${b}:${a}`; }

function teamName(id) { const m = mannschaftNach(id); return m ? m.name : ""; }

// ------------------------------------------------------------ Bausteine

function spielZeile(s, teamId, { mitTeam = false, mitDatum = false } = {}) {
  const v = sicht(s, teamId);
  const ha = `<span class="marke-ha ${v.heim ? "heim" : "aus"}">${v.heim ? "Heim" : "Auswärts"}</span>`;
  const team = mitTeam ? `<div class="team-etikett">${esc(teamName(teamId))}</div>` : "";
  const wann = [mitDatum ? kurzDatum(s.datum) : "", s.zeit].filter(Boolean).join(" · ");
  let rechts;
  if (v.mp) {
    rechts = `<div class="mp ${v.klasse}">${esc(v.mp)}</div><div class="detail">${esc(v.saetze || "")}${v.spiele ? " · " + esc(v.spiele) : ""}</div>`;
  } else if (s.status?.trim()) {
    rechts = `<div class="status">${esc(s.status)}</div>`;
  } else {
    rechts = `<div class="uhr">${esc(s.zeit || "–")}</div>`;
  }
  const meta = [v.mp || s.status?.trim() ? wann : (mitDatum ? kurzDatum(s.datum) : ""), s.halle ? `Halle: ${s.halle}` : ""].filter(Boolean).join(" · ");
  const tag = s.bericht ? "a" : "div";
  const href = s.bericht ? ` href="${esc(s.bericht)}" target="_blank" rel="noopener"` : "";
  return `<${tag} class="spiel"${href}>
    <div class="links">${team}<div class="gegner">${ha}${esc(v.die.name)}</div><div class="meta">${esc(meta)}${!s.bericht && !v.heim && v.die.adresse ? `${meta ? " · " : ""}<a href="https://maps.apple.com/?daddr=${encodeURIComponent(v.die.adresse)}" target="_blank" rel="noopener">Route</a>` : ""}</div></div>
    <div class="rechts">${rechts}</div></${tag}>`;
}

// Für Listen über alle Mannschaften: ein Eintrag je (Spiel, eigene ausgewählte Mannschaft)
function eintraege(spiele) {
  const out = [];
  for (const s of spiele) for (const id of s.mannschaften) if (gewaehlt(id)) out.push({ s, id });
  return out;
}

function nachTag(eintr, darstellung) {
  let html = "", tag = null;
  for (const { s, id } of eintr) {
    if (s.datum !== tag) { if (tag) html += "</div>"; tag = s.datum; html += `<h3 class="tag">${esc(langDatum(tag))}</h3><div class="karte">`; }
    html += spielZeile(s, id, darstellung);
  }
  return html + (tag ? "</div>" : "");
}

function leer(titel, text, knopf = "") { return `<div class="leer"><strong>${esc(titel)}</strong>${text}${knopf}</div>`; }
const zurAuswahl = `<br><button class="knopf" data-geh="mannschaften">Mannschaften auswählen</button>`;

// Jedes Spiel einmal, aus Sicht der ersten ausgewählten eigenen Mannschaft
function einmal(spiele) {
  return spiele.map((s) => ({ s, id: s.mannschaften.find(gewaehlt) }));
}

// Zeile wie bei nuLiga: Datum/Uhrzeit, Heim – Gast, Ergebnis
function paarung({ s, id }) {
  const v = sicht(s, id);
  const ergebnis = s.matchpunkte ? `<div class="mp ${v.klasse}">${esc(s.matchpunkte)}</div><div class="detail">${esc(s.saetze)}${s.spiele ? " · " + esc(s.spiele) : ""}</div>`
    : s.status ? `<div class="status">${esc(s.status)}</div>` : "";
  const info = [teamName(id), s.halle ? `Halle: ${s.halle}` : ""].filter(Boolean).join(" · ");
  const route = !s.bericht && !v.heim && v.die.adresse
    ? ` · <a href="https://maps.apple.com/?daddr=${encodeURIComponent(v.die.adresse)}" target="_blank" rel="noopener">Route</a>` : "";
  const tag = s.bericht ? "a" : "div";
  const href = s.bericht ? ` href="${esc(s.bericht)}" target="_blank" rel="noopener"` : "";
  return `<${tag} class="paar"${href}>
    <div class="wann"><div class="dat">${esc(kurzDatum(s.datum))}</div><div class="zeit">${esc(s.zeit)}</div></div>
    <div class="links"><div class="teams"><span class="${s.heim.eigen ? "eigen" : ""}">${esc(s.heim.name)}</span> – <span class="${s.gast.eigen ? "eigen" : ""}">${esc(s.gast.name)}</span></div>
    <div class="meta">${esc(info)}${tag === "div" ? route : ""}</div></div>
    ${ergebnis ? `<div class="rechts">${ergebnis}</div>` : ""}</${tag}>`;
}

// Liste mit "Mehr anzeigen"
function liste(schluessel, eintr, anfang) {
  const alle = zustand.mehr[schluessel];
  const sicht = alle ? eintr : eintr.slice(0, anfang);
  let html = `<div class="karte">${sicht.map(paarung).join("")}`;
  if (eintr.length > anfang) html += `<button class="mehr" data-mehr="${schluessel}">${alle ? "Weniger anzeigen" : `Mehr anzeigen (${eintr.length - anfang} weitere)`}</button>`;
  return html + `</div>`;
}

// ------------------------------------------------------------ Ansichten

const ANSICHTEN = {
  wochenende() {
    if (!zustand.auswahl.size) return `<h2 class="titel">Übersicht</h2>` + leer("Noch keine Mannschaften", "Wähle zuerst aus, welche Teams dich interessieren.", zurAuswahl);
    const meine = einmal(meineSpiele());
    let html = "";
    let [sa, so] = wochenende();
    if (istAktuell()) {
      const we = meine.filter((x) => x.s.datum === sa || x.s.datum === so);
      html += `<section class="woe"><div class="woe-titel">Dieses Wochenende</div>`;
      html += we.length ? we.map(paarung).join("")
        : `<div class="woe-frei"><span class="dat">${esc(kurzDatum(sa))} – ${esc(kurzDatum(so))}</span> spielfrei</div>`;
      html += `</section>`;
      const naechste = meine.filter((x) => x.s.datum > so && !gespielt(x.s));
      if (naechste.length) html += `<h3 class="tag">Nächste Spiele bis Saisonende</h3>` + liste("naechste", naechste, 8);
    } else {
      html += `<h2 class="titel">${esc(zustand.saison)}</h2><p class="untertitel">Abgeschlossene Saison, alle Ergebnisse deiner Mannschaften.</p>`;
      sa = "9999";
    }
    const letzte = meine.filter((x) => (gespielt(x.s) || x.s.status) && x.s.datum < sa).reverse();
    if (letzte.length) html += `<h3 class="tag">${istAktuell() ? "Letzte Ergebnisse" : "Ergebnisse"}</h3>` + liste("letzte", letzte, istAktuell() ? 8 : 20);
    else if (!istAktuell()) html += leer("Keine Spiele", "Deine Mannschaften haben in dieser Saison nicht gespielt.");
    if (letzte.length) html += `<div class="zeile-knoepfe"><button class="knopf zweit" data-geh="ergebnisse">Ergebnisse nach Mannschaft</button></div>`;
    return html;
  },

  ergebnisse() {
    let html = `<h2 class="titel">Ergebnisse</h2><p class="untertitel">Neueste zuerst. Tippen öffnet den Spielbericht.</p>`;
    if (!zustand.auswahl.size) return html + leer("Noch keine Mannschaften", "", zurAuswahl);
    const teams = (zustand.daten?.mannschaften || []).filter((m) => zustand.auswahl.has(m.name));
    for (const m of teams) {
      const sp = zustand.daten.spiele.filter((s) => s.mannschaften.includes(m.id) && gespielt(s)).reverse();
      const info = [m.rang ? `Platz ${m.rang}` : "", m.punkte ? `${m.punkte} Punkte` : ""].filter(Boolean).join(" · ");
      html += `<h3 class="tag">${esc(m.gruppe || m.ligaKurz || "")}</h3><div class="karte"><div class="karte-kopf"><h4>${esc(m.name)}</h4><div class="info">${
        m.tabelle ? `<a href="${esc(m.tabelle)}" target="_blank" rel="noopener">${esc(info || "Tabelle")}</a>` : esc(info)}</div></div>`;
      html += sp.length ? sp.map((s) => spielZeile(s, m.id, { mitDatum: true })).join("") : `<div class="spiel"><div class="meta">Noch keine Ergebnisse.</div></div>`;
      html += `</div>`;
    }
    return html;
  },

  spiele() {
    let html = `<h2 class="titel">Kommende Spiele</h2><p class="untertitel">Alle ausgewählten Mannschaften.</p>`;
    if (!zustand.auswahl.size) return html + leer("Noch keine Mannschaften", "", zurAuswahl);
    const h = isoTag(heute());
    const e = eintraege(meineSpiele().filter((s) => s.datum >= h && !gespielt(s)));
    if (!e.length) return html + leer("Keine Spiele mehr", istAktuell() ? "In dieser Saison stehen keine weiteren Spiele an." : `${esc(zustand.saison)} ist abgeschlossen. Oben kannst du die aktuelle Saison wählen.`);
    return html + nachTag(e, { mitTeam: true });
  },

  mannschaften() {
    const d = zustand.daten;
    let html = `<h2 class="titel">Mannschaften</h2><p class="untertitel">${esc(d?.verein?.name || "")}${d?.saison ? " · " + esc(d.saison) : ""}</p>`;
    if (!d) return html + leer("Noch keine Daten", "Der erste Abruf von nuLiga ist noch nicht gelaufen.");
    html += `<div class="karte auswahl">`;
    let bereich = null;
    for (const m of d.mannschaften) {
      if (m.bereich && m.bereich !== bereich) { bereich = m.bereich; html += `<div class="bereich">${esc(bereich)}</div>`; }
      html += `<label><input type="checkbox" value="${esc(m.name)}" ${zustand.auswahl.has(m.name) ? "checked" : ""}>
        <div><div class="name">${esc(m.name)}</div><div class="gruppe">${esc(m.gruppe)}${m.ligaKurz && m.ligaKurz !== m.gruppe ? " · " + esc(m.ligaKurz) : ""}</div></div></label>`;
    }
    html += `</div><div class="zeile-knoepfe"><button class="knopf" id="speichern">Im Projekt speichern</button></div>`;
    const token = localStorage.getItem(SPEICHER.token);
    html += `<div class="karte"><details><summary>Einstellungen</summary><div class="einstellungen">
      Die Auswahl gilt sofort auf diesem Gerät. Um sie im Projekt zu speichern und den nuLiga-Abruf per Knopf zu starten,
      braucht die App einmalig einen GitHub-Schlüssel (fein abgestuftes Token nur für <b>${esc(REPO.owner)}/${esc(REPO.name)}</b>
      mit „Contents“ und „Actions“: Lesen und Schreiben). Er bleibt nur auf diesem Gerät.
      <input type="password" id="token" placeholder="github_pat_…" value="${token ? "••••••••" : ""}" autocomplete="off">
      <div class="zeile-knoepfe"><button class="knopf zweit" id="token-sichern">Schlüssel sichern</button>
      ${token ? `<button class="knopf zweit" id="token-weg">Entfernen</button>` : ""}</div>
      Datenquelle: <a href="${esc(d.verein?.quelle || "#")}" target="_blank" rel="noopener">nuLiga HTV</a>.
      Automatischer Abruf Sa und So 21 Uhr, Do 7 Uhr.
    </div></details></div>`;
    return html;
  },
};

// ------------------------------------------------------------ Anzeige

function zeigen() {
  const d = zustand.daten;
  if (d?.stand) {
    const t = new Date(d.stand);
    $("#stand").textContent = `Stand ${t.toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}, ${t.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr`;
  } else $("#stand").textContent = "Noch keine Daten";
  if (!d && zustand.ansicht !== "mannschaften") {
    $("#inhalt").innerHTML = leer("Noch keine Daten", "Der erste Abruf von nuLiga ist noch nicht gelaufen. Tippe oben auf Aktualisieren.");
  } else if (!zustand.auswahl.size && d && zustand.ansicht !== "mannschaften") {
    zustand.ansicht = "mannschaften"; return zeigen();
  } else {
    if (!ANSICHTEN[zustand.ansicht]) zustand.ansicht = "wochenende";
    $("#inhalt").innerHTML = ANSICHTEN[zustand.ansicht]();
  }
  $("#zurueck").hidden = zustand.ansicht === "wochenende";
  document.querySelectorAll(".leiste button").forEach((b) => b.setAttribute("aria-selected", b.dataset.ansicht === zustand.ansicht));
}

function melden(text, ms = 3500) {
  const m = $("#meldung"); m.textContent = text; m.hidden = false;
  clearTimeout(melden.t); melden.t = setTimeout(() => (m.hidden = true), ms);
}

// ------------------------------------------------------------ GitHub-Aktionen

async function gh(pfad, opt = {}) {
  const token = localStorage.getItem(SPEICHER.token);
  if (!token) throw new Error("kein-token");
  const r = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}${pfad}`, {
    ...opt, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", ...(opt.headers || {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.status === 204 ? null : r.json();
}

async function auswahlSpeichern() {
  const ids = [...zustand.auswahl];
  localStorage.setItem(SPEICHER.auswahl, JSON.stringify(ids));
  if (!localStorage.getItem(SPEICHER.token)) return melden("Auf diesem Gerät gespeichert. Fürs Projekt fehlt der GitHub-Schlüssel (Einstellungen).", 5000);
  try {
    const alt = await gh("/contents/config/auswahl.json");
    const inhalt = JSON.stringify({ hinweis: "Ausgewählte Mannschaften (Namen wie bei nuLiga, gelten für alle Saisons). Wird von der Web-App gespeichert und später für Push genutzt.",
      mannschaften: ids }, null, 2) + "\n";
    await gh("/contents/config/auswahl.json", { method: "PUT", body: JSON.stringify({
      message: "Mannschaftsauswahl aus der App", sha: alt.sha,
      content: btoa(String.fromCharCode(...new TextEncoder().encode(inhalt))) }) });
    melden("Auswahl im Projekt gespeichert.");
  } catch (e) { melden(`Speichern im Projekt fehlgeschlagen (${e.message}). Auf dem Gerät ist sie gesichert.`, 5000); }
}

async function aktualisieren() {
  const knopf = $("#neu"); knopf.classList.add("dreht");
  const vorher = zustand.saisons.find((x) => x.aktuell)?.stand;
  try {
    if (!localStorage.getItem(SPEICHER.token)) {
      await laden();
      melden("Neu geladen. Für einen frischen nuLiga-Abruf den GitHub-Schlüssel in den Einstellungen hinterlegen.", 5000);
      return;
    }
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
    melden("Abruf bei nuLiga gestartet, dauert etwa 1–2 Minuten …", 120000);
    for (let i = 0; i < 16; i++) {           // bis zu 4 Minuten warten
      await new Promise((r) => setTimeout(r, 15000));
      try {
        const v = await json("data/saisons.json"), akt = v.saisons.find((x) => x.aktuell);
        if (akt && akt.stand !== vorher) { zustand.saison = v.aktuell; await laden(); melden("Aktuell."); return; }
      } catch {}
    }
    melden("Der Abruf braucht länger. Später nochmal tippen.", 5000);
  } catch (e) {
    melden(`Abruf nicht möglich (${e.message}).`, 5000);
  } finally { knopf.classList.remove("dreht"); }
}

// ------------------------------------------------------------ Ereignisse

document.querySelector(".leiste").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  wechseln(b.dataset.ansicht);
});
function wechseln(ansicht, verlauf = true) {
  zustand.ansicht = ansicht; zustand.mehr = {};
  if (verlauf) history.pushState({ ansicht }, "", "#" + ansicht);
  zeigen(); window.scrollTo(0, 0);
}
window.addEventListener("popstate", (e) => wechseln(e.state?.ansicht || "wochenende", false));
$("#neu").addEventListener("click", aktualisieren);
$("#saison").addEventListener("change", async (e) => { zustand.saison = e.target.value; zustand.mehr = {}; await laden(); window.scrollTo(0, 0); });
$("#zurueck").addEventListener("click", () => wechseln("wochenende"));
$("#home").addEventListener("click", (e) => { e.preventDefault(); wechseln("wochenende"); });
$("#inhalt").addEventListener("change", (e) => {
  if (e.target.type !== "checkbox") return;
  e.target.checked ? zustand.auswahl.add(e.target.value) : zustand.auswahl.delete(e.target.value);
  localStorage.setItem(SPEICHER.auswahl, JSON.stringify([...zustand.auswahl]));
});
$("#inhalt").addEventListener("click", (e) => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.geh) wechseln(t.dataset.geh);
  else if (t.dataset.mehr) { zustand.mehr[t.dataset.mehr] = !zustand.mehr[t.dataset.mehr]; zeigen(); }
  else if (t.id === "speichern") auswahlSpeichern();
  else if (t.id === "token-sichern") {
    const v = $("#token").value.trim();
    if (v && !v.startsWith("•")) { localStorage.setItem(SPEICHER.token, v); melden("Schlüssel gesichert."); zeigen(); }
  } else if (t.id === "token-weg") { localStorage.removeItem(SPEICHER.token); melden("Schlüssel entfernt."); zeigen(); }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) laden(); });

laden();
