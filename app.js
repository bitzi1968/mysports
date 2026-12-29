/* dabei. – Ergebnisdienst
   Startseite (alle Sportarten) + Tennis-Bereich. Daten: data/tennis/… (vom GitHub-Actions-Abruf),
   Auswahl: config/auswahl.json (Vereine + Mannschaften je Saison). */
"use strict";

const REPO = (() => {
  const h = location.hostname, p = location.pathname.split("/").filter(Boolean);
  if (h.endsWith(".github.io")) return { owner: h.split(".")[0], name: p[0] || h };
  return { owner: "bitzi1968", name: "mysports" };
})();
const WORKFLOW = "abruf.yml";
const VERSION = "29.12.2026 21:00";   // bei jeder Änderung zusammen mit version.json erhöhen

// Passt die (evtl. zwischengespeicherte) Startseite nicht zu diesem Programmstand, frische Startseite laden.
if (!document.getElementById("modus") && !sessionStorage.getItem("dabei.html-" + VERSION)) {
  sessionStorage.setItem("dabei.html-" + VERSION, "1");
  location.replace(`${location.pathname}?v=${encodeURIComponent(VERSION)}-${Date.now()}${location.hash}`);
  throw new Error("Startseite veraltet, lade neu");
}

// Neuere Version veröffentlicht? Dann Seite mit neuer Adresse laden (umgeht den Zwischenspeicher von index.html)
fetch(`version.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).then((v) => {
  if (v.version !== VERSION && !sessionStorage.getItem("dabei.neu-" + v.version)) {
    sessionStorage.setItem("dabei.neu-" + v.version, "1");
    location.replace(`${location.pathname}?v=${encodeURIComponent(v.version)}${location.hash}`);
  }
}).catch(() => {});
const SPEICHER = { auswahl: "dabei.auswahl3", token: "dabei.token", sportarten: "dabei.sportarten", modus: "dabei.modus" };
const modus = () => (localStorage.getItem(SPEICHER.modus) === "club" ? "club" : "sport");
const heimSeite = () => (modus() === "club" ? "club" : "start");

// ------------------------------------------------------------ Sportarten

const ICON = {
  tennis: `<svg class="sport-icon" viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="9.5" cy="9.5" rx="6" ry="6.8" transform="rotate(-45 9.5 9.5)"/><path d="M5.6 9.8l4.1-4.1M7.4 12.6l5.3-5.3M10.2 14.4l4.1-4.1"/><path d="M14.2 14.2l6 6"/><circle cx="19" cy="5" r="1.8"/></svg>`,
  hockey: `<svg class="sport-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 2.5 9.8 16.6c-.7 1.6-2.2 2.9-4 2.9H3"/><path d="M3 21.5h3.2"/><circle cx="17.5" cy="19.5" r="2"/></svg>`,
  padel: `<svg class="sport-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.6 3.2c3.3 0 6.2 2.9 6.2 6.2 0 4-4 7.3-7.6 7.3l-2.7 2.7-3-3 2.7-2.7c0-3.6 3.3-7.6 7.3-7.6"/><path d="M10.4 16.9 5 22.3M7.3 13.8 1.9 19.2"/><circle cx="13.6" cy="8.4" r=".6"/><circle cx="16.2" cy="9.6" r=".6"/><circle cx="14.4" cy="11.4" r=".6"/></svg>`,
};
const SPORTARTEN = [
  { id: "tennis", name: "Tennis", aktiv: true },
  { id: "hockey", name: "Hockey", aktiv: false },
  { id: "padel", name: "Padel", aktiv: false },
];

// ------------------------------------------------------------ Zustand

const zustand = {
  seite: "start",           // start | club | tennis | einstellungen
  tab: "uebersicht",        // uebersicht | ergebnisse | spiele | teams | spieler
  saison: null,
  verzeichnis: null,        // data/tennis/saisons.json
  vereine: null,            // data/tennis/vereine.json (lazy)
  cache: {},                // zusammengeführte Saisondaten
  auswahl: null,            // {tennis: {vereine: [], mannschaften: {saison: [ids]}}}
  mehr: {}, club: null, news: null, newsTyp: "alle",
  suche: "", spieler: null, spielerIndex: null, vereinSuche: "",
};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function json(pfad) {
  // Mit GitHub-Schlüssel: Daten direkt aus dem Projekt lesen (sofort aktuell, ohne auf GitHub Pages zu warten)
  const token = localStorage.getItem("dabei.token");
  if (token && /^(data|config)\//.test(pfad)) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}/contents/${pfad}?ref=main&t=${Date.now()}`,
        { cache: "no-store", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json" } });
      if (r.ok) return r.json();
    } catch {}
  }
  const r = await fetch(`${pfad}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${pfad}: ${r.status}`);
  return r.json();
}

// ------------------------------------------------------------ Auswahl

const tAuswahl = () => zustand.auswahl.tennis;
const saisonAuswahl = (saison = zustand.saison) => new Set(tAuswahl().mannschaften[saison] || []);
function auswahlMerken() {
  localStorage.setItem(SPEICHER.auswahl, JSON.stringify(zustand.auswahl));
  auswahlSpeichernSpaeter();
}
function sportartenAufStart() {
  const s = localStorage.getItem(SPEICHER.sportarten);
  return new Set(s ? JSON.parse(s) : ["tennis"]);
}

// ------------------------------------------------------------ Laden

async function laden() {
  if (!zustand.auswahl) {
    const lokal = localStorage.getItem(SPEICHER.auswahl);
    let a = lokal ? JSON.parse(lokal) : null;
    if (!a) { try { a = await json("config/auswahl.json"); } catch { a = {}; } }
    a.tennis = a.tennis || {};
    a.tennis.vereine = a.tennis.vereine || [];
    a.tennis.mannschaften = a.tennis.mannschaften || {};
    zustand.auswahl = { tennis: a.tennis };
  }
  try {
    zustand.verzeichnis = await json("data/tennis/saisons.json");
    zustand.cache = {}; zustand.spielerIndex = null;
    if (!zustand.saison || !saisonEintrag(zustand.saison)) zustand.saison = zustand.verzeichnis.aktuell;
    await saisonLaden(zustand.verzeichnis.aktuell);
    await saisonLaden(zustand.saison);
  } catch (e) { zustand.verzeichnis = null; }
  zeigen();
}

const saisonEintrag = (name) => zustand.verzeichnis?.saisons.find((s) => s.name === name);

async function saisonLaden(name) {
  if (zustand.cache[name]) return zustand.cache[name];
  const e = saisonEintrag(name);
  const d = { saison: name, aktuell: !!e?.aktuell, stand: null, mannschaften: [], spiele: [], vereineMitDaten: new Set() };
  if (e) {
    const ids = tAuswahl().vereine.filter((v) => e.vereine[v]);
    const dateien = await Promise.all(ids.map((v) => json(e.vereine[v].datei).catch(() => null)));
    const nachSchluessel = new Map();
    dateien.forEach((f, i) => {
      if (!f) return;
      d.vereineMitDaten.add(ids[i]);
      if (!d.stand || f.stand > d.stand) d.stand = f.stand;
      for (const t of f.mannschaften) d.mannschaften.push({ ...t, verein: f.verein });
      for (const s of f.spiele) {
        const k = s.id || `${s.datum}|${s.heim.name}|${s.gast.name}`;
        const alt = nachSchluessel.get(k);
        if (alt) {   // Begegnung zweier gewählter Vereine: zusammenführen
          alt.mannschaften = [...new Set([...alt.mannschaften, ...s.mannschaften])];
          if (s.heim.eigen) { alt.heim.eigen = true; alt.heim.id = s.heim.id; }
          if (s.gast.eigen) { alt.gast.eigen = true; alt.gast.id = s.gast.id; }
        } else {
          const kopie = { ...s, heim: { ...s.heim }, gast: { ...s.gast }, mannschaften: [...s.mannschaften] };
          nachSchluessel.set(k, kopie); d.spiele.push(kopie);
        }
      }
    });
    d.spiele.sort((a, b) => (a.datum + a.zeit).localeCompare(b.datum + b.zeit));
  }
  [d.berichte, d.meldelisten] = await Promise.all([
    e?.berichte ? json(e.berichte).catch(() => ({})) : {},
    e?.meldelisten ? json(e.meldelisten).catch(() => ({})) : {},
  ]);
  d.team = new Map(d.mannschaften.map((t) => [t.id, t]));
  zustand.cache[name] = d;
  return d;
}

const daten = () => zustand.cache[zustand.saison];
const aktuelleDaten = () => zustand.cache[zustand.verzeichnis?.aktuell];

// ------------------------------------------------------------ LK (Leistungsklasse): kleiner = stärker

const lkZahl = (t) => { const n = parseFloat(String(t ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
const lkText = (n) => n == null ? "–" : n.toFixed(1).replace(".", ",");
// Ø LK der angetretenen Einzelspieler je Seite, aus dem Spielbericht
function lkSchnitt(d, s) {
  const b = s.id && d.berichte?.[s.id];
  if (!b?.einzel?.length) return null;
  const schnitt = (seite) => { const l = b.einzel.flatMap((e) => e[seite]).map((p) => lkZahl(p.lk)).filter((x) => x != null); return l.length ? l.reduce((a, c) => a + c, 0) / l.length : null; };
  const heim = schnitt("heim"), gast = schnitt("gast");
  return heim == null || gast == null ? null : { heim, gast };
}
// Überraschung: Sieger hatte die schlechtere (höhere) Ø LK. Liefert den Abstand, sonst 0.
function ueberraschung(s, lk) {
  if (!lk || !s.matchpunkte) return 0;
  const [a, b] = s.matchpunkte.split(":").map(Number);
  if (a === b) return 0;
  const sieger = a > b ? lk.heim : lk.gast, verlierer = a > b ? lk.gast : lk.heim;
  return sieger - verlierer >= 0.5 ? sieger - verlierer : 0;
}
// Ø LK der besten Stammspieler laut Meldeliste (so viele, wie im Einzel spielen: 4er/6er)
function meldeSchnitt(d, t) {
  const m = d.meldelisten?.[t.id];
  if (!m?.spieler) return "";
  const n = parseInt(t.format) || 4;
  let l = m.spieler.filter((p) => p.mannschaft === m.nummer && p.lk != null);
  if (!l.length) l = m.spieler.filter((p) => p.lk != null);
  l = l.slice(0, n);
  return l.length ? ` · Ø LK ${lkText(l.reduce((a, p) => a + p.lk, 0) / l.length)} (Top ${l.length})` : "";
}
const STERN = `<span class="stern" title="Überraschung nach LK">✦</span>`;

// ------------------------------------------------------------ Datum

const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WT_LANG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MON = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
function tagDatum(iso) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
function isoTag(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function heute() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function plusTage(iso, n) { const d = tagDatum(iso); d.setDate(d.getDate() + n); return isoTag(d); }
function kurzDatum(iso) { const d = tagDatum(iso); return `${WT[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`; }
function langDatum(iso) {
  const d = tagDatum(iso), diff = Math.round((d - heute()) / 864e5);
  const rel = diff === 0 ? "Heute, " : diff === 1 ? "Morgen, " : diff === -1 ? "Gestern, " : "";
  return `${rel}${WT_LANG[d.getDay()]}, ${d.getDate()}. ${MON[d.getMonth()]}`;
}
function wochenende() {
  const h = heute(), t = h.getDay(), sa = new Date(h);
  if (t === 0) sa.setDate(h.getDate() - 1); else sa.setDate(h.getDate() + (6 - t));
  return [isoTag(sa), plusTage(isoTag(sa), 1)];
}

// ------------------------------------------------------------ Spiele

const gespielt = (s) => !!s.matchpunkte || (!!s.status?.trim() && s.datum < isoTag(heute()));

// Jedes Spiel einmal, aus Sicht der ersten gewählten Mannschaft
function meine(d) {
  const sel = saisonAuswahl(d.saison);
  return d.spiele.map((s) => ({ s, id: s.mannschaften.find((i) => sel.has(i)), d })).filter((x) => x.id);
}

function sicht(s, teamId) {
  const heim = s.heim.id === teamId || (s.heim.eigen && !s.gast.eigen);
  let klasse = "";
  if (s.matchpunkte) {
    const [a, b] = s.matchpunkte.split(":").map(Number), [x, y] = heim ? [a, b] : [b, a];
    klasse = x > y ? "sieg" : x < y ? "niederlage" : "remis";
  }
  return { heim, die: heim ? s.gast : s.heim, klasse };
}

function teamLabel(d, id) {
  const t = d.team.get(id);
  if (!t) return "";
  return tAuswahl().vereine.length > 1 ? `${t.name} · ${t.verein.basis || t.verein.name}` : t.name;
}

// Spielzeile: Datum vorne, Mannschaft deutlich, Paarung wie bei nuLiga, rechts Ergebnis oder Einladen
function paarung(e, { icon = false, ohneTeam = false } = {}) {
  const { s, id, d } = e, v = sicht(s, id);
  const kommend = !s.matchpunkte && !s.status && s.datum >= isoTag(heute());
  const lk = s.matchpunkte ? lkSchnitt(d, s) : null;
  const ergebnis = s.matchpunkte
    ? `<div class="erg-zeile"><div><div class="mp ${v.klasse}">${ueberraschung(s, lk) ? STERN : ""}${esc(s.matchpunkte)}</div><div class="detail">${esc(s.saetze)}${s.spiele ? " · " + esc(s.spiele) : ""}</div></div>
       <button class="teilen klein" data-teilen-erg="${teilbar.push(e) - 1}" aria-label="Per WhatsApp teilen">${TEILEN_ICON}</button></div>`
    : s.status ? `<div class="status">${esc(s.status)}</div>`
    : kommend ? `<button class="teilen" data-teilen="${teilbar.push(e) - 1}" aria-label="Per WhatsApp einladen">${TEILEN_ICON}</button>` : "";
  const meta = [s.halle ? `Halle: ${s.halle}` : "", kommend && !v.heim ? "Auswärts" : ""].filter(Boolean).join(" · ");
  const route = kommend && !v.heim && v.die.adresse
    ? `${meta ? " · " : ""}<a href="https://maps.apple.com/?daddr=${encodeURIComponent(v.die.adresse)}" target="_blank" rel="noopener">Route</a>` : "";
  const tag = s.bericht ? "a" : "div";
  const href = s.bericht ? ` href="${esc(s.bericht)}" target="_blank" rel="noopener"` : "";
  return `<${tag} class="paar"${href}>
    ${icon ? `<div class="paar-icon">${ICON.tennis}</div>` : ""}
    <div class="wann"><div class="dat">${esc(kurzDatum(s.datum))}</div><div class="zeit">${esc(s.zeit)}</div></div>
    <div class="links">${ohneTeam ? "" : `<div class="team">${esc(teamLabel(d, id))}</div>`}
    <div class="teams"><span class="${s.heim.eigen ? "eigen" : ""}">${esc(s.heim.name)}</span> – <span class="${s.gast.eigen ? "eigen" : ""}">${esc(s.gast.name)}</span></div>
    ${meta || route ? `<div class="meta">${esc(meta)}${tag === "div" ? route : ""}</div>` : ""}
    ${lk ? `<div class="meta lk">Ø LK ${lkText(lk.heim)} : ${lkText(lk.gast)}</div>` : ""}</div>
    ${ergebnis ? `<div class="rechts">${ergebnis}</div>` : ""}</${tag}>`;
}

function frei(datum, icon) {
  return `<div class="paar frei">${icon ? `<div class="paar-icon">${ICON.tennis}</div>` : ""}
    <div class="wann"><div class="dat">${esc(kurzDatum(datum))}</div></div><div class="links"><div class="teams">spielfrei</div></div></div>`;
}

function mehrKnoepfe(schluessel, gesamt, n) {
  const mehr = gesamt > n, weniger = (zustand.mehr[schluessel] || 0) > 0;
  if (!mehr && !weniger) return "";
  return `<div class="mehr-zeile">${mehr ? `<button class="mehr" data-mehr="${schluessel}">Weitere anzeigen</button>` : ""}${
    weniger ? `<button class="mehr leise" data-weniger="${schluessel}">Weniger anzeigen</button>` : ""}</div>`;
}

// Liste mit "5 weitere anzeigen"
function liste(schluessel, eintr, anfang, opt) {
  const n = anfang + 5 * (zustand.mehr[schluessel] || 0);
  return `<div class="karte">${eintr.slice(0, n).map((e) => paarung(e, opt)).join("")}${mehrKnoepfe(schluessel, eintr.length, n)}</div>`;
}

// Kommende Spiele: nur die nächsten n (Standard 3), dann "Weitere anzeigen" / "Weniger anzeigen"
function naechsteDrei(alle, schluessel, icon) {
  const h = isoTag(heute());
  const offen = alle.filter((x) => x.s.datum >= h && !gespielt(x.s));
  if (!offen.length) return `<div class="karte"><div class="paar"><div class="meta">Keine weiteren Spiele.</div></div></div>`;
  const n = 3 + 5 * (zustand.mehr[schluessel] || 0);
  return `<div class="karte">${offen.slice(0, n).map((e) => paarung(e, { icon })).join("")}${mehrKnoepfe(schluessel, offen.length, n)}</div>`;
}

// Kommende Spiele: beide Wochenendtage (sonst "spielfrei"), danach weitere Spiele
function naechsteSpiele(alle, schluessel, anfang, icon, ohneFrei = false) {
  const [sa, so] = wochenende(), h = isoTag(heute());
  const offen = alle.filter((x) => x.s.datum >= h && !gespielt(x.s));
  let html = `<div class="karte">`;
  html += offen.filter((x) => x.s.datum < sa).map((e) => paarung(e, { icon })).join("");
  for (const tag of [sa, so]) {
    if (tag < h) continue;
    const t = offen.filter((x) => x.s.datum === tag);
    html += t.length ? t.map((e) => paarung(e, { icon })).join("") : ohneFrei ? "" : frei(tag, icon);
  }
  const danach = offen.filter((x) => x.s.datum > so);
  const n = anfang + 5 * (zustand.mehr[schluessel] || 0);
  html += danach.slice(0, n).map((e) => paarung(e, { icon })).join("");
  return html + mehrKnoepfe(schluessel, danach.length, n) + `</div>`;
}

function leer(titel, text = "", knopf = "") { return `<div class="leer"><strong>${esc(titel)}</strong>${text}${knopf}</div>`; }
const zurAuswahl = `<br><button class="knopf" data-tab="teams">Vereine und Mannschaften wählen</button>`;

// ------------------------------------------------------------ Startseite (alle Sportarten)

function startseite() {
  const sichtbar = sportartenAufStart();
  const offen = zustand.sportwahlOffen;
  let html = `<h2 class="abschnitt"><button class="sportwahl-titel" data-sportwahl aria-expanded="${offen}">Sportarten
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${offen ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}"/></svg></button></h2>`;
  if (offen) {
    html += `<div class="karte sportarten">`;
    for (const sp of SPORTARTEN) {
      html += `<div class="sport-zeile ${sp.aktiv ? "" : "bald"}">
        <label class="sport-wahl"><input type="checkbox" data-sport="${sp.id}" ${sp.aktiv && sichtbar.has(sp.id) ? "checked" : ""} ${sp.aktiv ? "" : "disabled"}>
        ${ICON[sp.id]}<span class="sport-name">${esc(sp.name)}${sp.aktiv ? "" : ` <span class="bald-hinweis">(coming soon)</span>`}</span></label></div>`;
    }
    html += `</div>`;
  }
  const gewaehlt = SPORTARTEN.filter((sp) => sp.aktiv && sichtbar.has(sp.id));
  html += `<div class="sport-reiter">${gewaehlt.map((sp) => `<button class="sport-kachel" data-oeffne="${sp.id}">
    <span class="kachel-icon">${ICON[sp.id]}</span>
    <span class="kachel-text"><span class="kachel-name">${esc(sp.name)}</span><span class="kachel-unter">Spielplan, Ergebnisse, Teams</span></span>
    <span class="kachel-pfeil"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></span></button>`).join("")}</div>`;

  if (!sichtbar.has("tennis")) return html + leer("Keine Sportart gewählt", "Tippe oben auf „Sportarten“.");
  const d = aktuelleDaten();
  if (!d || !saisonAuswahl(d.saison).size) {
    return html + leer("Noch keine Teams gewählt", "Wähle im Tennis-Bereich deine Vereine und Mannschaften.",
      `<br><button class="knopf" data-oeffne="tennis" data-tab="teams">Teams wählen</button>`);
  }
  const alle = meine(d);
  html += `<h2 class="abschnitt">Nächste Spiele deiner Teams</h2>` + naechsteDrei(alle, "start-naechste", true);
  const h = isoTag(heute());
  const letzte = alle.filter((x) => (gespielt(x.s) || x.s.status) && x.s.datum < h).reverse();
  if (letzte.length) html += `<h2 class="abschnitt">Letzte Ergebnisse</h2>` + liste("start-letzte", letzte, 3, { icon: true });
  return html + newsStart();
}


// ------------------------------------------------------------ Club-Seite (dabei Club)

const CLUB_LOGO = `<svg class="club-logo" viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="cl-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4f2"/><stop offset="1" stop-color="#3a95d6"/></linearGradient></defs>
  <path d="M100 8 L180 30 V100 C180 146 146 176 100 194 C54 176 20 146 20 100 V30 Z" fill="url(#cl-g)" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>
  <g transform="rotate(-38 100 104)"><path d="M100 100V152" stroke="#0d4a7c" stroke-width="12" stroke-linecap="round"/><path d="M100 100V152" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M100 128V152" stroke="#0d4a7c" stroke-width="8" stroke-linecap="round"/>
    <ellipse cx="100" cy="68" rx="24" ry="32" fill="#7cc4f2" fill-opacity=".35" stroke="#0d4a7c" stroke-width="10"/><ellipse cx="100" cy="68" rx="24" ry="32" fill="none" stroke="#fff" stroke-width="6"/>
    <g stroke="#fff" stroke-width="1.6" opacity=".9"><path d="M100 37V99M84 46V90M116 46V90M77 68H123M82 55H118M82 81H118"/></g></g>
  <g transform="rotate(38 100 104)"><path d="M100 38V136Q100 154 82 154H66" fill="none" stroke="#0d4a7c" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/><path d="M100 38V136Q100 154 82 154H66" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M100 46V80" stroke="#0d4a7c" stroke-width="10" stroke-linecap="round"/></g></svg>`;

// Vereinsdaten (config/club.json) und die aktuelle Saison des Vereins laden, unabhängig von der Teamauswahl
async function clubLaden() {
  if (zustand.club) return;
  zustand.club = "laedt";
  let cfg = null, f = null;
  try {
    cfg = await json("config/club.json");
    const e = zustand.verzeichnis?.saisons.find((x) => x.aktuell);
    if (e?.vereine[cfg.vereinId]) f = await json(e.vereine[cfg.vereinId].datei);
  } catch {}
  zustand.club = { cfg, f };
  if (zustand.seite === "club") zeigen();
}

function clubZeile(s, f) {
  const id = s.mannschaften[0], team = f.mannschaften.find((m) => m.id === id)?.name || s.liga;
  return { id, team };
}

function clubSeite() {
  clubLaden();
  const c = zustand.club;
  if (!c || c === "laedt") return leer("Lade …");
  const { cfg, f } = c;
  if (!cfg) return leer("Noch keine Vereinsdaten", "Die Datei config/club.json fehlt.");
  const h = isoTag(heute());
  let html = `<div class="club-kopf">${CLUB_LOGO}<div><h2>${esc(cfg.name)}</h2><p>${esc((cfg.sportarten || []).join(" · "))}</p></div></div>`;

  if ((cfg.aktuelles || []).length) {
    html += `<h2 class="abschnitt">Aktuelles</h2><div class="karte">${cfg.aktuelles.map((n) => `<div class="club-news">
      ${n.beispiel ? `<span class="club-tag">BEISPIEL</span>` : ""}<div class="club-news-titel">${esc(n.titel)}</div>
      ${n.text ? `<div class="meta">${esc(n.text)}</div>` : ""}</div>`).join("")}</div>`;
  }

  if (f) {
    const alle = f.spiele.filter((s) => s.mannschaften.length);
    const heim = alle.filter((s) => s.heim.eigen && s.datum >= h && !s.matchpunkte && !s.status)
      .sort((a, b) => (a.datum + a.zeit).localeCompare(b.datum + b.zeit));
    const nH = 3 + 5 * (zustand.mehr["club-heim"] || 0);
    html += `<h2 class="abschnitt">Nächste Heimspiele</h2><div class="karte">` + (heim.length
      ? heim.slice(0, nH).map((s) => { const z = clubZeile(s, f);
          return `<div class="paar"><div class="wann"><div class="dat">${esc(kurzDatum(s.datum))}</div><div class="zeit">${esc(s.zeit)}</div></div>
          <div class="links"><div class="team">${esc(z.team)}</div><div class="teams">gegen ${esc(s.gast.name)}</div></div></div>`; }).join("") + mehrKnoepfe("club-heim", heim.length, nH)
      : `<div class="paar"><div class="meta">Keine Heimspiele angesetzt.</div></div>`) + `</div>`;

    const erg = alle.filter((s) => s.matchpunkte && s.datum < h).sort((a, b) => (b.datum + b.zeit).localeCompare(a.datum + a.zeit));
    const nE = 3 + 5 * (zustand.mehr["club-erg"] || 0);
    if (erg.length) html += `<h2 class="abschnitt">Letzte Ergebnisse</h2><div class="karte">` + erg.slice(0, nE).map((s) => {
      const z = clubZeile(s, f), v = sicht(s, z.id);
      return `<div class="paar"><div class="wann"><div class="dat">${esc(kurzDatum(s.datum))}</div></div>
        <div class="links"><div class="team">${esc(z.team)}</div><div class="teams"><span class="${s.heim.eigen ? "eigen" : ""}">${esc(s.heim.name)}</span> – <span class="${s.gast.eigen ? "eigen" : ""}">${esc(s.gast.name)}</span></div></div>
        <div class="rechts"><div class="mp ${v.klasse}">${esc(s.matchpunkte)}</div></div></div>`; }).join("") + mehrKnoepfe("club-erg", erg.length, nE) + `</div>`;
  } else {
    html += leer("Keine Spieldaten", "Für diesen Verein liegen in der aktuellen Saison noch keine Daten vor.");
  }

  html += `<h2 class="abschnitt">Verein</h2>` + (cfg.website
    ? `<a class="club-link" href="${esc(cfg.website)}" target="_blank" rel="noopener"><span>Vereins-Website und Kontakte</span><span class="kachel-pfeil"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></span></a>`
    : `<div class="club-link aus"><span>Vereins-Website und Kontakte</span><span class="club-tag">to come</span></div>`);
  return html + `<p class="club-fuss">Spiele und Ergebnisse aus nuLiga</p>`;
}


// ------------------------------------------------------------ News

async function newsLaden() {
  if (zustand.news) return;
  zustand.news = "laedt";
  try { zustand.news = (await json("data/news/tennis.json")).eintraege || []; } catch { zustand.news = []; }
  if (zustand.seite === "start" || (zustand.seite === "tennis" && ["news", "uebersicht"].includes(zustand.tab))) zeigen();
}
function newsDatum(iso) {
  const d = new Date(iso), jetzt = new Date(), h = (jetzt - d) / 36e5;
  if (h < 1) return "gerade eben";
  if (h < 24) return `vor ${Math.floor(h)} Std.`;
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "short" });
}
function newsZeile(n, mitAnriss = true) {
  return `<a class="news" href="${esc(n.link)}" target="_blank" rel="noopener">
    <div class="news-kopf">${esc(n.quelle)} · ${newsDatum(n.datum)}${n.sprache === "en" ? " · EN" : ""}</div>
    <div class="news-titel">${esc(n.titel)}</div>${mitAnriss && n.anriss ? `<div class="news-text">${esc(n.anriss)}</div>` : ""}</a>`;
}
// zuerst 10 deutsche, darunter englische
function newsSortiert(typ) {
  const l = (zustand.news || []).filter((n) => typ === "alle" || n.typ === typ);
  return [...l.filter((n) => n.sprache === "de"), ...l.filter((n) => n.sprache !== "de")];
}
function newsStart() {
  newsLaden();
  if (!Array.isArray(zustand.news) || !zustand.news.length) return "";
  const de = newsSortiert("profi").filter((n) => n.sprache === "de").slice(0, 3);
  if (!de.length) return "";
  return `<h2 class="abschnitt">Profi-Tennis News</h2><div class="karte">${de.map((n) => newsZeile(n, false)).join("")}</div>
    <div class="mehr-zeile"><button class="mehr" data-oeffne="tennis" data-tab="news">Mehr anzeigen</button></div>`;
}
function newsTab() {
  newsLaden();
  if (zustand.news === "laedt" || !zustand.news) return leer("Lade News …");
  if (!zustand.news.length) return leer("Noch keine News", "Der Abruf läuft dreimal täglich.");
  const t = zustand.newsTyp;
  let html = `<div class="umschalter">${[["alle", "Alle"], ["profi", "Profi"], ["amateur", "Amateur"]].map(([k, n]) =>
    `<button data-news-typ="${k}" class="${t === k ? "an" : ""}">${n}</button>`).join("")}</div>`;
  const l = newsSortiert(t), de = l.filter((n) => n.sprache === "de"), en = l.filter((n) => n.sprache !== "de");
  const nd = 10 + 10 * (zustand.mehr.newsde || 0), ne = 10 + 10 * (zustand.mehr.newsen || 0);
  const kopf = (s) => `<h2 class="abschnitt klein">${s}</h2>`;
  const mehr = (k, rest) => rest > 0 ? `<div class="mehr-zeile"><button class="mehr" data-mehr="${k}">Weitere anzeigen</button></div>` : "";
  html += kopf("Deutsch") + (de.length ? `<div class="karte">${de.slice(0, nd).map((n) => newsZeile(n)).join("")}</div>` + mehr("newsde", de.length - nd) : leer("Keine Meldungen"));
  if (en.length) html += kopf("English") + `<div class="karte">${en.slice(0, ne).map((n) => newsZeile(n)).join("")}</div>` + mehr("newsen", en.length - ne);
  return html + `<p class="untertitel">Nur Schlagzeilen mit Link zur Original-Seite.</p>`;
}

// ------------------------------------------------------------ Tennis-Bereich

const TABS = {
  news: newsTab,
  uebersicht() {
    const d = daten();
    if (!saisonAuswahl().size) return leer("Noch keine Mannschaften für diese Saison", "", zurAuswahl);
    const alle = meine(d);
    let html = "";
    if (d.aktuell) {
      html += `<h2 class="abschnitt">Nächste Spiele</h2>` + naechsteDrei(alle, "naechste", false);
      const h = isoTag(heute());
      const letzte = alle.filter((x) => (gespielt(x.s) || x.s.status) && x.s.datum < h).reverse();
      if (letzte.length) html += `<h2 class="abschnitt">Letzte Ergebnisse</h2>` + liste("letzte", letzte, 3);
    } else {
      const letzte = alle.filter((x) => gespielt(x.s) || x.s.status).reverse();
      html += `<h2 class="abschnitt">Ergebnisse ${esc(d.saison)}</h2>`;
      html += letzte.length ? liste("letzte", letzte, 25) : leer("Keine Spiele", "Deine Mannschaften haben in dieser Saison nicht gespielt.");
    }
    return html + newsStart();
  },

  ergebnisse() {
    const d = daten(), sel = saisonAuswahl();
    if (!sel.size) return leer("Noch keine Mannschaften für diese Saison", "", zurAuswahl);
    let html = sortierKnoepfe("ergebnisse");
    if (sortierung("ergebnisse") === "datum") {
      const alle = meine(d).filter((x) => (gespielt(x.s) || x.s.status) && x.s.datum <= isoTag(heute())).reverse();
      if (!alle.length) return html + leer("Noch keine Ergebnisse");
      let tag = null;
      for (const x of alle) {
        if (x.s.datum !== tag) { if (tag) html += "</div>"; tag = x.s.datum; html += `<h2 class="abschnitt klein">${esc(langDatum(tag))}</h2><div class="karte">`; }
        html += paarung(x);
      }
      return html + "</div>";
    }
    for (const t of d.mannschaften.filter((m) => sel.has(m.id))) {
      const sp = d.spiele.filter((s) => s.mannschaften.includes(t.id) && (gespielt(s) || s.status) && s.datum <= isoTag(heute())).reverse();
      const stand = [t.rang ? `Platz ${t.rang}` : "", t.punkte ? `${t.punkte} Punkte` : ""].filter(Boolean).join(" · ");
      const basis = t.name.replace(/\s+(I{1,3}|IV|V|VI{0,3})$/, "");
      const klasse = (t.gruppe || t.ligaKurz || "").replace(new RegExp("^" + basis.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*"), "");
      const tabelle = t.tabelle ? `<a href="${esc(t.tabelle)}" target="_blank" rel="noopener">Tabelle</a>` : "Tabelle";
      html += `<h2 class="abschnitt team-titel">${esc(t.name)} · ${esc(t.verein.basis || t.verein.name)}</h2><div class="karte">`;
      html += sp.length ? sp.map((s) => paarung({ s, id: t.id, d }, { ohneTeam: true })).join("") : `<div class="paar"><div class="meta">Noch keine Ergebnisse.</div></div>`;
      html += `<div class="karte-fuss">${esc(klasse)}${stand ? ` · ${tabelle}: ${esc(stand)}` : t.tabelle ? ` · ${tabelle}` : ""}</div>`;
      html += `</div>`;
    }
    return html;
  },

  spiele() {
    const d = daten();
    if (!saisonAuswahl().size) return leer("Noch keine Mannschaften für diese Saison", "", zurAuswahl);
    const h = isoTag(heute());
    const e = meine(d).filter((x) => x.s.datum >= h && !gespielt(x.s));
    if (!e.length) return leer("Keine Spiele mehr", d.aktuell ? "In dieser Saison stehen keine weiteren Spiele an." : `${esc(d.saison)} ist abgeschlossen.`);
    let html = sortierKnoepfe("spiele");
    if (sortierung("spiele") === "mannschaft") return html + nachMannschaft(d, (t) => e.filter((x) => x.s.mannschaften.includes(t.id)).map((x) => ({ ...x, id: t.id })), "Keine weiteren Spiele.");
    let tag = null;
    for (const x of e) {
      if (x.s.datum !== tag) { if (tag) html += "</div>"; tag = x.s.datum; html += `<h2 class="abschnitt klein">${esc(langDatum(tag))}</h2><div class="karte">`; }
      html += paarung(x);
    }
    return html + "</div>";
  },

  teams() {
    const d = daten(), a = tAuswahl(), sel = saisonAuswahl();
    const vereinName = (id) => zustand.vereine?.find((v) => v.id === id)?.name
      || d.mannschaften.find((t) => t.verein.id === id)?.verein.name
      || zustand.verzeichnis.saisons.map((x) => x.vereine[id]?.name).find(Boolean)
      || `Verein ${id}`;
    if (!zustand.vereine) json("data/tennis/vereine.json").then((v) => { zustand.vereine = v.vereine; if (zustand.tab === "teams") zeigen(); }).catch(() => {});
    let html = `<p class="untertitel">Erst Vereine wählen, dann je Saison die Mannschaften. Die Saison wählst du oben.</p>`;

    html += `<h2 class="abschnitt">1. Vereine</h2><div class="karte">`;
    html += a.vereine.length ? a.vereine.map((v) => `<div class="wahl-zeile"><span class="name">${esc(vereinName(v))}</span>
        <button class="klein-knopf" data-verein-weg="${esc(v)}">Entfernen</button></div>`).join("") : `<div class="wahl-zeile leise">Noch kein Verein gewählt.</div>`;
    html += `<div class="suchfeld"><input type="search" id="vereinsuche" placeholder="Verein hinzufügen: Name oder Ort …" value="${esc(zustand.vereinSuche)}" autocomplete="off"></div>
      <div id="vereintreffer">${vereinTreffer()}</div></div>`;

    html += `<h2 class="abschnitt">2. Mannschaften ${esc(zustand.saison)}</h2>`;
    if (!a.vereine.length) html += leer("Zuerst einen Verein wählen");
    for (const v of a.vereine) {
      const teams = d.mannschaften.filter((t) => t.verein.id === v);
      html += `<div class="karte auswahl"><div class="bereich">${esc(vereinName(v))}</div>`;
      if (!d.vereineMitDaten.has(v)) {
        html += `<div class="wahl-zeile leise">Für diesen Verein liegen noch keine Daten vor. Sie kommen mit dem nächsten Abruf${localStorage.getItem(SPEICHER.token) ? "" : " (Sa/So 21 Uhr, Do 7 Uhr)"}.</div>`;
      } else if (!teams.length) {
        html += `<div class="wahl-zeile leise">Keine Mannschaften in dieser Saison.</div>`;
      }
      let bereich = null;
      for (const t of teams) {
        if (t.bereich && t.bereich !== bereich) { bereich = t.bereich; html += `<div class="unterbereich">${esc(bereich)}</div>`; }
        html += `<div class="team-zeile"><label><input type="checkbox" data-team="${esc(t.id)}" ${sel.has(t.id) ? "checked" : ""}>
          <div><div class="name">${esc(t.name)}</div><div class="gruppe">${esc(t.gruppe || t.ligaKurz || "")}${meldeSchnitt(d, t)}</div></div></label>
          ${t.meldeliste ? `<a class="meldeliste" href="${esc(t.meldeliste)}" target="_blank" rel="noopener">Meldeliste ›</a>` : ""}</div>`;
      }
      html += `</div>`;
    }
    if (!sel.size && d.mannschaften.length) {
      const andere = zustand.verzeichnis.saisons.find((s) => s.name !== zustand.saison && (a.mannschaften[s.name] || []).length);
      if (andere) html += `<div class="zeile-knoepfe"><button class="knopf zweit" data-uebernehmen="${esc(andere.name)}">Gleiche Mannschaften wie ${esc(andere.name)} wählen</button></div>`;
    }

    html += `<h2 class="abschnitt">Deine Auswahl</h2><div class="karte gesamt">`;
    if (!a.vereine.length) html += `<div class="wahl-zeile leise">Noch nichts gewählt.</div>`;
    for (const v of a.vereine) {
      const namen = d.mannschaften.filter((t) => t.verein.id === v && sel.has(t.id)).map((t) => t.name);
      html += `<div class="wahl-zeile"><div><div class="name">${esc(vereinName(v))}</div><div class="gruppe">${namen.length ? esc(namen.join(", ")) : "keine Mannschaft in " + esc(zustand.saison)}</div></div></div>`;
    }
    const andere = Object.entries(a.mannschaften).filter(([s, ids]) => s !== zustand.saison && ids.length).map(([s, ids]) => `${s}: ${ids.length}`);
    if (andere.length) html += `<div class="wahl-zeile leise">Andere Saisons: ${esc(andere.join(" · "))} Mannschaften</div>`;
    html += `</div>`;

    const token = localStorage.getItem(SPEICHER.token);
    html += `<div class="karte"><details ${token ? "" : "open"}><summary>Speichern und Abruf</summary><div class="einstellungen">
      ${token ? "Deine Auswahl wird automatisch im Projekt gespeichert. Neue Vereine werden sofort abgerufen (dauert ein paar Minuten)."
        : "Ohne GitHub-Schlüssel gilt die Auswahl nur auf diesem Gerät, und neu gewählte Vereine werden nicht abgerufen. Schlüssel: fein abgestuftes Token nur für <b>" + esc(REPO.owner + "/" + REPO.name) + "</b> mit „Contents“ und „Actions“: Lesen und Schreiben."}
      <input type="password" id="token" placeholder="github_pat_…" value="${token ? "••••••••" : ""}" autocomplete="off">
      <div class="zeile-knoepfe"><button class="knopf zweit" id="token-sichern">Schlüssel sichern</button>
      ${token ? `<button class="knopf zweit" id="token-weg">Entfernen</button>` : ""}</div>
      Automatischer Abruf Sa und So 21 Uhr, Do 7 Uhr. Quelle: nuLiga Hamburger Tennis-Verband.<br>App-Version ${VERSION}
    </div></details></div>`;
    return html;
  },

  analyse() {
    const d = daten();
    if (!saisonAuswahl().size) return leer("Noch keine Mannschaften für diese Saison", "", zurAuswahl);
    const h = isoTag(heute());
    const gesp = meine(d).filter((x) => x.s.matchpunkte && x.s.datum <= h);
    if (!gesp.length) return leer("Noch keine Ergebnisse", "Die Analyse startet mit dem ersten gespielten Spieltag.");
    const montag = (iso) => { const t = tagDatum(iso); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return isoTag(t); };
    const wochen = [...new Set(gesp.map((x) => montag(x.s.datum)))].sort();
    const i = Math.min(Math.max(zustand.analyseWoche ?? wochen.length - 1, 0), wochen.length - 1);
    zustand.analyseWoche = i;
    const spiele = gesp.filter((x) => montag(x.s.datum) === wochen[i]);
    const tage = [...new Set(spiele.map((x) => x.s.datum))].sort();
    const titel = tage.length <= 2 ? tage.map(kurzDatum).join(" und ") : `${kurzDatum(tage[0])} bis ${kurzDatum(tage[tage.length - 1])}`;
    let html = `<div class="woche-nav">
      <button data-woche="-1" ${i ? "" : "disabled"} aria-label="Woche davor">‹</button>
      <div class="woche-titel"><strong>${esc(titel)}</strong><span>${spiele.length} ${spiele.length === 1 ? "Spiel" : "Spiele"} deiner Teams</span></div>
      <button data-woche="1" ${i < wochen.length - 1 ? "" : "disabled"} aria-label="Woche danach">›</button></div>
      <p class="untertitel">${STERN} Überraschung: Gewonnen hat, wer nach LK schwächer war. Kleinere LK ist stärker.</p>`;

    const mitLk = spiele.map((x) => ({ x, lk: lkSchnitt(d, x.s) }));
    if (!mitLk.some((o) => o.lk)) return html + leer("Spielberichte fehlen noch", "Sie kommen mit dem nächsten Abruf.");
    const paare = (t) => t.split(":").map(Number);
    const abstand = (t) => { if (!t) return 99; const [a, b] = paare(t); return Math.abs(a - b); };
    const block = (titel, zeilen, leerText) => `<h2 class="abschnitt">${titel}</h2>` +
      (zeilen.length ? `<div class="karte">${zeilen.join("")}</div>` : `<div class="karte"><div class="paar"><div class="meta">${esc(leerText)}</div></div></div>`);

    const teamUeb = mitLk.map((o) => ({ ...o, u: ueberraschung(o.x.s, o.lk) })).filter((o) => o.u > 0).sort((a, b) => b.u - a.u).slice(0, 3);
    html += block("Team-Überraschungen", teamUeb.map((o) => paarung(o.x)), "Diesmal haben alle Favoriten gewonnen.");

    const knappT = [...mitLk].sort((a, b) => abstand(a.x.s.matchpunkte) - abstand(b.x.s.matchpunkte)
      || abstand(a.x.s.saetze) - abstand(b.x.s.saetze) || abstand(a.x.s.spiele) - abstand(b.x.s.spiele)).slice(0, 3);
    html += block("Knappste Teamspiele", knappT.map((o) => paarung(o.x)), "Keine Spiele.");

    // Einzel aus den Spielberichten
    const einzel = [];
    for (const { x } of mitLk) {
      for (const e of d.berichte?.[x.s.id]?.einzel || []) {
        if (!e.mp || !e.heim[0] || !e.gast[0]) continue;
        const heimSieg = e.mp === "1:0";
        const sieger = heimSieg ? e.heim[0] : e.gast[0], verlierer = heimSieg ? e.gast[0] : e.heim[0];
        const ls = lkZahl(sieger.lk), lv = lkZahl(verlierer.lk);
        const saetze = e.saetze.map(paare);
        const spielDiff = Math.abs(saetze.slice(0, 2).reduce((a, [p, q]) => a + p - q, 0));
        einzel.push({ x, e, heimSieg, u: ls != null && lv != null && ls - lv >= 0.5 ? ls - lv : 0, knapp: [saetze.length >= 3 ? 0 : 1, spielDiff] });
      }
    }
    const einzelZeile = (o) => {
      const { s, id } = o.x, v = sicht(s, id), unsere = v.heim ? "heim" : "gast";
      const gewonnen = (unsere === "heim") === o.heimSieg;
      const name = (p) => `${esc(p.name.split(", ").reverse().join(" "))}${p.lk ? ` <span class="lk-wert">LK ${esc(p.lk)}</span>` : ""}`;
      const tag = s.bericht ? "a" : "div";
      return `<${tag} class="paar" ${s.bericht ? `href="${esc(s.bericht)}" target="_blank" rel="noopener"` : ""}>
        <div class="wann"><div class="dat">${esc(kurzDatum(s.datum))}</div><div class="zeit">Einzel</div></div>
        <div class="links"><div class="team">${esc(teamLabel(o.x.d, id))}</div>
        <div class="teams"><span class="${o.heimSieg ? "eigen" : ""}">${name(o.e.heim[0])}</span> – <span class="${o.heimSieg ? "" : "eigen"}">${name(o.e.gast[0])}</span></div>
        <div class="meta">${esc(s.heim.name)} – ${esc(s.gast.name)}</div></div>
        <div class="rechts"><div class="mp klein ${gewonnen ? "sieg" : "niederlage"}">${o.u ? STERN : ""}${gewonnen ? "Sieg" : "Niederlage"}</div><div class="detail">${esc(o.e.saetze.join(" "))}</div></div></${tag}>`;
    };
    const einzelUeb = einzel.filter((o) => o.u > 0).sort((a, b) => b.u - a.u).slice(0, 3);
    html += block("Einzel-Überraschungen", einzelUeb.map(einzelZeile), "Keine Überraschung im Einzel.");
    const knappE = [...einzel].sort((a, b) => a.knapp[0] - b.knapp[0] || a.knapp[1] - b.knapp[1]).slice(0, 3);
    html += block("Knappste Einzel", knappE.map(einzelZeile), "Keine Einzel.");
    return html;
  },

  spieler() {
    let html = `<div class="suchfeld gross"><input type="search" id="spielersuche" placeholder="Spieler suchen …" value="${esc(zustand.suche)}" autocomplete="off"></div>`;
    if (!zustand.spielerIndex) {
      spielerIndexLaden();
      return html + `<div class="leer">Spielberichte werden geladen …</div>`;
    }
    if (zustand.spieler) return html + spielerSeite(zustand.spieler);
    return html + `<div id="spielertreffer">${spielerTreffer()}</div>`;
  },
};

// ------------------------------------------------------------ Sortierung (Spiele/Ergebnisse)

const sortierung = (tab) => localStorage.getItem("dabei.sort-" + tab) || (tab === "spiele" ? "datum" : "mannschaft");
function sortierKnoepfe(tab) {
  const s = sortierung(tab);
  return `<div class="sortierung" role="group" aria-label="Sortierung">
    <button data-sort="${tab}:datum" class="${s === "datum" ? "an" : ""}">Nach Datum</button>
    <button data-sort="${tab}:mannschaft" class="${s === "mannschaft" ? "an" : ""}">Nach Mannschaft</button></div>`;
}
function nachMannschaft(d, eintraegeVon, leerText) {
  let html = "";
  for (const t of d.mannschaften.filter((m) => saisonAuswahl(d.saison).has(m.id))) {
    const e = eintraegeVon(t);
    html += `<h2 class="abschnitt team-titel">${esc(t.name)} · ${esc(t.verein.basis || t.verein.name)}</h2><div class="karte">`;
    html += e.length ? e.map((x) => paarung(x, { ohneTeam: true })).join("") : `<div class="paar"><div class="meta">${esc(leerText)}</div></div>`;
    html += `</div>`;
  }
  return html;
}

// ------------------------------------------------------------ Vereinssuche

function vereinTreffer() {
  const q = zustand.vereinSuche.trim().toLowerCase();
  if (q.length < 2) return "";
  if (!zustand.vereine) return `<div class="wahl-zeile leise">Lade Vereinsliste …</div>`;
  const gew = new Set(tAuswahl().vereine);
  const t = zustand.vereine.filter((v) => `${v.name} ${v.ort} ${v.nr}`.toLowerCase().includes(q)).slice(0, 25);
  if (!t.length) return `<div class="wahl-zeile leise">Kein Verein gefunden.</div>`;
  return t.map((v) => `<label class="wahl-zeile treffer"><input type="checkbox" data-verein="${esc(v.id)}" ${gew.has(v.id) ? "checked" : ""}>
    <div><div class="name">${esc(v.name)}</div><div class="gruppe">${esc(v.ort)} · Nr. ${esc(v.nr)}</div></div></label>`).join("");
}

// ------------------------------------------------------------ Spielersuche

async function spielerIndexLaden() {
  if (zustand.indexLaedt) return;
  zustand.indexLaedt = true;
  const index = new Map();
  for (const e of zustand.verzeichnis?.saisons || []) {
    if (!e.berichte) continue;
    const [d, b] = await Promise.all([saisonLaden(e.name), json(e.berichte).catch(() => ({}))]);
    const nachId = new Map(d.spiele.filter((s) => s.id).map((s) => [s.id, s]));
    for (const [mid, ber] of Object.entries(b)) {
      const s = nachId.get(mid);
      if (!s) continue;
      for (const [art, spiele] of [["Einzel", ber.einzel], ["Doppel", ber.doppel]]) {
        for (const sp of spiele) {
          const [a, bb] = (sp.mp || "0:0").split(":").map(Number);
          for (const seite of ["heim", "gast"]) {
            const gegen = seite === "heim" ? "gast" : "heim";
            const sieg = sp.mp ? (seite === "heim" ? a > bb : bb > a) : null;
            for (const p of sp[seite]) {
              const key = p.id || p.name;
              if (!index.has(key)) index.set(key, { key, name: p.name, lk: p.lk, eintraege: [] });
              const eintrag = index.get(key);
              eintrag.eintraege.push({
                saison: e.name, datum: s.datum, art, sieg, bericht: s.bericht, lk: p.lk,
                team: s[seite].name, gegnerTeam: s[gegen].name,
                partner: sp[seite].filter((q) => (q.id || q.name) !== key).map((q) => q.name),
                gegner: sp[gegen].map((q) => q.name),
                saetze: sp.saetze.map((x) => (seite === "heim" ? x : x.split(":").reverse().join(":"))),
              });
            }
          }
        }
      }
    }
  }
  for (const p of index.values()) {
    p.eintraege.sort((x, y) => y.datum.localeCompare(x.datum));
    p.lk = p.eintraege.find((x) => x.lk)?.lk || "";
  }
  zustand.spielerIndex = [...index.values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
  zustand.indexLaedt = false;
  if (zustand.seite === "tennis" && zustand.tab === "spieler") zeigen();
}

function spielerTreffer() {
  const q = zustand.suche.trim().toLowerCase();
  if (!zustand.spielerIndex.length) return leer("Noch keine Spielberichte", "Sie werden beim Abruf für deine gewählten Mannschaften geholt.");
  if (q.length < 2) return `<p class="untertitel">${zustand.spielerIndex.length} Spieler aus den Spielberichten deiner Mannschaften, alle Saisons. Mindestens zwei Buchstaben eingeben.</p>`;
  const t = zustand.spielerIndex.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 40);
  if (!t.length) return `<div class="leer">Niemand gefunden.</div>`;
  return `<div class="karte">${t.map((p) => {
    const teams = [...new Set(p.eintraege.map((e) => e.team))];
    return `<button class="spieler-zeile" data-spieler="${esc(p.key)}"><div><div class="name">${esc(p.name)}</div><div class="gruppe">${esc(teams.slice(0, 3).join(", "))}${p.lk ? " · LK " + esc(p.lk) : ""}</div></div><span class="zahl">${p.eintraege.length}</span><i>›</i></button>`;
  }).join("")}</div>`;
}

function spielerSeite(key) {
  const p = zustand.spielerIndex.find((x) => x.key === key);
  if (!p) return "";
  const bilanz = (art) => { const e = p.eintraege.filter((x) => x.art === art && x.sieg !== null); return `${e.filter((x) => x.sieg).length}:${e.filter((x) => !x.sieg).length}`; };
  let html = `<button class="zurueck-link" data-spieler-weg>‹ Alle Spieler</button>
    <div class="karte spieler-kopf"><h4>${esc(p.name)}</h4><div class="gruppe">${p.lk ? "LK " + esc(p.lk) + " · " : ""}Siege:Niederlagen Einzel ${bilanz("Einzel")} · Doppel ${bilanz("Doppel")}</div></div>`;
  let saison = null;
  for (const e of p.eintraege) {
    if (e.saison !== saison) { if (saison) html += `</div>`; saison = e.saison; html += `<h2 class="abschnitt">${esc(saison)}</h2><div class="karte">`; }
    const tag = e.bericht ? "a" : "div";
    html += `<${tag} class="paar" ${e.bericht ? `href="${esc(e.bericht)}" target="_blank" rel="noopener"` : ""}>
      <div class="wann"><div class="dat">${esc(kurzDatum(e.datum))}</div><div class="zeit">${e.art}</div></div>
      <div class="links"><div class="teams">${e.partner.length ? `mit ${esc(e.partner.join(", "))}, ` : ""}gegen ${esc(e.gegner.join(" / "))}</div>
      <div class="meta">${esc(e.team)} – ${esc(e.gegnerTeam)}</div></div>
      <div class="rechts"><div class="mp ${e.sieg === null ? "" : e.sieg ? "sieg" : "niederlage"}">${e.sieg === null ? "–" : e.sieg ? "S" : "N"}</div><div class="detail">${esc(e.saetze.join(" "))}</div></div></${tag}>`;
  }
  return html + (saison ? `</div>` : "");
}

// ------------------------------------------------------------ Einstellungen: Vereinsfarben

const FARBEN = [
  { name: "Grün (Standard)", schrift: "#2f7d32", grund: "#f4f5f2" },
  { name: "Blau (z. B. Klipper)", schrift: "#1b3a6b", grund: "#e9f0f8" },
  { name: "Rot", schrift: "#a52a2a", grund: "#f9efee" },
  { name: "Schwarz-Weiß", schrift: "#1d1d1f", grund: "#f2f2f4" },
  { name: "Orange", schrift: "#b8551b", grund: "#fbf2ea" },
  { name: "Lila", schrift: "#5b3a8c", grund: "#f2eef8" },
];
const farben = () => JSON.parse(localStorage.getItem("dabei.farben") || "null") || FARBEN[0];

function farbenAnwenden(f) {
  const r = document.documentElement.style;
  if (!f || matchMedia("(prefers-color-scheme: dark)").matches) { ["--akzent", "--grund", "--akzent-hell", "--pfeil"].forEach((k) => r.removeProperty(k)); return; }
  r.setProperty("--akzent", f.schrift); r.setProperty("--grund", f.grund);
  r.setProperty("--akzent-hell", `color-mix(in srgb, ${f.schrift} 12%, white)`);
  r.setProperty("--pfeil", `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8'><path d='M1 1l5 5 5-5' fill='none' stroke='${f.schrift}' stroke-width='2'/></svg>`)}")`);
}
function farbenSetzen(f) {
  if (f.schrift === FARBEN[0].schrift && f.grund === FARBEN[0].grund) localStorage.removeItem("dabei.farben");
  else localStorage.setItem("dabei.farben", JSON.stringify({ schrift: f.schrift, grund: f.grund }));
  farbenAnwenden(JSON.parse(localStorage.getItem("dabei.farben") || "null"));
  zeigen();
}

function einstellungen() {
  const f = farben();
  let html = `<h2 class="abschnitt">Teams</h2><div class="karte">
    <button class="einst-zeile" data-tab="teams">${ICON.tennis}<span>Tennis: Vereine und Mannschaften</span><i>›</i></button></div>
    <h2 class="abschnitt">Farben</h2><p class="untertitel">Überschriften in deiner Vereinsfarbe, dazu ein passender Hintergrund.</p><div class="karte">`;
  for (const [i, v] of FARBEN.entries()) {
    const an = v.schrift === f.schrift && v.grund === f.grund;
    html += `<button class="farb-zeile" data-farbe="${i}"><span class="farb-muster" style="background:${v.grund};border-color:${v.schrift}"><span style="background:${v.schrift}"></span></span>
      <span class="farb-name" style="color:${v.schrift}">${esc(v.name)}</span>${an ? `<span class="haken">✓</span>` : ""}</button>`;
  }
  html += `</div><h2 class="abschnitt">Eigene Farben</h2><div class="karte">
    <label class="farb-wahl">Schrift und Überschriften<input type="color" id="farbe-schrift" value="${esc(f.schrift)}"></label>
    <label class="farb-wahl">Hintergrund<input type="color" id="farbe-grund" value="${esc(f.grund)}"></label></div>
    <div class="zeile-knoepfe"><button class="knopf zweit" id="farben-zuruecksetzen">Farbeinstellungen zurücksetzen</button></div>
    <p class="untertitel">Im dunklen Modus des iPhones bleiben die dunklen Standardfarben.</p>
    <h2 class="abschnitt">Über dabei.</h2><div class="karte ueber">
      <p><strong>dabei.</strong> bringt Menschen im Amateursport zusammen. Für alle, die ihren Verein lieben, am Platz stehen und nichts verpassen wollen.</p>
      <p>Spielpläne und Ergebnisse deiner Mannschaften auf einen Blick, damit du öfter dabei bist: als Fan, als Familie, als Teamkollegin oder Teamkollege. Die Leidenschaft gehört den Vereinen und den vielen Ehrenamtlichen, die Sport vor Ort möglich machen.</p></div>
    <h2 class="abschnitt">Impressum</h2><div class="karte ueber">
      <p>Andreas von Buchwaldt<br>Nur zur privaten Nutzung. Jede Haftung ist ausgeschlossen.</p>
      <p class="leise">Daten: nuLiga, Hamburger Tennis-Verband. Alle Angaben ohne Gewähr.</p></div>`;
  return html;
}

// ------------------------------------------------------------ Anzeige

// ------------------------------------------------------------ Per WhatsApp einladen

let teilbar = [];
const TEILEN_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20.5 5.3 16A8.5 8.5 0 1 1 8.4 19z"/><path d="M9 9.2c.3 2.6 2.6 5 5.3 5.6l1.2-1.3-1.8-1-1 .8c-.9-.4-1.8-1.3-2.2-2.2l.8-1-1-1.8z" fill="currentColor" stroke="none"/></svg>`;
const SAETZE_ERGEBNIS = [
  "Moin! Starkes Ergebnis, Glückwunsch!",
  "Moin! Knapp war's, nächstes Mal!",
  "Moin! Hast du's gesehen?",
];
const SAETZE = [
  "Moin! Interessiert? Auch Lust, mal eine Weile zuzuschauen?",
  "Moin! Da spielen wir. Fans sind willkommen!",
  "Moin! Brauchen dringend Verstärkung. Lust mitzuspielen?",
];

function teilenOeffnen(e, ergebnis = false) {
  const { s, id, d } = e, v = sicht(s, id);
  const team = d.team.get(id);
  const saetze = ergebnis ? SAETZE_ERGEBNIS : SAETZE;
  const kopf = ergebnis
    ? `🎾 ${kurzDatum(s.datum)}\n${s.heim.name} – ${s.gast.name}${team ? ` (${team.name})` : ""}\nErgebnis ${s.matchpunkte}${s.saetze ? ` (Sätze ${s.saetze}${s.spiele ? ", Spiele " + s.spiele : ""})` : ""}`
    : `🎾 ${kurzDatum(s.datum)}${s.zeit ? ", " + s.zeit + " Uhr" : ""}\n${s.heim.name} – ${s.gast.name}${team ? ` (${team.name})` : ""}` +
      (s.halle ? `\nHalle: ${s.halle}` : "") + (!v.heim && v.die.adresse ? `\n📍 ${v.die.adresse}` : "");
  const box = document.createElement("div");
  box.className = "blatt-hinter";
  box.innerHTML = `<div class="blatt" role="dialog" aria-label="Per WhatsApp ${ergebnis ? "teilen" : "einladen"}">
    <div class="blatt-titel">Per WhatsApp ${ergebnis ? "teilen" : "einladen"}</div>
    <div class="blatt-vorschau">${esc(kopf).replace(/\n/g, "<br>")}</div>
    ${saetze.map((t, i) => `<button class="blatt-satz" data-satz="${i}">${esc(t)}</button>`).join("")}
    <button class="blatt-abbrechen">Abbrechen</button></div>`;
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (ev.target === box || b?.classList.contains("blatt-abbrechen")) return box.remove();
    if (!b) return;
    const i = +b.dataset.satz;
    window.open(`https://wa.me/?text=${encodeURIComponent(saetze[i] + "\n\n" + kopf)}`, "_blank");
    box.remove();
  });
  document.body.appendChild(box);
}

function zeigen() {
  teilbar = [];
  const inTennis = zustand.seite === "tennis", inEinst = zustand.seite === "einstellungen", inClub = zustand.seite === "club";
  document.body.classList.toggle("start", !inTennis);
  $("#zurueck").hidden = !inTennis && !inEinst;
  const mo = $("#modus"); if (mo) mo.hidden = inTennis || inEinst;
  document.querySelectorAll("#modus button").forEach((b) => b.setAttribute("aria-pressed", (b.dataset.modus === "club") === inClub));
  $("#bereich").innerHTML = inTennis ? `${ICON.tennis}<span>Tennis</span>` : inEinst ? "<span>Einstellungen</span>" : "";
  const sel = $("#saison");
  sel.hidden = !inTennis || !zustand.verzeichnis;
  if (!sel.hidden) sel.innerHTML = zustand.verzeichnis.saisons.map((x) => `<option value="${esc(x.name)}" ${x.name === zustand.saison ? "selected" : ""}>${esc(x.name)}${x.aktuell ? " (aktuell)" : ""}</option>`).join("");
  const d = inTennis ? daten() : aktuelleDaten();
  const stand = inClub && zustand.club?.f ? { stand: zustand.club.f.stand } : d;
  $("#stand").textContent = stand?.stand ? `Stand ${new Date(stand.stand).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}, ${new Date(stand.stand).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr` : "";

  if (!zustand.verzeichnis) $("#inhalt").innerHTML = leer("Noch keine Daten", "Der erste Abruf ist noch nicht gelaufen.");
  else if (inEinst) $("#inhalt").innerHTML = einstellungen();
  else if (inClub) $("#inhalt").innerHTML = clubSeite();
  else if (!inTennis) $("#inhalt").innerHTML = startseite();
  else if (!d) { $("#inhalt").innerHTML = leer("Lade …"); saisonLaden(zustand.saison).then(zeigen); }
  else $("#inhalt").innerHTML = (TABS[zustand.tab] || TABS.uebersicht)();
  document.querySelectorAll(".leiste button").forEach((b) => b.setAttribute("aria-selected", inTennis && b.dataset.tab === zustand.tab));
}

// Erste Ansicht der Tennis-Übersicht: so viele Spiele, dass "weitere anzeigen" unten noch zu sehen ist
function passendMachen() {
  const unten = window.innerHeight - ($(".leiste")?.offsetHeight || 0) - 8;
  zeigen.passt = true;
  try {
    for (let i = 0; i < 12; i++) {
      const k = $('[data-mehr="naechste"]');
      if (!k) break;
      const r = k.getBoundingClientRect().bottom + window.scrollY;
      if (r <= unten || (zustand.anfang || 8) <= 2) break;
      zustand.anfang = (zustand.anfang || 8) - 1;
      zeigen();
    }
  } finally { zeigen.passt = false; }
}

function melden(text, ms = 3500) {
  const m = $("#meldung"); m.textContent = text; m.hidden = false;
  clearTimeout(melden.t); melden.t = setTimeout(() => (m.hidden = true), ms);
}

// ------------------------------------------------------------ Navigation

function gehe(seite, tab = zustand.tab, verlauf = true) {
  if (!TABS[tab]) tab = "uebersicht";
  zustand.seite = seite; zustand.tab = tab; zustand.mehr = {};
  if (seite === "start" || seite === "club") localStorage.setItem(SPEICHER.modus, seite === "club" ? "club" : "sport");
  if (tab !== "spieler") zustand.spieler = null;
  if (verlauf) history.pushState({ seite, tab }, "", seite === "tennis" ? `#tennis-${tab}` : `#${seite}`);
  zeigen(); window.scrollTo(0, 0);
}
function ausHash() {
  const h = location.hash.slice(1);
  if (h.startsWith("tennis-") && TABS[h.slice(7)]) return { seite: "tennis", tab: h.slice(7) };
  if (h === "einstellungen") return { seite: "einstellungen", tab: "uebersicht" };
  if (h === "club" || (!h && modus() === "club")) return { seite: "club", tab: "uebersicht" };
  return { seite: "start", tab: "uebersicht" };
}
window.addEventListener("popstate", (e) => { const z = e.state || ausHash(); gehe(z.seite, z.tab, false); });

// ------------------------------------------------------------ GitHub

async function gh(pfad, opt = {}) {
  const token = localStorage.getItem(SPEICHER.token);
  if (!token) throw new Error("kein-token");
  const r = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}${pfad}`, {
    ...opt, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", ...(opt.headers || {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.status === 204 ? null : r.json();
}

function auswahlSpeichernSpaeter(abrufDanach = false) {
  if (!localStorage.getItem(SPEICHER.token)) return;
  clearTimeout(auswahlSpeichernSpaeter.t);
  auswahlSpeichernSpaeter.abruf ||= abrufDanach;
  auswahlSpeichernSpaeter.t = setTimeout(async () => {
    const abruf = auswahlSpeichernSpaeter.abruf; auswahlSpeichernSpaeter.abruf = false;
    try {
      const alt = await gh("/contents/config/auswahl.json");
      const inhalt = JSON.stringify({ hinweis: "Auswahl der App. tennis.vereine: nuLiga-Vereins-IDs (werden abgerufen). tennis.mannschaften: je Saison die nuLiga-Team-IDs (für Spielberichte, später Push).", ...zustand.auswahl }, null, 2) + "\n";
      await gh("/contents/config/auswahl.json", { method: "PUT", body: JSON.stringify({
        message: "Auswahl aus der App", sha: alt.sha, content: btoa(String.fromCharCode(...new TextEncoder().encode(inhalt))) }) });
      if (abruf) await abrufStarten(); else melden("Auswahl gespeichert.", 1800);
    } catch (e) { melden(`Speichern im Projekt fehlgeschlagen (${e.message}). Auf dem Gerät ist sie gesichert.`, 5000); }
  }, 1500);
}

async function abrufStarten() {
  const knopf = $("#neu"); knopf.classList.add("dreht");
  const vorher = zustand.verzeichnis?.stand;
  try {
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
    melden("Hole aktuelle Ergebnisse von nuLiga …", 240000);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      try { const v = await json("data/tennis/saisons.json"); if (v.stand !== vorher) { await laden(); melden("Aktuell. Einzelergebnisse folgen gleich im Hintergrund.", 4000); return; } } catch {}
    }
    melden("Der Abruf braucht länger. Später nochmal tippen.", 5000);
  } catch (e) { melden(`Abruf nicht möglich (${e.message}).`, 5000); }
  finally { knopf.classList.remove("dreht"); }
}

async function aktualisieren() {
  if (!localStorage.getItem(SPEICHER.token)) {
    const k = $("#neu"); k.classList.add("dreht"); await laden(); k.classList.remove("dreht");
    return melden("Neu geladen. Für einen frischen nuLiga-Abruf den GitHub-Schlüssel hinterlegen (Einstellungen → Teams).", 5000);
  }
  abrufStarten();
}

async function vereineNeuLaden() {
  zustand.cache = {}; zustand.spielerIndex = null;
  await saisonLaden(zustand.verzeichnis.aktuell); await saisonLaden(zustand.saison);
}

// ------------------------------------------------------------ Ereignisse

$(".leiste")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) gehe("tennis", b.dataset.tab); });
$("#neu")?.addEventListener("click", aktualisieren);
$("#einst")?.addEventListener("click", () => gehe("einstellungen", "uebersicht"));
$("#zurueck")?.addEventListener("click", () => (zustand.seite === "tennis" && zustand.tab === "teams" ? gehe("einstellungen", "uebersicht") : gehe(zustand.seite === "einstellungen" ? heimSeite() : "start")));
$("#home")?.addEventListener("click", (e) => { e.preventDefault(); gehe(heimSeite()); });
$("#modus")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) gehe(b.dataset.modus === "club" ? "club" : "start"); });
$("#saison")?.addEventListener("change", async (e) => {
  zustand.saison = e.target.value; zustand.mehr = {}; zustand.spieler = null; zustand.analyseWoche = null;
  await saisonLaden(zustand.saison); zeigen(); window.scrollTo(0, 0);
});

$("#inhalt")?.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "farbe-schrift" || t.id === "farbe-grund") {
    farbenSetzen({ schrift: $("#farbe-schrift").value, grund: $("#farbe-grund").value });
  } else if (t.dataset.sport) {
    const s = sportartenAufStart(); t.checked ? s.add(t.dataset.sport) : s.delete(t.dataset.sport);
    localStorage.setItem(SPEICHER.sportarten, JSON.stringify([...s])); zeigen();
  } else if (t.dataset.team) {
    const ids = saisonAuswahl(); t.checked ? ids.add(t.dataset.team) : ids.delete(t.dataset.team);
    tAuswahl().mannschaften[zustand.saison] = [...ids]; auswahlMerken(); zustand.spielerIndex = null;
  } else if (t.dataset.verein) {
    const id = t.dataset.verein;
    if (t.checked && !tAuswahl().vereine.includes(id)) tAuswahl().vereine.push(id);
    if (!t.checked) tAuswahl().vereine = tAuswahl().vereine.filter((x) => x !== id);
    localStorage.setItem(SPEICHER.auswahl, JSON.stringify(zustand.auswahl));
    auswahlSpeichernSpaeter(t.checked);
    await vereineNeuLaden(); zustand.vereinSuche = ""; zeigen();
    if (t.checked) melden(localStorage.getItem(SPEICHER.token) ? "Verein hinzugefügt, Daten werden geholt …" : "Verein hinzugefügt. Daten kommen mit dem nächsten Abruf.", 4000);
  }
});

$("#inhalt")?.addEventListener("input", (e) => {
  if (e.target.id === "vereinsuche") { zustand.vereinSuche = e.target.value; $("#vereintreffer").innerHTML = vereinTreffer(); }
  if (e.target.id === "spielersuche") {
    zustand.suche = e.target.value;
    const el = $("#spielertreffer");
    if (el) el.innerHTML = spielerTreffer();
    else { zustand.spieler = null; zeigen(); const f = $("#spielersuche"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  }
});

$("#inhalt")?.addEventListener("click", async (e) => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.farbe) farbenSetzen(FARBEN[+t.dataset.farbe]);
  else if (t.dataset.newsTyp) { zustand.newsTyp = t.dataset.newsTyp; zeigen(); }
  else if (t.dataset.sort) { const [tab, art] = t.dataset.sort.split(":"); localStorage.setItem("dabei.sort-" + tab, art); zeigen(); }
  else if (t.id === "farben-zuruecksetzen") { farbenSetzen(FARBEN[0]); melden("Farben zurückgesetzt."); }
  else if (t.hasAttribute("data-sportwahl")) { zustand.sportwahlOffen = !zustand.sportwahlOffen; zeigen(); }
  else if (t.dataset.oeffne) gehe("tennis", t.dataset.tab || "uebersicht");
  else if (t.dataset.tab) gehe("tennis", t.dataset.tab);
  else if (t.dataset.mehr) { zustand.mehr[t.dataset.mehr] = (zustand.mehr[t.dataset.mehr] || 0) + 1; const y = window.scrollY; zeigen(); window.scrollTo(0, y); }
  else if (t.dataset.weniger) { zustand.mehr[t.dataset.weniger] = 0; zeigen(); }
  else if (t.dataset.teilen) { e.preventDefault(); teilenOeffnen(teilbar[+t.dataset.teilen]); }
  else if (t.dataset.teilenErg) { e.preventDefault(); teilenOeffnen(teilbar[+t.dataset.teilenErg], true); }
  else if (t.dataset.woche) { zustand.analyseWoche += +t.dataset.woche; zeigen(); }
  else if (t.dataset.vereinWeg) {
    tAuswahl().vereine = tAuswahl().vereine.filter((x) => x !== t.dataset.vereinWeg); auswahlMerken();
    await vereineNeuLaden(); zeigen();
  } else if (t.dataset.uebernehmen) {
    const quelle = await saisonLaden(t.dataset.uebernehmen), d = daten();
    const namen = new Set(quelle.mannschaften.filter((m) => saisonAuswahl(quelle.saison).has(m.id)).map((m) => m.verein.id + "|" + m.name));
    tAuswahl().mannschaften[zustand.saison] = d.mannschaften.filter((m) => namen.has(m.verein.id + "|" + m.name)).map((m) => m.id);
    auswahlMerken(); zeigen();
  } else if (t.dataset.spieler) { zustand.spieler = t.dataset.spieler; zeigen(); window.scrollTo(0, 0); }
  else if (t.hasAttribute("data-spieler-weg")) { zustand.spieler = null; zeigen(); }
  else if (t.id === "token-sichern") {
    const v = $("#token").value.trim();
    if (v && !v.startsWith("•")) { localStorage.setItem(SPEICHER.token, v); melden("Schlüssel gesichert."); auswahlSpeichernSpaeter(); zeigen(); }
  } else if (t.id === "token-weg") { localStorage.removeItem(SPEICHER.token); melden("Schlüssel entfernt."); zeigen(); }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) laden(); });

{ const z = ausHash(); zustand.seite = z.seite; zustand.tab = z.tab; history.replaceState(z, "", z.seite === "tennis" ? `#tennis-${z.tab}` : `#${z.seite}`); }
{ const v = $("#version"); if (v) v.textContent = `Version ${VERSION}`; }
// Begrüßung beim Öffnen (einmal je Sitzung)
if (!sessionStorage.getItem("dabei.begruesst")) {
  sessionStorage.setItem("dabei.begruesst", "1");
  const b = document.createElement("div");
  b.className = "begruessung";
  b.innerHTML = `<div class="begruessung-logo">dabei<span>.</span></div><div class="begruessung-text">Mehr erleben. Nichts verpassen.</div>`;
  document.body.appendChild(b);
  b.addEventListener("click", () => b.remove());
  setTimeout(() => b.classList.add("weg"), 2000);
  setTimeout(() => b.remove(), 2500);
}
laden();
