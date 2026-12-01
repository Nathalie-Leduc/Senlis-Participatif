#!/bin/bash -l
# ══════════════════════════════════════════════════════════
# Sauvegarde quotidienne (S5-23) — lancée par clevercloud/cron.json
#
# Chaque nuit à 2 h 47 (heure UTC, donc 3 h 47 l'hiver et 4 h 47 l'été
# à Senlis), soit 30 minutes AVANT la purge RGPD : si la purge effaçait
# un jour ce qu'elle n'aurait pas dû, la copie de la veille au soir
# contiendrait encore tout.
#
# Base PostgreSQL + images, chiffrées, envoyées vers le stockage S3
# séparé (Cellar), gardées 30 jours. Détail : api/scripts/backup.js,
# api/src/services/backup.js et le document 34 (§ 6 bis).
#
# « bash -l » : comme pour la purge, Clever Cloud n'ouvre les variables
# d'environnement qu'aux scripts lancés ainsi.
#
# Garde-fou : le même dépôt sert aussi le site (application Static).
# La sauvegarde ne tourne QUE là où SENLIS_BACKUP_CRON=true est défini,
# c'est-à-dire sur l'application de l'API.
# ══════════════════════════════════════════════════════════

set -euo pipefail

if [ "${SENLIS_BACKUP_CRON:-}" != "true" ]; then
  exit 0
fi

cd "$APP_HOME/api"
npm run backup
