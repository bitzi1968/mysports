#!/usr/bin/env python3
"""Abruf-Dienst Tennis (nuLiga Hamburger Tennis-Verband). Nur Python-Standardbibliothek.

Liest config/auswahl.json (gewählte Vereine und Mannschaften) und schreibt:
  data/tennis/vereine.json                 alle Vereine des Verbands (höchstens alle 30 Tage neu)
  data/tennis/<verein>/<saison>.json       Mannschaften und Begegnungen je Verein und Saison
  data/tennis/berichte/<saison>.json       Spielberichte (Einzel/Doppel mit Spielern) der gewählten Mannschaften
  data/tennis/saisons.json                 Verzeichnis für die App

Schonend: je Verein und Lauf 2 Seiten + 1 je kommender Saison; frühere Saisons und Spielberichte
werden nur einmal geholt; zwischen allen Seiten 2-3 s Pause.
"""
import json
import re
import subprocess
import sys
import time
import urllib.parse
from datetime import datetime, timezone, timedelta
from html.parser import HTMLParser
from pathlib import Path

WURZEL = Path(__file__).resolve().parent.parent
CONFIG = json.loads((WURZEL / "config" / "verein.json").read_text(encoding="utf-8"))
SAISON_CFG = json.loads((WURZEL / "config" / "saisons.json").read_text(encoding="utf-8"))
DATEN = WURZEL / "data" / "tennis"
BASIS = CONFIG["basis"]
MAX_BERICHTE = 80          # Spielberichte je Lauf (Rest folgt beim nächsten Lauf)


# ================================================================= HTML -> Tabellen

class TabellenParser(HTMLParser):
    """Zerlegt HTML in Tabellen -> Zeilen -> Zellen. Zellen kennen Text, Links, Anker (mit Text/Titel)
    und colspan. Außerdem: Überschriften (h1/h2) und alle <select>-Optionen."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tabellen, self.stapel = [], []
        self.zelle = self.anker = None
        self.ueberschrift = ""
        self._h = None
        self.selects, self._select, self._option = {}, None, None
        self.h1 = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table":
            t = {"zeilen": [], "ueberschrift": self.ueberschrift.strip()}
            self.tabellen.append(t)
            self.stapel.append(t)
        elif tag == "tr" and self.stapel:
            self.stapel[-1]["zeilen"].append([])
        elif tag in ("td", "th") and self.stapel and self.stapel[-1]["zeilen"]:
            try:
                span = max(int(a.get("colspan", "1") or 1), 1)
            except ValueError:
                span = 1
            self.zelle = {"tag": tag, "text": "", "links": [], "anker": [], "span": span}
            self.stapel[-1]["zeilen"][-1].append(self.zelle)
        elif tag == "a":
            if self.zelle is not None and a.get("href"):
                self.zelle["links"].append(a["href"])
                self.anker = {"href": a["href"], "title": a.get("title", ""), "text": ""}
                self.zelle["anker"].append(self.anker)
        elif tag == "br" and self.zelle is not None:
            self.zelle["text"] += " "
        elif tag in ("h1", "h2", "h3"):
            self._h = [tag, ""]
        elif tag == "select":
            self._select = a.get("name", "")
            self.selects[self._select] = []
        elif tag == "option" and self._select is not None:
            self._option = {"value": a.get("value", ""), "sel": "selected" in a, "text": ""}

    def handle_endtag(self, tag):
        if tag == "table" and self.stapel:
            self.stapel.pop()
            self.zelle = None
        elif tag in ("td", "th"):
            self.zelle = None
        elif tag == "a":
            self.anker = None
        elif tag in ("h1", "h2", "h3") and self._h:
            if self._h[0] == "h1" and not self.h1:
                self.h1 = norm(self._h[1])
            self.ueberschrift = self._h[1]
            self._h = None
        elif tag == "option" and self._option is not None:
            self._option["text"] = norm(self._option["text"])
            self.selects[self._select].append(self._option)
            self._option = None
        elif tag == "select":
            self._select = None

    def handle_data(self, data):
        if self.zelle is not None:
            self.zelle["text"] += data
        if self.anker is not None:
            self.anker["text"] += data
        if self._h is not None:
            self._h[1] += data
        if self._option is not None:
            self._option["text"] += data


def zerlegen(html):
    p = TabellenParser()
    p.feed(html)
    return p


def norm(s):
    return re.sub(r"\s+", " ", (s or "").replace("\xa0", " ")).strip()


def ausklappen(zeile):
    aus = []
    for z in zeile:
        aus.append(z)
        aus.extend({"tag": z["tag"], "text": "", "links": [], "anker": [], "span": 1} for _ in range(z["span"] - 1))
    return aus


def param(href, name):
    try:
        return urllib.parse.parse_qs(urllib.parse.urlparse(href).query).get(name, [None])[0]
    except Exception:
        return None


def absolut(href):
    return urllib.parse.urljoin(BASIS + "/", href) if href else None


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


# ================================================================= Abruf

def holen(seite, **params):
    """nuLiga (Akamai) weist Browser-Kennungen und Python-urllib aus Rechenzentren ab, schlichtes curl geht."""
    url = seite if seite.startswith("http") else f"{BASIS}/{seite}?" + urllib.parse.urlencode(params)
    for versuch in range(3):
        r = subprocess.run(["curl", "-sS", "-L", "--fail", "--max-time", "60", "-H", "Accept-Language: de-DE,de;q=0.9", url],
                           capture_output=True)
        if r.returncode == 0 and r.stdout:
            time.sleep(2.5)
            return r.stdout.decode("utf-8", errors="replace")
        print(f"  Abruf fehlgeschlagen ({r.stderr.decode(errors='replace').strip()}): {url}", file=sys.stderr)
        time.sleep(10 * (versuch + 1))
    return None


# ================================================================= Vereinsliste

def vereine_aktualisieren():
    datei = DATEN / "vereine.json"
    if datei.exists():
        alt = json.loads(datei.read_text(encoding="utf-8"))
        if datetime.now(timezone.utc) - datetime.fromisoformat(alt["stand"]) < timedelta(days=30):
            return alt["vereine"]
    vereine = {}
    # Die Vereinssuche braucht einen Suchbegriff; Vokale + "Hamburg" decken alle Vereine ab.
    for begriff in ("a", "e", "i", "o", "u", "Hamburg"):
        html = holen("clubSearch", federation=CONFIG["federation"], region=CONFIG["region"], showSearchForm="1", searchFor=begriff)
        if not html:
            continue
        for t in zerlegen(html).tabellen:
            for zeile in t["zeilen"]:
                if len(zeile) < 2 or not zeile[0]["anker"]:
                    continue
                a = zeile[0]["anker"][0]
                cid = param(a["href"], "club")
                if not cid or "clubInfoDisplay" not in a["href"]:
                    continue
                nr = re.search(r"\((\d+)\)", zeile[0]["text"])
                vereine[cid] = {"id": cid, "name": norm(a["text"]), "nr": nr[1] if nr else "", "ort": norm(zeile[1]["text"])}
    if not vereine:
        return json.loads(datei.read_text(encoding="utf-8"))["vereine"] if datei.exists() else []
    liste = sorted(vereine.values(), key=lambda v: v["name"].lower())
    schreiben(datei, {"stand": jetzt(), "vereine": liste})
    print(f"Vereinsliste: {len(liste)} Vereine")
    return liste


# ================================================================= Mannschaften (aktuelle Saison, clubTeams)

def parse_gruppeneinteilung(html):
    teams = {}
    for t in zerlegen(html).tabellen:
        kopf, bereich = None, ""
        for zeile in t["zeilen"]:
            texte = [norm(z["text"]) for z in zeile]
            if any(z["tag"] == "th" for z in zeile) and any(x.startswith("Mannschaft") for x in texte):
                kopf = [norm(z["text"]) for z in ausklappen(zeile)]
                if not any("Gruppe" in k for k in kopf):
                    kopf = None
                continue
            if kopf is None:
                continue
            if len(zeile) == 1 or zeile[0]["span"] >= len(kopf) - 1:
                bereich = texte[0]
                continue
            zellen = ausklappen(zeile)

            def spalte(*namen):
                for i, k in enumerate(kopf):
                    if any(k.startswith(n) for n in namen) and i < len(zellen):
                        return zellen[i]
            m = spalte("Mannschaft")
            link = next((l for l in (m["links"] if m else []) if "teamPortrait" in l), None)
            if not link:
                continue
            g, r, pk = spalte("Gruppe", "Liga"), spalte("Tab", "Rang"), spalte("Punkte")
            gl = next((l for l in (g["links"] if g else []) if "groupPage" in l), None)
            teams[param(link, "team")] = {
                "gruppe": norm(g["text"]) if g else "", "bereich": bereich,
                "rang": norm(r["text"]) if r else "", "punkte": norm(pk["text"]) if pk else "",
                "meldeliste": absolut(link), "tabelle": absolut(gl),
            }
    return teams


# ================================================================= Begegnungen (clubMeetings)

DATUM_RE = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{4})")
ZEIT_RE = re.compile(r"(\d{1,2}):(\d{2})")
ERG_RE = re.compile(r"^\s*(\d+)\s*:\s*(\d+)\s*$")


def spaltenart(k):
    k = k.lower()
    if k.startswith(("datum", "tag", "zeit", "uhrzeit")):
        return "datum"
    if "halle" in k or "spielort" in k:
        return "halle"
    if k.startswith(("liga", "gruppe", "klasse")):
        return "liga"
    if k.startswith("heim"):
        return "heim"
    if k.startswith("gast"):
        return "gast"
    if "matchpunkt" in k:
        return "matchpunkte"
    if k.startswith(("sätze", "saetze")):
        return "saetze"
    if k == "spiele":
        return "spiele"
    if "bericht" in k:
        return "bericht"


def seite_von(zelle):
    link = next((l for l in zelle["links"] if "teamPortrait" in l), None)
    route = next((l for l in zelle["links"] if "teamPortrait" not in l and not l.startswith("#")), None)
    adresse = None
    if route and param(route, "tostreet"):
        adresse = f"{param(route, 'tostreet')}, {param(route, 'toplz') or ''} {param(route, 'tocity') or ''}".strip()
    return {"name": norm(re.sub(r"\[[^\]]*\]", "", zelle["text"])), "id": param(link, "team") if link else None,
            "link": absolut(link), "adresse": adresse}


def parse_begegnungen(html):
    p = zerlegen(html)
    spiele = []
    for t in p.tabellen:
        kopf, datum, zeit = None, None, ""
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
            versatz, pos, erste = len(zellen) - len(kopf), {}, None
            for i, art in enumerate(kopf):
                if art and art != "datum" and 0 <= i + versatz < len(zellen) and art not in pos:
                    pos[art] = i + versatz
                    erste = pos[art] if erste is None else min(erste, pos[art])
            if "heim" not in pos or "gast" not in pos:
                continue
            dtext = norm(" ".join(texte[: erste or 0]))
            if (dm := DATUM_RE.search(dtext)):
                datum, zeit = f"{dm[3]}-{int(dm[2]):02d}-{int(dm[1]):02d}", ""
            if (zm := ZEIT_RE.search(dtext)):
                zeit = f"{int(zm[1]):02d}:{zm[2]}"
            if not datum:
                continue
            heim, gast = seite_von(zellen[pos["heim"]]), seite_von(zellen[pos["gast"]])
            if not heim["name"] or not gast["name"]:
                continue
            txt = lambda art: texte[pos[art]] if art in pos else ""
            mp, saetze, games = txt("matchpunkte"), txt("saetze"), txt("spiele")
            status = ""
            zt = " ".join(texte).lower()
            for wort in ("zurückgezogen", "nicht angetreten", "kampflos", "abgesagt", "verlegt", "ausgefallen"):
                if wort in zt:
                    status = wort
                    break
            if not status:
                status = next((x for x in (mp, saetze, games) if x and not ERG_RE.match(x)), "")
            bericht = None
            for z in zellen:
                b = next((l for l in z["links"] if "meetingReport" in l), None)
                if b:
                    bericht = absolut(b)
                    break
            spiele.append({
                "id": param(bericht, "meeting") if bericht else None,
                "datum": datum, "zeit": zeit,
                "halle": re.sub(r"^Halle:\s*", "", txt("halle")), "liga": txt("liga"),
                "heim": heim, "gast": gast,
                "matchpunkte": mp if ERG_RE.match(mp) else "", "saetze": saetze if ERG_RE.match(saetze) else "",
                "spiele": games if ERG_RE.match(games) else "", "status": status, "bericht": bericht,
            })
    return spiele, p.selects


def basisname(name):
    return re.sub(r"\s+(I{1,3}|IV|V|VI{0,3}|IX|X)$", "", name).strip()


def vereinsbasis(spiele):
    """Der Vereinsname in den Begegnungen (z. B. 'Klipper THC'): kommt in jeder Begegnung vor."""
    zaehler = {}
    for s in spiele:
        for b in {basisname(s["heim"]["name"]), basisname(s["gast"]["name"])}:
            zaehler[b] = zaehler.get(b, 0) + 1
    return max(zaehler, key=zaehler.get) if zaehler else ""


def name_aus_liga(liga, vereinsteam, basis):
    """'M50 KL VI' + 'Klipper THC II' -> 'Herren 50 II' (für Saisons ohne Gruppeneinteilung)."""
    suffix = vereinsteam[len(basis):].strip() if vereinsteam.startswith(basis) else ""
    k = liga.replace(" ", "")
    m = re.match(r"^([HMWDX])(\d{2})", k)
    if m:
        art, alter = m[1], int(m[2])
        if art == "X":
            b = "Mixed" + (f" {alter}" if alter else "")
        elif alter == 0:
            b = "Herren" if art in "HM" else "Damen"
        elif alter <= 18:
            b = f"Junioren U{alter}" if art in "HM" else f"Juniorinnen U{alter}"
        else:
            b = ("Herren " if art in "HM" else "Damen ") + str(alter)
    else:
        m = re.match(r"^(\d{1,2})([A-Z])", k)
        b = f"U{m[1]} {({'G': 'Green Court', 'O': 'Orange', 'R': 'Red'}).get(m[2], '')}".strip() if m else liga
    return f"{b} {suffix}".strip()


def saison_von(datum):
    j, mo = int(datum[:4]), int(datum[5:7])
    if 4 <= mo <= 9:
        return f"Sommer {j}"
    return f"Winter {j}/{j + 1}" if mo >= 10 else f"Winter {j - 1}/{j}"


def verein_saison(verein, saison, spiele, teamliste, details):
    """Baut die Saisondatei eines Vereins. teamliste: [{id,name,format}] (aus der Auswahlliste von nuLiga)
    oder leer (frühere Saison: Mannschaften aus den Begegnungen ableiten)."""
    basis = vereinsbasis(spiele) if spiele else ""
    teams = {t["id"]: dict(t) for t in teamliste}
    for s in spiele:
        s["mannschaften"] = []
        for seite in ("heim", "gast"):
            m = s[seite]
            m["eigen"] = bool(basis) and basisname(m["name"]) == basis
            if not m["eigen"]:
                continue
            tid = m["id"] or "x-" + slug(f"{s['liga']}-{m['name']}")
            m["id"] = tid
            if tid not in teams:
                teams[tid] = {"id": tid, "name": name_aus_liga(s["liga"], m["name"], basis), "format": None}
            t = teams[tid]
            t.setdefault("ligaKurz", s["liga"])
            t.setdefault("meldeliste", m["link"])
            s["mannschaften"].append(tid)
    for tid, t in teams.items():
        t.update({k: v for k, v in details.get(tid, {}).items() if v})
        t.setdefault("ligaKurz", "")
        t["anzahlSpiele"] = sum(1 for s in spiele if tid in s["mannschaften"])
    for s in spiele:
        for seite in ("heim", "gast"):
            s[seite].pop("link", None)
    spiele.sort(key=lambda s: (s["datum"], s["zeit"]))
    return {"stand": jetzt(), "saison": saison, "verein": {"id": verein["id"], "name": verein["name"], "basis": basis},
            "mannschaften": list(teams.values()), "spiele": spiele}


def teams_aus_auswahlliste(selects):
    """Optionen 'Winter 2026/2027: Damen 40 II (4er)' -> {saison: [{id, name, format}]}"""
    aus = {}
    for o in selects.get("selectedTeamId", []):
        m = re.match(r"^((?:Winter|Sommer) [\d/]+):\s*(.+?)(?:\s*\((\d+er)\))?$", o["text"])
        if m and o["value"].isdigit():
            aus.setdefault(m[1], []).append({"id": o["value"], "name": m[2], "format": m[3]})
    return aus


def fenster(name):
    m = re.match(r"(Winter|Sommer)\s+(\d{4})", name)
    j = int(m[2])
    return ("01.09.%d" % j, "31.10.%d" % (j + 1)) if m[1] == "Winter" else ("01.09.%d" % (j - 1), "31.10.%d" % j)


def verein_abrufen(verein, teil="alles"):
    """teil: "aktuell" = nur laufende Saison (schneller Knopf), "rest" = kommende/frühere Saisons, "alles" = beides."""
    vid = verein["id"]
    ordner = DATEN / vid
    ordner.mkdir(parents=True, exist_ok=True)
    print(f"Verein {verein['name']} ({vid})")
    teams_html = holen("clubTeams", club=vid) if teil != "rest" else None
    meet_html = holen("clubMeetings", club=vid)
    if not meet_html:
        print("  nicht erreichbar, alte Daten bleiben", file=sys.stderr)
        return None
    details = parse_gruppeneinteilung(teams_html) if teams_html else {}
    spiele, selects = parse_begegnungen(meet_html)
    zeitraeume = [o for o in selects.get("searchTimeRange", []) if re.match(r"^(Winter|Sommer) \d{4}", o["text"])]
    aktuell = next((o["text"] for o in zeitraeume if o["sel"]), None)
    if not aktuell:
        print("  keine Saison erkannt", file=sys.stderr)
        return None
    teamlisten = teams_aus_auswahlliste(selects)
    if teil != "rest":
        schreiben(ordner / f"{slug(aktuell)}.json", verein_saison(verein, aktuell, spiele, teamlisten.get(aktuell, []), details))
        print(f"  {aktuell}: {len(spiele)} Begegnungen")
    if teil == "aktuell":
        return aktuell
    # kommende Saisons (stehen in nuLiga schon zur Auswahl) – automatisch, damit Folgesaisons von selbst erscheinen
    for o in zeitraeume:
        if o["sel"]:
            continue
        html = holen("clubMeetings", club=vid, searchType="0", searchTimeRange=o["value"], selectedTeamId="WONoSelectionString")
        sp, _ = parse_begegnungen(html) if html else ([], {})
        schreiben(ordner / f"{slug(o['text'])}.json", verein_saison(verein, o["text"], sp, teamlisten.get(o["text"], []), {}))
        print(f"  {o['text']} (kommend): {len(sp)} Begegnungen")
    # frühere Saisons: nur einmal
    for name in SAISON_CFG.get("fruehere", []):
        if name == aktuell or (ordner / f"{slug(name)}.json").exists():
            continue
        von, bis = fenster(name)
        html = holen("clubMeetings", club=vid, searchType="1", searchTimeRangeFrom=von, searchTimeRangeTo=bis,
                     selectedTeamId="WONoSelectionString")
        if not html:
            continue
        sp, _ = parse_begegnungen(html)
        d = verein_saison(verein, name, sp, [], {})
        # Großes Suchfenster: nur Mannschaften behalten, deren erstes Spiel in diese Saison fällt
        erstes = {}
        for s in d["spiele"]:
            for i in s["mannschaften"]:
                erstes.setdefault(i, s["datum"])
        behalten = {i for i, dt in erstes.items() if saison_von(dt) == name}
        d["spiele"] = [s for s in d["spiele"] if any(i in behalten for i in s["mannschaften"])]
        for s in d["spiele"]:
            s["mannschaften"] = [i for i in s["mannschaften"] if i in behalten]
        d["mannschaften"] = [t for t in d["mannschaften"] if t["id"] in behalten]
        schreiben(ordner / f"{slug(name)}.json", d)
        print(f"  {name} (früher): {len(d['spiele'])} Begegnungen")
    return aktuell


# ================================================================= Spielberichte

SPIELER_RE = re.compile(r"^(.*?)\s*\(([^)]*)\)\s*$")


def spieler(zellen):
    aus = []
    for z in zellen:
        ids = [re.search(r"#id=(\w+)", a["href"]) for a in z["anker"] if "spielerprofil" in a["href"]]
        ids = [m[1] for m in ids if m]
        namen = [a for a in z["anker"] if a["title"] == "Spielerportrait"]
        for i, a in enumerate(namen):
            t = norm(a["text"])
            m = SPIELER_RE.match(t)
            name, info = (m[1], m[2]) if m else (t, "")
            lk = re.search(r"LK\s*([\d,]+)", info)
            aus.append({"name": name, "id": ids[i] if i < len(ids) else None, "lk": lk[1] if lk else ""})
    return aus


def parse_bericht(html):
    p = zerlegen(html)
    einzel, doppel = [], []
    for t in p.tabellen:
        art, kopf = None, None
        for zeile in t["zeilen"]:
            texte = [norm(z["text"]) for z in zeile]
            j = " ".join(texte)
            if len(zeile) == 1:
                if "Einzel" in j:
                    art = einzel
                elif "Doppel" in j:
                    art = doppel
                continue
            if any(z["tag"] == "th" for z in zeile):
                kopf = [norm(z["text"]) for z in ausklappen(zeile)]
                continue
            if art is None or kopf is None:
                continue
            zellen = ausklappen(zeile)
            if len(zellen) != len(kopf):
                continue
            satz_i = [i for i, k in enumerate(kopf) if "Satz" in k]
            if not satz_i:
                continue
            halb = satz_i[0] // 2
            heim, gast = spieler(zellen[:halb]), spieler(zellen[halb:satz_i[0]])
            if not heim and not gast:
                continue
            k = {name: i for i, name in enumerate(kopf)}
            saetze = [norm(zellen[i]["text"]) for i in satz_i if ERG_RE.match(norm(zellen[i]["text"]))]
            mp = norm(zellen[k["Matchpunkte"]]["text"]) if "Matchpunkte" in k else ""
            art.append({"heim": heim, "gast": gast, "saetze": saetze, "mp": mp if ERG_RE.match(mp) else ""})
    return {"einzel": einzel, "doppel": doppel}


def berichte_abrufen(auswahl):
    rest = MAX_BERICHTE
    ordner = DATEN / "berichte"
    ordner.mkdir(parents=True, exist_ok=True)
    # neueste Saison zuerst (Winter 2026/2027 vor Sommer 2026 …)
    def alter(name):
        m = re.match(r"(Winter|Sommer) (\d{4})", name)
        return (int(m[2]), 1 if m[1] == "Winter" else 0) if m else (0, 0)
    for saison, ids in sorted(auswahl.get("mannschaften", {}).items(), key=lambda x: alter(x[0]), reverse=True):
        ids = set(ids)
        if not ids:
            continue
        datei = ordner / f"{slug(saison)}.json"
        cache = json.loads(datei.read_text(encoding="utf-8")) if datei.exists() else {}
        neu = 0
        for vid in auswahl.get("vereine", []):
            f = DATEN / vid / f"{slug(saison)}.json"
            if not f.exists():
                continue
            for s in json.loads(f.read_text(encoding="utf-8"))["spiele"]:
                if not (s["bericht"] and s["matchpunkte"] and s["id"] and ids & set(s["mannschaften"])) or s["id"] in cache:
                    continue
                if rest <= 0:
                    break
                html = holen(s["bericht"])
                rest -= 1
                if html:
                    b = parse_bericht(html)
                    if b["einzel"] or b["doppel"]:
                        cache[s["id"]] = b
                        neu += 1
        if neu:
            schreiben(datei, cache)
            print(f"Spielberichte {saison}: {neu} neu, {len(cache)} gesamt")
    if rest <= 0:
        print("Grenze für Spielberichte erreicht, Rest folgt beim nächsten Abruf.")


# ================================================================= Meldelisten (LK der gemeldeten Spieler)

MAX_MELDELISTEN = 30          # Seitenabrufe je Lauf
ROEMISCH = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10}


def lk_zahl(text):
    m = re.search(r"(\d+(?:,\d+)?)", text or "")
    return float(m[1].replace(",", ".")) if m else None


def parse_meldeliste(html):
    p = zerlegen(html)
    nummer = 1
    spieler_ = []
    for t in p.tabellen:
        kopf = None
        for zeile in t["zeilen"]:
            texte = [norm(z["text"]) for z in zeile]
            if len(texte) == 2 and texte[0] == "Mannschaft":
                m = re.search(r"\s([IVX]+)$", texte[1])
                nummer = ROEMISCH.get(m[1], 1) if m else 1
            if any(z["tag"] == "th" for z in zeile):
                kopf = texte
                continue
            if not kopf or "LK" not in kopf or "Name, Vorname" not in kopf:
                continue
            zellen = [norm(z["text"]) for z in ausklappen(zeile)]
            if len(zellen) != len(kopf):
                continue
            k = {n: i for i, n in enumerate(kopf)}
            name = re.sub(r"\s*\(\d{4}\)\s*$", "", zellen[k["Name, Vorname"]])
            mannschaft = int(zellen[k["Mannschaft"]]) if "Mannschaft" in k and zellen[k["Mannschaft"]].isdigit() else None
            spieler_.append({"rang": zellen[k.get("Rang", 0)], "mannschaft": mannschaft,
                             "lk": lk_zahl(zellen[k["LK"]]), "name": name})
    stamm = [x["lk"] for x in spieler_ if x["mannschaft"] == nummer and x["lk"] is not None]
    if not stamm:
        stamm = [x["lk"] for x in spieler_ if x["lk"] is not None]
    return {"nummer": nummer, "schnitt": round(sum(stamm) / len(stamm), 1) if stamm else None,
            "anzahl": len(stamm), "spieler": spieler_}


def meldelisten_abrufen(auswahl, aktuelle_saisons):
    """Nur gewählte Mannschaften. Laufende Saison höchstens wöchentlich neu, andere Saisons einmal."""
    rest = MAX_MELDELISTEN
    ordner = DATEN / "meldelisten"
    ordner.mkdir(parents=True, exist_ok=True)
    grenze = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat(timespec="seconds")
    for saison, ids in auswahl.get("mannschaften", {}).items():
        ids = set(ids)
        datei = ordner / f"{slug(saison)}.json"
        cache = json.loads(datei.read_text(encoding="utf-8")) if datei.exists() else {}
        neu = 0
        for vid in auswahl.get("vereine", []):
            f = DATEN / vid / f"{slug(saison)}.json"
            if not f.exists():
                continue
            for t in json.loads(f.read_text(encoding="utf-8"))["mannschaften"]:
                if t["id"] not in ids or not t.get("meldeliste"):
                    continue
                alt = cache.get(t["id"])
                if alt and (saison not in aktuelle_saisons or alt["stand"] > grenze):
                    continue
                if rest <= 0:
                    break
                html = holen(t["meldeliste"])
                rest -= 1
                if html:
                    m = parse_meldeliste(html)
                    if m["spieler"]:
                        cache[t["id"]] = {"stand": jetzt(), **m}
                        neu += 1
        if neu:
            schreiben(datei, cache)
            print(f"Meldelisten {saison}: {neu} neu, {len(cache)} gesamt")


# ================================================================= Verzeichnis

def verzeichnis(vereine_liste, aktuell_je_verein):
    namen = {v["id"]: v["name"] for v in vereine_liste}
    saisons = {}
    for f in DATEN.glob("*/*.json"):
        if not f.parent.name.isdigit():
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        e = saisons.setdefault(d["saison"], {"name": d["saison"], "beginn": "9999", "vereine": {}})
        e["beginn"] = min([e["beginn"]] + [s["datum"] for s in d["spiele"][:1]])
        e["vereine"][f.parent.name] = {"datei": f"data/tennis/{f.parent.name}/{f.name}", "stand": d["stand"],
                                       "name": namen.get(f.parent.name, d["verein"]["name"])}
    for e in saisons.values():
        if e["beginn"] == "9999":
            m = re.match(r"(Winter|Sommer) (\d{4})", e["name"])
            e["beginn"] = f"{m[2]}-{'10' if m[1] == 'Winter' else '05'}-01"
        b = DATEN / "berichte" / f"{slug(e['name'])}.json"
        e["berichte"] = f"data/tennis/berichte/{b.name}" if b.exists() else None
        ml = DATEN / "meldelisten" / f"{slug(e['name'])}.json"
        e["meldelisten"] = f"data/tennis/meldelisten/{ml.name}" if ml.exists() else None
    aktuell = max(aktuell_je_verein.values(), key=lambda n: saisons.get(n, {}).get("beginn", ""), default=None) \
        if aktuell_je_verein else None
    if not aktuell:
        alt = DATEN / "saisons.json"
        aktuell = json.loads(alt.read_text(encoding="utf-8")).get("aktuell") if alt.exists() else None
    liste = sorted(saisons.values(), key=lambda e: e["beginn"], reverse=True)
    for e in liste:
        e["aktuell"] = e["name"] == aktuell
    schreiben(DATEN / "saisons.json", {"stand": jetzt(), "aktuell": aktuell, "saisons": liste})


# ================================================================= Hilfen + Start

def jetzt():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def schreiben(datei, daten):
    datei.parent.mkdir(parents=True, exist_ok=True)
    datei.write_text(json.dumps(daten, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main():
    """Aufruf: tennis.py [--schnell | --rest]
    --schnell: nur laufende Saison aller Vereine (für den Aktualisieren-Knopf, ca. 1 Minute)
    --rest:    kommende/frühere Saisons und Spielberichte (läuft direkt danach im Hintergrund)"""
    teil = "aktuell" if "--schnell" in sys.argv else "rest" if "--rest" in sys.argv else "alles"
    auswahl = json.loads((WURZEL / "config" / "auswahl.json").read_text(encoding="utf-8")).get("tennis", {})
    vereine_liste = vereine_aktualisieren() if teil != "aktuell" or not (DATEN / "vereine.json").exists() \
        else json.loads((DATEN / "vereine.json").read_text(encoding="utf-8"))["vereine"]
    nach_id = {v["id"]: v for v in vereine_liste}
    aktuell = {}
    for vid in auswahl.get("vereine", []):
        name = verein_abrufen(nach_id.get(vid, {"id": vid, "name": vid}), teil)
        if name:
            aktuell[vid] = name
    if teil != "aktuell":
        berichte_abrufen(auswahl)
        meldelisten_abrufen(auswahl, set(aktuell.values()))
    verzeichnis(vereine_liste, aktuell)


if __name__ == "__main__":
    main()
