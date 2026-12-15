#!/usr/bin/env bash
# Daten committen und pushen (von GitHub Actions aufgerufen)
set -e
git config user.name "nuLiga-Abruf"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A data
if git diff --cached --quiet; then echo "Keine Änderung."; exit 0; fi
git commit -q -m "Daten ($1): nuLiga-Abruf $(TZ=Europe/Berlin date '+%d.%m.%Y %H:%M')"
for i in 1 2 3; do git pull --rebase --quiet && git push && exit 0; sleep 5; done
exit 1
