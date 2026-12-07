#!/usr/bin/env bash
# HTTPS с самоподписанным сертификатом — для локальной сети без домена.
#   sudo bash deploy/https-selfsigned.sh 192.168.1.10
# Браузер один раз предупредит о недоверенном сертификате.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root "$@"

NAME="${1:-$(env_get CRM_SERVER_NAME)}"
[[ -n "${NAME}" ]] || die "Укажите IP-адрес или имя сервера: bash $0 192.168.1.10"

CERT="${SSL_DIR}/crm.crt"
KEY="${SSL_DIR}/crm.key"
install -d -m 0700 "${SSL_DIR}"

if [[ "${NAME}" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  SAN="IP:${NAME}"
else
  SAN="DNS:${NAME}"
fi

# Сертификат перевыпускается, если его нет, он выписан на другое имя или истекает через месяц.
if [[ ! -f "${CERT}" ]] ||
  ! openssl x509 -in "${CERT}" -noout -ext subjectAltName 2>/dev/null | grep -q "${NAME}" ||
  ! openssl x509 -in "${CERT}" -noout -checkend 2592000 >/dev/null; then
  log "Выпускаю самоподписанный сертификат для ${NAME} на 825 дней"
  openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
    -keyout "${KEY}" -out "${CERT}" \
    -subj "/CN=${NAME}" -addext "subjectAltName=${SAN}" >/dev/null 2>&1
  chmod 0600 "${KEY}"
fi

env_set CRM_SERVER_NAME "${NAME}"
env_set CLIENT_URL "https://${NAME}"
render_nginx "${NAME}" "${CERT}" "${KEY}"
if systemctl is-enabled --quiet "${SERVICE}" 2>/dev/null; then
  systemctl restart "${SERVICE}"
fi
log "HTTPS включён: https://${NAME} (самоподписанный сертификат)"
