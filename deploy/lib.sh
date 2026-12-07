#!/usr/bin/env bash
# Общие настройки и функции скриптов развёртывания. Подключается через source.
set -euo pipefail

APP_NAME="crm"
APP_USER="${CRM_USER:-crm}"
APP_DIR="${CRM_APP_DIR:-/opt/crm}"
DATA_DIR="${CRM_DATA_DIR:-/var/lib/crm}"
BACKUP_DIR="${CRM_BACKUP_DIR:-/var/backups/crm}"
ENV_DIR="/etc/crm"
ENV_FILE="${ENV_DIR}/crm.env"
SSL_DIR="/etc/ssl/crm"
NGINX_SITE="/etc/nginx/sites-available/${APP_NAME}.conf"
NGINX_SNIPPET="/etc/nginx/snippets/${APP_NAME}-security.conf"
CERTBOT_ROOT="/var/www/certbot"
SERVICE="${APP_NAME}.service"
BACKUP_KEEP_DAYS="${CRM_BACKUP_KEEP_DAYS:-14}"
# Только системные каталоги: Node.js берётся из /usr/bin, а не из nvm пользователя.
SYSTEM_PATH="/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin"

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$(dirname "${DEPLOY_DIR}")"

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[!]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[x]\033[0m %s\n' "$*" >&2; exit 1; }

require_root() {
  [[ "${EUID}" -eq 0 ]] || die "Запустите скрипт от root: sudo bash $0 $*"
}

# Читает значение переменной из файла окружения приложения.
env_get() {
  local key="$1"
  [[ -f "${ENV_FILE}" ]] || return 0
  grep -E "^${key}=" "${ENV_FILE}" | tail -n1 | cut -d= -f2-
}

# Записывает или заменяет переменную в файле окружения приложения.
env_set() {
  local key="$1" value="$2"
  if grep -qE "^${key}=" "${ENV_FILE}"; then
    local escaped
    escaped="$(printf '%s' "${value}" | sed -e 's/[\\&|]/\\&/g')"
    sed -i "s|^${key}=.*|${key}=${escaped}|" "${ENV_FILE}"
  else
    printf '%s=%s\n' "${key}" "${value}" >>"${ENV_FILE}"
  fi
}

# Копирует исходный код в каталог приложения, не трогая данные и настройки.
sync_code() {
  if [[ "${SRC_DIR}" == "${APP_DIR}" ]]; then
    return 0
  fi
  mkdir -p "${APP_DIR}"
  rsync -a --delete \
    --exclude '.git/' --exclude 'node_modules/' --exclude 'dist/' \
    --exclude 'data/' --exclude 'uploads/' --exclude 'backups/' \
    --exclude '.env' --exclude '.env.*' --exclude '.claude/' \
    "${SRC_DIR}/" "${APP_DIR}/"
}

# Устанавливает зависимости и собирает клиент от имени пользователя приложения.
build_app() {
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}"
  # PATH задаётся явно: если у root есть свой Node.js (nvm и т. п.), нативные модули
  # собрались бы под него, а служба запускается системным /usr/bin/node и падает.
  runuser -u "${APP_USER}" -- env -i HOME="/home/${APP_USER}" PATH="${SYSTEM_PATH}" bash -c \
    "cd '${APP_DIR}' && npm ci --no-audit --no-fund && npm run build -w client"
  # Модуль базы данных должен загружаться тем же Node.js, которым запускается служба.
  runuser -u "${APP_USER}" -- env -i HOME="/home/${APP_USER}" PATH="${SYSTEM_PATH}" \
    /usr/bin/node -e "process.chdir('${APP_DIR}'); require('${APP_DIR}/node_modules/better-sqlite3')(':memory:').prepare('select 1').get()" ||
    die "Модуль базы данных не работает под /usr/bin/node $(/usr/bin/node -v)"
}

# Ждёт, пока сервер приложения начнёт отвечать.
wait_for_health() {
  local port
  port="$(env_get API_PORT)"
  port="${port:-4000}"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Пишет конфигурацию Nginx. Аргументы: имя сервера, файл сертификата, файл ключа.
render_nginx() {
  local server_name="$1" cert="$2" key="$3" port
  port="$(env_get API_PORT)"
  port="${port:-4000}"
  mkdir -p "${CERTBOT_ROOT}" /etc/nginx/snippets
  install -m 0644 "${DEPLOY_DIR}/nginx/security-headers.conf" "${NGINX_SNIPPET}"
  sed -e "s|__SERVER_NAME__|${server_name}|g" \
    -e "s|__SSL_CERT__|${cert}|g" \
    -e "s|__SSL_KEY__|${key}|g" \
    -e "s|__APP_DIR__|${APP_DIR}|g" \
    -e "s|__API_PORT__|${port}|g" \
    -e "s|__CERTBOT_ROOT__|${CERTBOT_ROOT}|g" \
    -e "s|__SNIPPET__|${NGINX_SNIPPET}|g" \
    "${DEPLOY_DIR}/nginx/crm.conf.template" >"${NGINX_SITE}"
  ln -sfn "${NGINX_SITE}" "/etc/nginx/sites-enabled/${APP_NAME}.conf"
  rm -f /etc/nginx/sites-enabled/default
  nginx -t
  systemctl reload nginx || systemctl restart nginx
}
