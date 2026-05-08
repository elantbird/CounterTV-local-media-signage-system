#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/.." && pwd)

APP_NAME=${APP_NAME:-countertv}
APP_ROOT=${APP_ROOT:-/opt/$APP_NAME}
APP_USER=${APP_USER:-www-data}
APP_GROUP=${APP_GROUP:-www-data}
APP_HOST=${APP_HOST:-127.0.0.1}
APP_PORT=${APP_PORT:-8080}
RUN_ROOT=${RUN_ROOT:-}
SERVER_NAME=${SERVER_NAME:-$(hostname -f 2>/dev/null || hostname)}
DISABLE_DEFAULT_SITE=${DISABLE_DEFAULT_SITE:-0}
WATCH_MODE=${WATCH_MODE:-0}
ALT_HTTP_PORT=${ALT_HTTP_PORT:-${PUBLIC_PORT:-0}}

SERVICE_NAME="${APP_NAME}.service"
SITE_NAME="${APP_NAME}.conf"
ALT_HTTP_SITE_NAME="${APP_NAME}-alt-http.conf"
PORT_CONF_NAME="${APP_NAME}-port.conf"
ENV_FILE="/etc/default/$APP_NAME"
SERVICE_FILE="/etc/systemd/system/$SERVICE_NAME"
SITE_FILE="/etc/apache2/sites-available/$SITE_NAME"
ALT_HTTP_SITE_FILE="/etc/apache2/sites-available/$ALT_HTTP_SITE_NAME"
PORT_CONF_FILE="/etc/apache2/conf-available/$PORT_CONF_NAME"
NODE_BIN=${NODE_BIN:-}

if [[ $EUID -ne 0 ]]; then
  echo "Run this script with sudo or as root."
  exit 1
fi

for command_name in apache2ctl a2disconf a2dissite a2enconf a2enmod a2ensite systemctl rsync; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found: $command_name"
    exit 1
  fi
done

resolve_node_bin() {
  local candidate

  if [[ -n "$NODE_BIN" ]] && [[ -x "$NODE_BIN" ]]; then
    printf '%s\n' "$NODE_BIN"
    return 0
  fi

  if candidate=$(command -v node 2>/dev/null); then
    printf '%s\n' "$candidate"
    return 0
  fi

  for candidate in /usr/bin/node /usr/local/bin/node /snap/bin/node; do
    if [[ -x "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  return 1
}

if ! NODE_BIN=$(resolve_node_bin); then
  echo "Node.js was not found in sudo PATH."
  echo "Install Node.js system-wide or rerun with NODE_BIN set explicitly."
  echo "Example: sudo NODE_BIN=$(command -v node) SERVER_NAME=counter.j2b.com ./deploy/deploy-apache.sh"
  exit 1
fi

if [[ "$NODE_BIN" == /home/* ]]; then
  NODE_OWNER=$(stat -c '%U' "$NODE_BIN")
  NODE_GROUP=$(stat -c '%G' "$NODE_BIN")

  if [[ "$APP_USER" != "$NODE_OWNER" ]]; then
    echo "Resolved NODE_BIN is inside a home directory: $NODE_BIN"
    echo "That path is typically not executable by $APP_USER."
    echo "Rerun with APP_USER=$NODE_OWNER APP_GROUP=$NODE_GROUP"
    echo "Example: sudo NODE_BIN=$NODE_BIN APP_USER=$NODE_OWNER APP_GROUP=$NODE_GROUP SERVER_NAME=$SERVER_NAME ./deploy/deploy-apache.sh"
    exit 1
  fi
fi

if [[ -z "$RUN_ROOT" ]]; then
  RUN_ROOT=$APP_ROOT
fi

NODE_ARGS=""
if [[ "$WATCH_MODE" == "1" ]]; then
  NODE_ARGS="--watch"
fi

render_template() {
  local template_file=$1
  sed \
    -e "s|__APP_NAME__|$APP_NAME|g" \
    -e "s|__APP_ROOT__|$APP_ROOT|g" \
    -e "s|__RUN_ROOT__|$RUN_ROOT|g" \
    -e "s|__APP_USER__|$APP_USER|g" \
    -e "s|__APP_GROUP__|$APP_GROUP|g" \
    -e "s|__APP_HOST__|$APP_HOST|g" \
    -e "s|__APP_PORT__|$APP_PORT|g" \
    -e "s|__ALT_HTTP_PORT__|$ALT_HTTP_PORT|g" \
    -e "s|__SERVER_NAME__|$SERVER_NAME|g" \
    -e "s|__NODE_BIN__|$NODE_BIN|g" \
    -e "s|__NODE_ARGS__|$NODE_ARGS|g" \
    "$template_file"
}

echo "Deploying CounterTV"
echo "App root: $APP_ROOT"
echo "Run root: $RUN_ROOT"

if [[ "$RUN_ROOT" == "$APP_ROOT" ]]; then
  install -d -m 0755 "$APP_ROOT" "$APP_ROOT/public"
  install -d -m 0775 -o "$APP_USER" -g "$APP_GROUP" "$APP_ROOT/data" "$APP_ROOT/data/media"
  rsync -av --delete \
    --exclude ".git" \
    --exclude "node_modules" \
    --exclude ".DS_Store" \
    "$REPO_ROOT/public/" "$APP_ROOT/public/"
  install -m 0644 "$REPO_ROOT/package.json" "$APP_ROOT/package.json"
  install -m 0644 "$REPO_ROOT/server.mjs" "$APP_ROOT/server.mjs"

  if [[ -d "$REPO_ROOT/data" ]]; then
    rsync -av \
      --exclude ".DS_Store" \
      "$REPO_ROOT/data/" "$APP_ROOT/data/"
  fi

  chown -R root:root "$APP_ROOT/public"
  chown root:root "$APP_ROOT/package.json" "$APP_ROOT/server.mjs"
  chown -R "$APP_USER:$APP_GROUP" "$APP_ROOT/data"
else
  if [[ ! -d "$RUN_ROOT" ]]; then
    echo "RUN_ROOT does not exist: $RUN_ROOT"
    exit 1
  fi
fi

cat > "$ENV_FILE" <<EOF
HOST=$APP_HOST
PORT=$APP_PORT
EOF
chmod 0644 "$ENV_FILE"

render_template "$SCRIPT_DIR/countertv.service.template" > "$SERVICE_FILE"
chmod 0644 "$SERVICE_FILE"

render_template "$SCRIPT_DIR/apache-countertv.conf.template" > "$SITE_FILE"
chmod 0644 "$SITE_FILE"

if [[ -n "$ALT_HTTP_PORT" && "$ALT_HTTP_PORT" != "0" ]]; then
  render_template "$SCRIPT_DIR/apache-countertv-alt-http.conf.template" > "$ALT_HTTP_SITE_FILE"
  chmod 0644 "$ALT_HTTP_SITE_FILE"

  render_template "$SCRIPT_DIR/apache-countertv-port.conf.template" > "$PORT_CONF_FILE"
  chmod 0644 "$PORT_CONF_FILE"
fi

a2enmod proxy proxy_http >/dev/null
a2ensite "$SITE_NAME" >/dev/null

if [[ -e "/etc/apache2/sites-enabled/zz-${APP_NAME}-redirect.conf" || -e "/etc/apache2/sites-available/zz-${APP_NAME}-redirect.conf" ]]; then
  a2dissite "zz-${APP_NAME}-redirect.conf" >/dev/null || true
fi

if [[ -n "$ALT_HTTP_PORT" && "$ALT_HTTP_PORT" != "0" ]]; then
  a2enconf "$PORT_CONF_NAME" >/dev/null
  a2ensite "$ALT_HTTP_SITE_NAME" >/dev/null
else
  if [[ -e "/etc/apache2/sites-enabled/$ALT_HTTP_SITE_NAME" || -e "/etc/apache2/sites-available/$ALT_HTTP_SITE_NAME" ]]; then
    a2dissite "$ALT_HTTP_SITE_NAME" >/dev/null || true
  fi
  if [[ -e "/etc/apache2/conf-enabled/$PORT_CONF_NAME" || -e "/etc/apache2/conf-available/$PORT_CONF_NAME" ]]; then
    a2disconf "$PORT_CONF_NAME" >/dev/null || true
  fi
fi

if [[ "$DISABLE_DEFAULT_SITE" == "1" ]] && [[ -e /etc/apache2/sites-enabled/000-default.conf ]]; then
  a2dissite 000-default.conf >/dev/null
fi

apache2ctl configtest
systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"
systemctl restart "$SERVICE_NAME"
systemctl restart apache2

echo
echo "Deployment complete."
echo "App root:     $APP_ROOT"
echo "Run root:     $RUN_ROOT"
echo "Backend URL:  http://$APP_HOST:$APP_PORT"
echo "Public URL:   http://$SERVER_NAME/"
if [[ -n "$ALT_HTTP_PORT" && "$ALT_HTTP_PORT" != "0" ]]; then
  echo "Alt HTTP URL: http://$SERVER_NAME:$ALT_HTTP_PORT/"
fi
echo "Watch mode:   $WATCH_MODE"
echo "Apache site:  $SITE_FILE"
if [[ -n "$ALT_HTTP_PORT" && "$ALT_HTTP_PORT" != "0" ]]; then
  echo "Alt HTTP vhost: $ALT_HTTP_SITE_FILE"
  echo "Port conf:    $PORT_CONF_FILE"
fi
echo "Systemd unit: $SERVICE_FILE"
echo "Server name:  $SERVER_NAME"
