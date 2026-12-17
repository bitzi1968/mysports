#!/usr/bin/env python3
"""Holt Tennis-News per RSS (nur Schlagzeile, Quelle, Datum, kurzer Anriss, Link) -> data/news/tennis.json"""
import json, re, subprocess, html, sys, os
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_JE_QUELLE = 15
ANRISS = 200

def holen(url):
    r = subprocess.run(["curl", "-sL", "-m", "25", "-A", "dabei-news/1.0 (privat)", url], capture_output=True)
    return r.stdout

def text(s):
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()

def datum(s):
    s = (s or "").strip()
    try: d = parsedate_to_datetime(s)
    except Exception:
        try: d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except Exception: return None
    if d.tzinfo is None: d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc)

def lokal(tag): return tag.rsplit("}", 1)[-1]

def eintraege(xml):
    root = ET.fromstring(xml)
    for it in root.iter():
        if lokal(it.tag) not in ("item", "entry"): continue
        f = {}
        for c in it:
            k = lokal(c.tag)
            if k == "link": f.setdefault("link", c.get("href") or (c.text or "").strip())
            elif k in ("title", "pubDate", "published", "updated", "description", "summary", "source"): f.setdefault(k, c.text or "")
        yield f

def main():
    cfg = json.load(open(os.path.join(ROOT, "config", "news.json"), encoding="utf-8"))
    alle, gesehen, bericht = [], set(), []
    for q in cfg["quellen"]:
        try:
            xml = holen(q["url"])
            n = 0
            for f in eintraege(xml):
                titel, link = text(f.get("title")), (f.get("link") or "").strip()
                d = datum(f.get("pubDate") or f.get("published") or f.get("updated"))
                if not titel or not link.startswith("http") or not d: continue
                quelle = q["name"]
                if q["url"].startswith("https://news.google.com") and f.get("source"):
                    quelle = text(f["source"]); titel = re.sub(r"\s+-\s+" + re.escape(quelle) + r"$", "", titel)
                schluessel = re.sub(r"\W+", "", titel.lower())[:60]
                if schluessel in gesehen: continue
                gesehen.add(schluessel)
                anriss = text(f.get("description") or f.get("summary"))
                if q["url"].startswith("https://news.google.com") or anriss.lower().startswith(titel.lower()[:30]): anriss = ""
                if len(anriss) > ANRISS: anriss = anriss[:ANRISS].rsplit(" ", 1)[0] + " …"
                alle.append({"titel": titel, "quelle": quelle, "datum": d.strftime("%Y-%m-%dT%H:%M:%SZ"),
                             "anriss": anriss, "link": link, "sprache": q["sprache"], "typ": q["typ"], "feed": q["name"]})
                n += 1
                if n >= MAX_JE_QUELLE: break
            bericht.append(f"{q['name']}: {n}")
        except Exception as e:
            bericht.append(f"{q['name']}: FEHLER {type(e).__name__} {str(e)[:60]}")
    print("\n".join(bericht))
    if not alle:
        print("Keine News erhalten, bestehende Datei bleibt."); return
    alle.sort(key=lambda x: x["datum"], reverse=True)
    pfad = os.path.join(ROOT, "data", "news", "tennis.json")
    os.makedirs(os.path.dirname(pfad), exist_ok=True)
    json.dump({"stand": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "eintraege": alle[:120]},
              open(pfad, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

main()
