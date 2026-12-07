#!/usr/bin/env bash
# Обновление CRM: резервная копия, новый код, сборка, перезапуск. Данные не затрагиваются.
#   cd /путь/к/репозиторию && git pull && sudo bash deploy/update.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root "$@"

[[ -f "${ENV_FILE}" ]] || die "Система не установлена: сначала запустите deploy/install.sh"

if [[ -f "$(env_get DATABASE_PATH)" ]]; then
  log "Резервная копия перед обновлением"
  bash "${DEPLOY_DIR}/backup.sh"
else
  warn "Базы данных ещё нет — резервная копия не делается"
fi

log "Копирую код в ${APP_DIR}"
sync_code

log "Зависимости и сборка клиента"
build_app

log "Обновляю служебные файлы"
sed -e "s|__APP_USER__|${APP_USER}|g" -e "s|__APP_DIR__|${APP_DIR}|g" \
  -e "s|__ENV_FILE__|${ENV_FILE}|g" -e "s|__DATA_DIR__|${DATA_DIR}|g" \
  "${DEPLOY_DIR}/crm.service.template" >"/etc/systemd/system/${SERVICE}"
install -m 0755 "${DEPLOY_DIR}/backup.sh" /usr/local/sbin/crm-backup
install -m 0644 "${DEPLOY_DIR}/lib.sh" /usr/local/sbin/lib.sh
systemctl daemon-reload

log "Перезапускаю сервер (миграции базы применяются при старте)"
systemctl restart "${SERVICE}"
if ! wait_for_health; then
  die "Сервер не поднялся после обновления. Журнал: journalctl -u ${SERVICE} -n 50. Откат: deploy/restore.sh"
fi

# Конфигурация Nginx могла измениться в новой версии.
SERVER_NAME="$(env_get CRM_SERVER_NAME)"
if [[ -n "${SERVER_NAME}" ]]; then
  if [[ -f "/etc/letsencrypt/live/${SERVER_NAME}/fullchain.pem" ]]; then
    render_nginx "${SERVER_NAME}" "/etc/letsencrypt/live/${SERVER_NAME}/fullchain.pem" \
      "/etc/letsencrypt/live/${SERVER_NAME}/privkey.pem"
  elif [[ -f "${SSL_DIR}/crm.crt" ]]; then
    render_nginx "${SERVER_NAME}" "${SSL_DIR}/crm.crt" "${SSL_DIR}/crm.key"
  fi
fi

log "Обновление завершено"
