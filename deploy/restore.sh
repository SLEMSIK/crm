#!/usr/bin/env bash
# Восстановление из резервной копии. Текущие база и файлы заменяются содержимым архива.
#   sudo bash deploy/restore.sh                — показать список копий
#   sudo bash deploy/restore.sh crm-2026-01-15_03-30-00.tar.gz
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root "$@"

if [[ $# -eq 0 ]]; then
  log "Доступные копии в ${BACKUP_DIR}:"
  ls -1t "${BACKUP_DIR}"/crm-*.tar.gz 2>/dev/null || warn "Копий пока нет"
  exit 0
fi

ARCHIVE="$1"
[[ -f "${ARCHIVE}" ]] || ARCHIVE="${BACKUP_DIR}/$1"
[[ -f "${ARCHIVE}" ]] || die "Архив не найден: $1"

DB_PATH="$(env_get DATABASE_PATH)"
UPLOAD_DIR="$(env_get UPLOAD_DIR)"
[[ -n "${DB_PATH}" && -n "${UPLOAD_DIR}" ]] || die "В ${ENV_FILE} не заданы DATABASE_PATH и UPLOAD_DIR"

if [[ "${CRM_RESTORE_YES:-}" != "1" ]]; then
  read -r -p "Текущие данные будут заменены копией $(basename "${ARCHIVE}"). Продолжить? [y/N] " answer
  [[ "${answer}" =~ ^[yYдД]$ ]] || die "Отменено"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
log "Распаковываю ${ARCHIVE}"
tar -xzf "${ARCHIVE}" -C "${WORK}"
[[ -f "${WORK}/crm.sqlite" ]] || die "В архиве нет базы данных crm.sqlite"
[[ "$(sqlite3 "${WORK}/crm.sqlite" 'PRAGMA integrity_check;')" == "ok" ]] ||
  die "База в архиве повреждена"

# На случай ошибки сохраняем текущее состояние.
if [[ -f "${DB_PATH}" ]]; then
  log "Сохраняю текущее состояние перед заменой"
  bash "${DEPLOY_DIR}/backup.sh" || warn "Не удалось сохранить текущее состояние"
fi

log "Останавливаю сервер"
systemctl stop "${SERVICE}"

install -d -o "${APP_USER}" -g "${APP_USER}" -m 0750 "$(dirname "${DB_PATH}")" "${UPLOAD_DIR}"
rm -f "${DB_PATH}-wal" "${DB_PATH}-shm"
install -o "${APP_USER}" -g "${APP_USER}" -m 0640 "${WORK}/crm.sqlite" "${DB_PATH}"
if [[ -d "${WORK}/$(basename "${UPLOAD_DIR}")" ]]; then
  rsync -a --delete "${WORK}/$(basename "${UPLOAD_DIR}")/" "${UPLOAD_DIR}/"
fi
chown -R "${APP_USER}:${APP_USER}" "${UPLOAD_DIR}"

log "Запускаю сервер"
systemctl start "${SERVICE}"
wait_for_health || die "Сервер не запустился. Журнал: journalctl -u ${SERVICE} -n 50"
log "Восстановление завершено"
