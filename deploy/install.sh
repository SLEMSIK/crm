#!/usr/bin/env bash
# Установка CRM на чистый Ubuntu 22.04 / 24.04. Скрипт можно запускать повторно.
#
#   sudo ADMIN_EMAIL=you@company.ru ADMIN_PASSWORD='надёжный-пароль' bash deploy/install.sh
#
# Необязательные переменные:
#   CRM_DOMAIN    — домен или IP, по которому открывается система (по умолчанию IP сервера);
#   CRM_LE_EMAIL  — почта для Let's Encrypt: если задана вместе с доменом, выпускается
#                   настоящий сертификат, иначе — самоподписанный.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root "$@"

. /etc/os-release
[[ "${ID}" == "ubuntu" ]] || die "Скрипт рассчитан на Ubuntu 22.04 / 24.04"
case "${VERSION_ID}" in
  22.04 | 24.04) ;;
  *) warn "Версия Ubuntu ${VERSION_ID} не проверялась, продолжаю" ;;
esac

export DEBIAN_FRONTEND=noninteractive

log "Системные пакеты"
apt-get update -y
apt-get install -y ca-certificates curl gnupg rsync openssl sqlite3 cron nginx build-essential python3

# Нужен системный Node.js от 22-й версии (требование модуля базы данных better-sqlite3).
# Если его нет или он старше — ставится 22 LTS из NodeSource.
# Node.js из nvm в домашней папке не годится: служба работает от пользователя ${APP_USER}.
node_major() { /usr/bin/node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/'; }
log "Node.js"
if [[ ! -x /usr/bin/node ]] || [[ "$(node_major)" -lt 22 ]]; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key |
    gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
    >/etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi
[[ -x /usr/bin/npm ]] || die "Не найден /usr/bin/npm. Установите пакет npm или Node.js из NodeSource"
log "Node.js $(/usr/bin/node -v), npm $(/usr/bin/npm -v)"

log "Пользователь и каталоги"
if ! id -u "${APP_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "/home/${APP_USER}" --shell /usr/sbin/nologin "${APP_USER}"
fi
install -d -o "${APP_USER}" -g "${APP_USER}" -m 0750 "${DATA_DIR}" "${DATA_DIR}/data" "${DATA_DIR}/uploads"
install -d -o root -g root -m 0700 "${BACKUP_DIR}"
install -d -o root -g "${APP_USER}" -m 0750 "${ENV_DIR}"

SERVER_NAME="${CRM_DOMAIN:-$(env_get CRM_SERVER_NAME)}"
if [[ -z "${SERVER_NAME}" ]]; then
  SERVER_NAME="$(hostname -I | awk '{print $1}')"
fi
[[ -n "${SERVER_NAME}" ]] || die "Не удалось определить адрес сервера. Задайте CRM_DOMAIN"

log "Настройки приложения: ${ENV_FILE}"
if [[ ! -f "${ENV_FILE}" ]]; then
  [[ -n "${ADMIN_EMAIL:-}" && -n "${ADMIN_PASSWORD:-}" ]] ||
    die "Для первой установки задайте ADMIN_EMAIL и ADMIN_PASSWORD (не короче 8 символов)"
  [[ "${#ADMIN_PASSWORD}" -ge 8 ]] || die "ADMIN_PASSWORD должен быть не короче 8 символов"
  umask 027
  cat >"${ENV_FILE}" <<ENV
NODE_ENV=production
HOST=127.0.0.1
API_PORT=4000
CLIENT_URL=https://${SERVER_NAME}
DATABASE_PATH=${DATA_DIR}/data/crm.sqlite
UPLOAD_DIR=${DATA_DIR}/uploads
MAX_FILE_SIZE_MB=200
JWT_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n/+=')
ACCESS_TOKEN_TTL_MIN=15
REFRESH_TOKEN_TTL_DAYS=30
SESSION_TTL_HOURS=12
ADMIN_EMAIL=${ADMIN_EMAIL}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
CRM_SERVER_NAME=${SERVER_NAME}
ENV
  umask 022
else
  log "Файл настроек уже есть — оставляю как есть"
  env_set CRM_SERVER_NAME "${SERVER_NAME}"
fi
chown root:"${APP_USER}" "${ENV_FILE}"
chmod 0640 "${ENV_FILE}"

log "Код приложения: ${APP_DIR}"
sync_code
build_app

log "Служба systemd"
sed -e "s|__APP_USER__|${APP_USER}|g" -e "s|__APP_DIR__|${APP_DIR}|g" \
  -e "s|__ENV_FILE__|${ENV_FILE}|g" -e "s|__DATA_DIR__|${DATA_DIR}|g" \
  "${DEPLOY_DIR}/crm.service.template" >"/etc/systemd/system/${SERVICE}"
systemctl daemon-reload
systemctl enable "${SERVICE}" >/dev/null
systemctl restart "${SERVICE}"
wait_for_health || die "Сервер не запустился. Журнал: journalctl -u ${SERVICE} -n 50"

log "HTTPS и Nginx"
if [[ -n "${CRM_DOMAIN:-}" && -n "${CRM_LE_EMAIL:-}" ]]; then
  bash "${DEPLOY_DIR}/https-certbot.sh" "${CRM_DOMAIN}" "${CRM_LE_EMAIL}"
elif [[ -f "/etc/letsencrypt/live/${SERVER_NAME}/fullchain.pem" ]]; then
  render_nginx "${SERVER_NAME}" "/etc/letsencrypt/live/${SERVER_NAME}/fullchain.pem" \
    "/etc/letsencrypt/live/${SERVER_NAME}/privkey.pem"
else
  bash "${DEPLOY_DIR}/https-selfsigned.sh" "${SERVER_NAME}"
fi
systemctl enable nginx >/dev/null

log "Ежедневные резервные копии"
install -m 0755 "${DEPLOY_DIR}/backup.sh" /usr/local/sbin/crm-backup
install -m 0644 "${DEPLOY_DIR}/lib.sh" /usr/local/sbin/lib.sh
cat >/etc/cron.d/crm-backup <<CRON
# Резервная копия CRM каждый день в 03:30.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 3 * * * root /usr/local/sbin/crm-backup >>/var/log/crm-backup.log 2>&1
CRON
chmod 0644 /etc/cron.d/crm-backup
systemctl enable --now cron >/dev/null

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 'Nginx Full' >/dev/null || true
fi

log "Готово. Откройте https://${SERVER_NAME} и войдите как ${ADMIN_EMAIL:-$(env_get ADMIN_EMAIL)}"
log "После первого входа удалите строку ADMIN_PASSWORD из ${ENV_FILE}"
