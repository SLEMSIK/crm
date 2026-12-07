#!/usr/bin/env bash
# Резервная копия: согласованный снимок базы SQLite + архив загруженных файлов.
# Копии старше 14 дней удаляются. Запускается cron ежедневно, можно и вручную:
#   sudo bash deploy/backup.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib.sh"
require_root "$@"

DB_PATH="$(env_get DATABASE_PATH)"
UPLOAD_DIR="$(env_get UPLOAD_DIR)"
[[ -n "${DB_PATH}" && -f "${DB_PATH}" ]] || die "База данных не найдена: ${DB_PATH:-не задана}"
[[ -n "${UPLOAD_DIR}" && -d "${UPLOAD_DIR}" ]] || die "Каталог загрузок не найден: ${UPLOAD_DIR:-не задан}"

install -d -m 0700 "${BACKUP_DIR}"
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
WORK="$(mktemp -d "${BACKUP_DIR}/.work.XXXXXX")"
trap 'rm -rf "${WORK}"' EXIT

# .backup делает целостный снимок даже при работающем сервере.
sqlite3 "${DB_PATH}" ".timeout 10000" ".backup '${WORK}/crm.sqlite'"
[[ "$(sqlite3 "${WORK}/crm.sqlite" 'PRAGMA integrity_check;')" == "ok" ]] ||
  die "Снимок базы не прошёл проверку целостности"

ARCHIVE="${BACKUP_DIR}/crm-${STAMP}.tar.gz"
tar -czf "${ARCHIVE}.part" \
  -C "${WORK}" crm.sqlite \
  -C "$(dirname "${UPLOAD_DIR}")" --exclude="$(basename "${UPLOAD_DIR}")/tmp" "$(basename "${UPLOAD_DIR}")"
mv "${ARCHIVE}.part" "${ARCHIVE}"
chmod 0600 "${ARCHIVE}"

# Ротация.
find "${BACKUP_DIR}" -maxdepth 1 -name 'crm-*.tar.gz' -type f -mtime "+${BACKUP_KEEP_DAYS}" -delete
find "${BACKUP_DIR}" -maxdepth 1 -name 'crm-*.tar.gz.part' -type f -mtime +1 -delete

log "Резервная копия: ${ARCHIVE} ($(du -h "${ARCHIVE}" | cut -f1))"
