#!/usr/bin/env bash
# HTTPS с сертификатом Let's Encrypt — когда у сервера есть домен, а порты 80 и 443
# открыты из интернета.
#   sudo bash deploy/https-certbot.sh crm.example.ru admin@example.ru
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root "$@"

DOMAIN="${1:-}"
EMAIL="${2:-}"
[[ -n "${DOMAIN}" && -n "${EMAIL}" ]] || die "Использование: bash $0 домен почта"

export DEBIAN_FRONTEND=noninteractive
if ! command -v certbot >/dev/null 2>&1; then
  log "Устанавливаю certbot"
  apt-get update -y
  apt-get install -y certbot
fi

LIVE="/etc/letsencrypt/live/${DOMAIN}"

# Для проверки домена Nginx уже должен отвечать по HTTP: временно ставим самоподписанный.
if [[ ! -f "${LIVE}/fullchain.pem" ]]; then
  bash "${DEPLOY_DIR}/https-selfsigned.sh" "${DOMAIN}"
  log "Запрашиваю сертификат для ${DOMAIN}"
  certbot certonly --webroot -w "${CERTBOT_ROOT}" -d "${DOMAIN}" \
    --email "${EMAIL}" --agree-tos --non-interactive --keep-until-expiring
fi

# После каждого продления Nginx перечитывает сертификат.
install -d /etc/letsencrypt/renewal-hooks/deploy
cat >/etc/letsencrypt/renewal-hooks/deploy/crm-reload-nginx.sh <<'HOOK'
#!/usr/bin/env bash
systemctl reload nginx
HOOK
chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/crm-reload-nginx.sh

env_set CRM_SERVER_NAME "${DOMAIN}"
env_set CLIENT_URL "https://${DOMAIN}"
render_nginx "${DOMAIN}" "${LIVE}/fullchain.pem" "${LIVE}/privkey.pem"
if systemctl is-enabled --quiet "${SERVICE}" 2>/dev/null; then
  systemctl restart "${SERVICE}"
fi
log "HTTPS включён: https://${DOMAIN}. Продление — автоматически (certbot.timer)"
