#!/usr/bin/env python3
"""Abruf-Dienst: liest die nuLiga-Vereinsseiten (Mannschaften + Begegnungen)
Nur Python-Standardbibliothek.

Schreibt data/saison/<saison>.json und data/saisons.json (Verzeichnis).
Aufruf:  python3 scraper/abruf.py            (holt live von nuLiga)
         python3 scraper/abruf.py --lokal DIR (liest clubTeams.html / clubMeetings.html aus DIR)
"""
import json
import re
import subprocess
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

WURZEL = Path(__file__).resolve().parent.parent
CONFIG = json.loads((WURZEL / "config" / "verein.json").read_text(encoding="utf-8"))
SAISON_DIR = WURZEL / "data" / "saison"


# ---------------------------------------------------------------- HTML -> Tabellen

class TabellenParser(HTMLParser):
    """Zerlegt HTML in Tabellen -> Zeilen -> Zellen (Text, Links, colspan).
    Merkt sich zu jeder Tabelle die letzte Überschrift davor."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tabellen = []
        self.stapel = []          # offene Tabellen (verschachtelt möglich)
        self.zelle = None
        self.ueberschrift = ""
        self._h_text = None
        self.ausgewaehlt = []     # Texte ausgewählter <option>
        self._option = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table":
            t = {"zeilen": [], "ueberschrift": self.ueberschrift.strip(), "klasse": a.get("class", "")}
            self.tabellen.append(t)
            self.stapel.append(t)
        elif tag == "tr" and self.stapel:
            self.stapel[-1]["zeilen"].append([])
        elif tag in ("td", "th") and self.stapel and self.stapel[-1]["zeilen"]:
            try:
                span = int(a.get("colspan", "1") or 1)
            except ValueError:
                span = 1
            self.zelle = {"tag": tag, "text": "", "links": [], "span": max(span, 1)}
            self.stapel[-1]["zeilen"][-1].append(self.zelle)
        elif tag == "a" and self.zelle is not None and a.get("href"):
            self.zelle["links"].append(a["href"])
        elif tag == "br" and self.zelle is not None:
            self.zelle["text"] += " "
        elif tag in ("h1", "h2", "h3", "h4"):
            self._h_text = ""
        elif tag == "option":
            self._option = {"sel": "selected" in a, "text": ""}

    def handle_endtag(self, tag):
        if tag == "table" and self.stapel:
            self.stapel.pop()
            self.zelle = None
        elif tag in ("td", "th"):
            self.zelle = None
        elif tag in ("h1", "h2", "h3", "h4") and self._h_text is not None:
            self.ueberschrift = self._h_text
            self._h_text = None
        elif tag == "option" and self._option is not None:
            if self._option["sel"]:
                self.ausgewaehlt.append(norm(self._option["text"]))
            self._option = None

    def handle_data(self, data):
        if self.zelle is not None:
            self.zelle["text"] += data
        if self._h_text is not None:
            self._h_text += data
        if self._option is not None:
            self._option["text"] += data


def norm(s):
    return re.sub(r"\s+", " ", (s or "").replace("\xa0", " ")).strip()


def ausklappen(zeile):
    """Zellen nach colspan ausklappen; Text steht in der ersten Spalte, Rest leer."""
    aus = []
    for z in zeile:
        aus.append(z)
        for _ in range(z["span"] - 1):
            aus.append({"tag": z["tag"], "text": "", "links": [], "span": 1, "fortsetzung": True})
    return aus


def param(href, name):
    try:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
        return q.get(name, [None])[0]
    except Exception:
        return None


def absolut(href):
    return urllib.parse.urljoin(CONFIG["basis"] + "/", href)


# ---------------------------------------------------------------- Mannschaften

def parse_mannschaften(html):
    p = TabellenParser()
    p.feed(html)
    teams = []
    for t in p.tabellen:
        kopf = None
        bereich = ""
        for zeile in t["zeilen"]:
            texte = [norm(z["text"]) for z in zeile]
            if any(z["tag"] == "th" for z in zeile) and any(x.startswith("Mannschaft") for x in texte):
                kopf = [norm(z["text"]) for z in ausklappen(zeile)]
                if not any("Gruppe" in k for k in kopf):
                    kopf = None   # z. B. Mannschaftsmeldung für die nächste Saison
                continue
            if kopf is None:
                continue
            if len(zeile) == 1 or (zeile and zeile[0]["span"] >= len(kopf) - 1):
                bereich = texte[0]
                continue
            zellen = ausklappen(zeile)
            def spalte(*namen):
                for i, k in enumerate(kopf):
                    if any(k.startswith(n) for n in namen) and i < len(zellen):
                        return zellen[i]
                return None
            m = spalte("Mannschaft")
            if not m:
                continue
            link = next((l for l in m["links"] if "teamPortrait" in l), None)
            name = norm(m["text"])
            if not name:
                continue
            g = spalte("Gruppe", "Liga")
            r = spalte("Tab", "Rang")
            pk = spalte("Punkte")
            gruppe_link = next((l for l in (g["links"] if g else []) if "groupPage" in l), None)
            teams.append({
                "id": param(link, "team") if link else None,
                "name": re.sub(r"\s*\(\d+er\)\s*$", "", name),
                "format": (re.search(r"\((\d+er)\)", name) or [None, None])[1],
                "gruppe": norm(g["text"]) if g else "",
                "bereich": bereich,
                "rang": norm(r["text"]) if r else "",
                "punkte": norm(pk["text"]) if pk else "",
                "link": absolut(link) if link else None,
                "tabelle": absolut(gruppe_link) if gruppe_link else None,
            })
    return teams


# ---------------------------------------------------------------- Begegnungen

DATUM_RE = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{4})")
ZEIT_RE = re.compile(r"(\d{1,2}):(\d{2})")
ERGEBNIS_RE = re.compile(r"^\s*(\d+)\s*:\s*(\d+)\s*$")


def spaltenart(k):
    k = k.lower()
    if k.startswith(("datum", "tag", "zeit", "uhrzeit")):
        return "datum"
    if "halle" in k or "spielort" in k or "platz" == k:
        return "halle"
    if k.startswith(("liga", "gruppe", "klasse")):
        return "liga"
    if k.startswith("heim"):
        return "heim"
    if k.startswith("gast"):
        return "gast"
    if "matchpunkt" in k or k == "punkte":
        return "matchpunkte"
    if k.startswith("sätze") or k.startswith("saetze"):
        return "saetze"
    if k == "spiele" or k.startswith("games"):
        return "spiele"
    if "bericht" in k:
        return "bericht"
    return None


def mannschaft(zelle):
    link = next((l for l in zelle["links"] if "teamPortrait" in l), None)
    name = norm(re.sub(r"\[[^\]]*\]", "", zelle["text"]))   # "[Routenplan]" entfernen
    eigen = name.startswith(CONFIG["vereinsname"])
    route = next((l for l in zelle["links"] if "teamPortrait" not in l and not l.startswith("#")), None)
    adresse = None
    if route and param(route, "tostreet"):
        adresse = f"{param(route, 'tostreet')}, {param(route, 'toplz') or ''} {param(route, 'tocity') or ''}".strip()
    return {"name": name, "id": param(link, "team") if link else None, "eigen": eigen, "adresse": adresse}


def parse_begegnungen(html):
    p = TabellenParser()
    p.feed(html)
    spiele = []
    for t in p.tabellen:
        kopf = None
        letztes_datum, letzte_zeit = None, ""
        for zeile in t["zeilen"]:
            zellen = ausklappen(zeile)
            texte = [norm(z["text"]) for z in zellen]
            if kopf is None:
                arten = [spaltenart(x) for x in texte]
                if "heim" in arten and "gast" in arten:
                    kopf = arten
                continue
            if len(zellen) < 4:
                continue
            # Nicht-Datums-Spalten von rechts ausrichten (Datum kann in 1-3 Zellen stehen)
            versatz = len(zellen) - len(kopf)
            pos = {}
            erste = None
            for i, art in enumerate(kopf):
                if art and art != "datum":
                    j = i + versatz
                    if 0 <= j < len(zellen) and art not in pos:
                        pos[art] = j
                        erste = j if erste is None else min(erste, j)
            if "heim" not in pos or "gast" not in pos:
                continue
            datumstext = norm(" ".join(texte[: erste or 0]))
            dm = DATUM_RE.search(datumstext)
            zm = ZEIT_RE.search(datumstext)
            if dm:
                letztes_datum = f"{dm[3]}-{int(dm[2]):02d}-{int(dm[1]):02d}"
                letzte_zeit = ""
            if zm:
                letzte_zeit = f"{int(zm[1]):02d}:{zm[2]}"
            if not letztes_datum:
                continue
            heim, gast = mannschaft(zellen[pos["heim"]]), mannschaft(zellen[pos["gast"]])
            if not heim["name"] or not gast["name"]:
                continue

            def text(art):
                return texte[pos[art]] if art in pos else ""

            mp, saetze, games = text("matchpunkte"), text("saetze"), text("spiele")
            status = ""
            hinweise = []
            for x in [mp, saetze, games, datumstext]:
                if x and not ERGEBNIS_RE.match(x) and not DATUM_RE.search(x) and not ZEIT_RE.fullmatch(x):
                    hinweise.append(x)
            zeilentext = " ".join(texte).lower()
            for wort in ("zurückgezogen", "nicht angetreten", "kampflos", "abgesagt", "verlegt", "ausgefallen"):
                if wort in zeilentext:
                    status = wort
                    break
            if not status and hinweise:
                status = hinweise[0]
            bericht = None
            if "bericht" in pos:
                b = next((l for l in zellen[pos["bericht"]]["links"] if "meeting" in l.lower()), None)
                bericht = absolut(b) if b else None
            if not bericht:
                for z in zellen:
                    b = next((l for l in z["links"] if "meetingReport" in l), None)
                    if b:
                        bericht = absolut(b)
                        break
            spiele.append({
                "id": (param(bericht, "meeting") if bericht else None),
                "datum": letztes_datum,
                "zeit": letzte_zeit,
                "halle": re.sub(r"^Halle:\s*", "", text("halle")),
                "liga": text("liga"),
                "heim": heim,
                "gast": gast,
                "matchpunkte": mp if ERGEBNIS_RE.match(mp) else "",
                "saetze": saetze if ERGEBNIS_RE.match(saetze) else "",
                "spiele": games if ERGEBNIS_RE.match(games) else "",
                "status": status,
                "bericht": bericht,
            })
    return spiele, p.ausgewaehlt


# ---------------------------------------------------------------- Zusammenführen

def name_aus_liga(liga, vereinsteam):
    """Leitet den Mannschaftsnamen aus dem Liga-Kürzel ab, z. B. 'M50 KL VI' + 'Klipper THC II' -> 'Herren 50 II'.
    Gebraucht für frühere Saisons, für die nuLiga keine Gruppeneinteilung mehr zeigt."""
    suffix = vereinsteam[len(CONFIG["vereinsname"]):].strip()
    k = liga.replace(" ", "")
    m = re.match(r"^([HMWDX])(\d{2})", k)
    if m:
        art, alter = m[1], int(m[2])
        if art == "X":
            basis = "Mixed" + (f" {alter}" if alter else "")
        elif alter == 0:
            basis = "Herren" if art in "HM" else "Damen"
        elif alter <= 18:
            basis = (f"Junioren U{alter}" if art in "HM" else f"Juniorinnen U{alter}")
        else:
            basis = ("Herren " if art in "HM" else "Damen ") + str(alter)
    else:
        m = re.match(r"^(\d{1,2})([A-Z])", k)
        farbe = {"G": "Green Court", "O": "Orange", "R": "Red"}
        basis = f"U{m[1]} {farbe.get(m[2], '')}".strip() if m else liga
    return f"{basis} {suffix}".strip()


def zusammenfuehren(teams, spiele):
    nach_id = {t["id"]: t for t in teams if t["id"]}
    for s in spiele:
        s["mannschaften"] = []
        for seite in ("heim", "gast"):
            m = s[seite]
            if not m["eigen"]:
                continue
            key = m["id"] or "x-" + re.sub(r"\W+", "-", f"{s['liga']}-{m['name']}").strip("-").lower()
            if key not in nach_id:
                # Mannschaft fehlt in der Gruppeneinteilung (frühere Saison oder zurückgezogen)
                t = {"id": key, "name": name_aus_liga(s["liga"], m["name"]), "format": None,
                     "gruppe": s["liga"], "bereich": "", "rang": "", "punkte": "", "link": None, "tabelle": None}
                teams.append(t)
                nach_id[key] = t
            m["id"] = key
            s["mannschaften"].append(key)
            nach_id[key].setdefault("ligaKurz", s["liga"])
    for t in teams:
        t["anzahlSpiele"] = sum(1 for s in spiele if t["id"] in s["mannschaften"])
    # Mannschaften aus der Gruppeneinteilung in nuLiga-Reihenfolge, abgeleitete danach alphabetisch
    teams[:] = [t for t in teams if t["bereich"]] + sorted((t for t in teams if not t["bereich"]), key=lambda t: t["name"])
    spiele.sort(key=lambda s: (s["datum"], s["zeit"]))
    return teams, spiele


# ---------------------------------------------------------------- Abruf

def holen(seite, **params):
    """Holt eine nuLiga-Seite mit curl. Hinweis: nuLiga (Akamai) weist Browser-Kennungen
    und Python-urllib von Rechenzentren ab, schlichtes curl wird angenommen."""
    url = f"{CONFIG['basis']}/{seite}?" + urllib.parse.urlencode({"club": CONFIG["club"], **params})
    for versuch in range(3):
        r = subprocess.run(["curl", "-sS", "--fail", "--max-time", "60", "-H", "Accept-Language: de-DE,de;q=0.9", url],
                           capture_output=True)
        if r.returncode == 0 and r.stdout:
            time.sleep(3)  # schonend: Pause nach jeder Seite
            return r.stdout.decode("utf-8", errors="replace")
        print(f"Abruf {seite} fehlgeschlagen ({r.stderr.decode(errors='replace').strip()}), Versuch {versuch + 1}", file=sys.stderr)
        time.sleep(10 * (versuch + 1))
    raise SystemExit(f"nuLiga nicht erreichbar: {seite}")


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def zeitraum(name):
    """Großzügiges Suchfenster für eine frühere Saison (inkl. Nachbarsaison), damit jede Mannschaft
    vollständig drin ist. Welche Mannschaft zu welcher Saison gehört, entscheidet saison_von()."""
    m = re.match(r"(Winter|Sommer)\s+(\d{4})", name)
    if not m:
        raise SystemExit(f"Saisonname nicht verstanden: {name}")
    j = int(m[2])
    return ("01.09.%d" % j, "31.10.%d" % (j + 1)) if m[1] == "Winter" else ("01.09.%d" % (j - 1), "31.10.%d" % j)


def saison_von(erstes_datum):
    """Saison einer Mannschaft nach ihrem ersten Spiel: April-September Sommer, sonst Winter."""
    j, mo = int(erstes_datum[:4]), int(erstes_datum[5:7])
    if 4 <= mo <= 9:
        return f"Sommer {j}"
    return f"Winter {j}/{j + 1}" if mo >= 10 else f"Winter {j - 1}/{j}"


def nur_saison(name, teams, spiele):
    erstes = {}
    for sp in spiele:
        for i in sp["mannschaften"]:
            erstes.setdefault(i, sp["datum"])
    behalten = {i for i, d in erstes.items() if saison_von(d) == name}
    spiele = [sp for sp in spiele if any(i in behalten for i in sp["mannschaften"])]
    for sp in spiele:
        sp["mannschaften"] = [i for i in sp["mannschaften"] if i in behalten]
    return [t for t in teams if t["id"] in behalten], spiele


def speichern(name, teams, spiele, aktuell):
    daten = {
        "stand": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "saison": name,
        "aktuell": aktuell,
        "verein": {"name": CONFIG["anzeigename"], "sportart": CONFIG["sportart"], "club": CONFIG["club"],
                   "quelle": f"{CONFIG['basis']}/clubMeetings?club={CONFIG['club']}"},
        "mannschaften": teams,
        "spiele": spiele,
    }
    datei = SAISON_DIR / f"{slug(name)}.json"
    datei.parent.mkdir(parents=True, exist_ok=True)
    datei.write_text(json.dumps(daten, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{name}: {len(teams)} Mannschaften, {len(spiele)} Begegnungen -> {datei.relative_to(WURZEL)}")


def verzeichnis_schreiben(aktuell):
    eintraege = []
    for f in SAISON_DIR.glob("*.json"):
        d = json.loads(f.read_text(encoding="utf-8"))
        von = min((s["datum"] for s in d["spiele"]), default="")
        eintraege.append({"name": d["saison"], "datei": f"data/saison/{f.name}", "aktuell": d["saison"] == aktuell,
                          "stand": d["stand"], "beginn": von, "spiele": len(d["spiele"])})
    eintraege.sort(key=lambda e: e["beginn"], reverse=True)
    (WURZEL / "data" / "saisons.json").write_text(
        json.dumps({"aktuell": aktuell, "saisons": eintraege}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main():
    """Aktuelle Saison immer abrufen (2 Seiten). Frühere Saisons aus config/saisons.json
    nur einmal abrufen, solange ihre Datei fehlt (1 Seite je Saison)."""
    if len(sys.argv) > 2 and sys.argv[1] == "--lokal":
        d = Path(sys.argv[2])
        teams_html = (d / "clubTeams.html").read_text(encoding="utf-8", errors="replace")
        meet_html = (d / "clubMeetings.html").read_text(encoding="utf-8", errors="replace")
    else:
        teams_html = holen("clubTeams")
        meet_html = holen("clubMeetings")

    teams = parse_mannschaften(teams_html)
    spiele, ausgewaehlt = parse_begegnungen(meet_html)
    if not spiele:
        raise SystemExit("Keine Begegnungen erkannt. Seitenaufbau geändert? Alte Daten bleiben erhalten.")
    aktuell = next((x for x in ausgewaehlt if re.search(r"(Winter|Sommer)\s+\d{4}", x)), "aktuell")
    teams, spiele = zusammenfuehren(teams, spiele)
    speichern(aktuell, teams, spiele, True)

    if "--lokal" not in sys.argv:
        frueher = json.loads((WURZEL / "config" / "saisons.json").read_text(encoding="utf-8")).get("fruehere", [])
        for name in frueher:
            if name == aktuell or (SAISON_DIR / f"{slug(name)}.json").exists():
                continue
            von, bis = zeitraum(name)
            html = holen("clubMeetings", searchType="1", searchTimeRangeFrom=von, searchTimeRangeTo=bis,
                         selectedTeamId="WONoSelectionString")
            sp, _ = parse_begegnungen(html)
            if not sp:
                print(f"{name}: keine Begegnungen gefunden", file=sys.stderr)
                continue
            t, sp = zusammenfuehren([], sp)
            t, sp = nur_saison(name, t, sp)
            speichern(name, t, sp, False)
    verzeichnis_schreiben(aktuell)


if __name__ == "__main__":
    main()
