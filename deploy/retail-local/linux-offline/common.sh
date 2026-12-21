#!/usr/bin/env bash

set -euo pipefail

readonly BMS_RUNTIME_ROOT=/var/lib/bms-retail-local
readonly BMS_PAYLOAD_ROOT=/opt/bms-retail-local
readonly BMS_ENV_FILE="$BMS_RUNTIME_ROOT/.env"
readonly BMS_COMPOSE_FILE="$BMS_RUNTIME_ROOT/compose.yml"

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || die "Run this command with sudo"
}

require_installed() {
  [[ -f $BMS_ENV_FILE && -f $BMS_COMPOSE_FILE ]] || \
    die "Setup is not complete. Run sudo bms-retail-local-setup"
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker Engine was not found"
  docker info >/dev/null 2>&1 || die "Docker Engine is not ready"
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 was not found"
}

compose() {
  # The LAN gateway belongs to the "lan" profile and is part of the stack only after
  # `bms-retail-local-lan enable` (stop/ps/backup then include it too).
  local profile=()
  if [[ -f $BMS_ENV_FILE ]] && grep -qx 'BMS_LOCAL_LAN_ENABLED=1' "$BMS_ENV_FILE"; then
    profile=(--profile lan)
  fi
  docker compose --env-file "$BMS_ENV_FILE" -f "$BMS_COMPOSE_FILE" ${profile[@]+"${profile[@]}"} "$@"
}

env_value() {
  local name=$1
  sed -n "s/^${name}=//p" "$BMS_ENV_FILE" | tail -n 1
}

wait_healthy() {
  local deadline=$((SECONDS + 240))
  local web_port ws_port
  web_port=$(env_value BMS_LOCAL_WEB_PORT)
  ws_port=$(env_value BMS_LOCAL_WS_PORT)
  while (( SECONDS < deadline )); do
    if curl --fail --silent --show-error --max-time 4 \
        "http://127.0.0.1:${web_port}/admin/login" >/dev/null 2>&1 && \
       curl --fail --silent --show-error --max-time 4 \
        "http://127.0.0.1:${ws_port}/readyz" >/dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  compose ps >&2 || true
  die "System health check timed out after 240 seconds. Run sudo bms-retail-local-doctor"
}

# Free space on the filesystem holding a path, as a whole percentage of its size.
free_percent() {
  df -P "$1" 2>/dev/null | awk 'NR == 2 { used = $5; sub(/%$/, "", used); if (used ~ /^[0-9]+$/) print 100 - used; else exit 1 }'
}

# pass at 15 % free or more, warn below 15 %, fail below 5 % (the database shares this disk).
disk_level() {
  local percent=$1
  [[ $percent =~ ^[0-9]+$ ]] || { printf 'unknown\n'; return; }
  if (( percent < 5 )); then printf 'fail\n'
  elif (( percent < 15 )); then printf 'warn\n'
  else printf 'pass\n'
  fi
}
