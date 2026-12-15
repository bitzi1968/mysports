# dabei. – Ergebnisdienst (Schritt 1)

Private Web-App fürs iPhone: Ergebnisse und kommende Spiele der ausgewählten
Tennis-Mannschaften von Klipper THC (nuLiga Hamburger Tennis-Verband).

**App:** https://bitzi1968.github.io/mysports/ (in Safari öffnen → Teilen → „Zum Home-Bildschirm“)

## Aufbau
| Teil | Datei |
|---|---|
| Abruf von nuLiga (Vereinsseiten *Mannschaften* und *Begegnungen*) | `scraper/tennis.py` (nur Python-Standardbibliothek) |
| Zeitplan: Sa + So 21:00, Do 07:00 Hamburger Zeit, plus manuell | `.github/workflows/abruf.yml` |
| Ergebnisse und Spielplan je Saison | `data/saison/*.json`, Verzeichnis `data/saisons.json` (vom Abruf geschrieben) |
| Frühere Saisons (einmalig geholt) | `config/saisons.json` |
| Mannschaftsauswahl | `config/auswahl.json` (wird von der App gespeichert) |
| Verein / Quelle | `config/verein.json` |
| Web-App (GitHub Pages) | `index.html`, `app.js`, `style.css`, `manifest.webmanifest` |

## Manuell abrufen
- In der App: Knopf oben rechts (braucht einmalig einen GitHub-Schlüssel, siehe *Teams → Einstellungen*).
- Oder auf GitHub: *Actions → nuLiga-Abruf → Run workflow*.

## GitHub-Schlüssel für die App
github.com → Settings → Developer settings → Fine-grained tokens → *Generate new token*:
Repository access *Only select repositories → mysports*, Permissions *Contents: Read and write*
und *Actions: Read and write*. In der App unter *Teams → Einstellungen* einfügen.

## Lokal testen
```
python3 scraper/tennis.py
python3 -m http.server   # dann http://localhost:8000
```
