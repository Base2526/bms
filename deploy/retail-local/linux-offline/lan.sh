#!/usr/bin/env bash
# BMS POS+ Retail Local - shop LAN gateway helpers (M1, docs/architecture/local-pos-server-lan.md)
#
# Sourced after common.sh. Everything here fails closed: an invalid address, a public IP,
# a raw service port bound off loopback, a missing firewall chain or a gateway that does not
# answer over TLS stops LAN mode instead of falling back to something less safe.

readonly BMS_LAN_ROOT="$BMS_RUNTIME_ROOT/lan"
readonly BMS_LAN_CA_DIR="$BMS_LAN_ROOT/ca"
readonly BMS_LAN_TLS_DIR="$BMS_LAN_ROOT/tls"
readonly BMS_LAN_FIREWALL_TAG=bms-retail-local-lan
# Apple platforms reject TLS server certificates valid for more than 825 days; stay well
# under it. Clients pin the CA key, so renewing this certificate never re-pairs a device.
readonly BMS_LAN_SERVER_CERT_DAYS=397
readonly BMS_LAN_CA_DAYS=3650

lan_enabled() {
  [[ -f $BMS_ENV_FILE && $(env_value BMS_LOCAL_LAN_ENABLED) == 1 ]]
}

set_env_value() {
  local name=$1 value=$2 tmp
  [[ $name =~ ^[A-Z][A-Z0-9_]*$ ]] || die "Invalid setting name"
  [[ $value != *$'\n'* && $value != *$'\r'* ]] || die "Invalid value for $name"
  tmp=$(mktemp "$BMS_RUNTIME_ROOT/.env.XXXXXX")
  grep -v "^${name}=" "$BMS_ENV_FILE" >"$tmp" || true
  printf '%s=%s\n' "$name" "$value" >>"$tmp"
  chmod 0600 "$tmp"
  mv -f "$tmp" "$BMS_ENV_FILE"
}

lan_valid_ipv4() {
  local ip=$1 octet
  [[ $ip =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  for octet in "${BASH_REMATCH[@]:1}"; do
    [[ $octet =~ ^(0|[1-9][0-9]{0,2})$ ]] && (( octet <= 255 )) || return 1
  done
}

lan_ipv4_to_int() {
  local a b c d
  IFS=. read -r a b c d <<<"$1"
  printf '%s' $(( (a << 24) | (b << 16) | (c << 8) | d ))
}

# RFC 1918 only. A shop server on a public or carrier-grade NAT address is internet
# exposure, which this profile does not support.
lan_is_private_ipv4() {
  local n
  n=$(lan_ipv4_to_int "$1")
  (( (n >> 24) == 10 )) && return 0
  (( (n >> 20) == ((172 << 4) | 1) )) && return 0
  (( (n >> 16) == ((192 << 8) | 168) )) && return 0
  return 1
}

# Prints the normalised network (a.b.c.d/p) when the CIDR is a private /16-/30 network
# that contains the address.
lan_subnet_for() {
  local cidr=$1 address=$2 net prefix mask n a
  [[ $cidr =~ ^([0-9.]+)/([0-9]{1,2})$ ]] || return 1
  net=${BASH_REMATCH[1]}
  prefix=${BASH_REMATCH[2]}
  lan_valid_ipv4 "$net" || return 1
  (( prefix >= 16 && prefix <= 30 )) || return 1
  mask=$(( (0xFFFFFFFF << (32 - prefix)) & 0xFFFFFFFF ))
  n=$(( $(lan_ipv4_to_int "$net") & mask ))
  a=$(lan_ipv4_to_int "$address")
  (( (a & mask) == n )) || return 1
  lan_is_private_ipv4 "$net" || return 1
  printf '%d.%d.%d.%d/%d' $(( n >> 24 & 255 )) $(( n >> 16 & 255 )) $(( n >> 8 & 255 )) $(( n & 255 )) "$prefix"
}

lan_valid_port() {
  local port=$1
  [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || return 1
  # Never reuse an internal service port for the LAN front door.
  case $port in 3100|3101|5432|6379|2019) return 1 ;; esac
  [[ $port != "$(env_value BMS_LOCAL_WEB_PORT)" && $port != "$(env_value BMS_LOCAL_WS_PORT)" ]]
}

lan_address_assigned() {
  ip -4 -o addr show 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }' | grep -qxF "$1"
}

# LAN access goes through the TLS gateway only. The plain-HTTP Web/WS ports carry the
# non-expiring POS device token, so they must stay on loopback while the LAN is open.
lan_require_loopback_services() {
  local bind
  bind=$(env_value BMS_LOCAL_BIND_ADDRESS)
  [[ -z $bind || $bind == 127.0.0.1 ]] || \
    die "BMS_LOCAL_BIND_ADDRESS is $bind. Set it back to 127.0.0.1: other devices must use the HTTPS LAN gateway, never the plain-HTTP ports"
}

lan_require_release_support() {
  jq -e '(.capabilities // []) | index("lan-gateway") != null' "$BMS_RUNTIME_ROOT/release.json" >/dev/null 2>&1 || \
    die "This installed release has no LAN gateway support. Update BMS POS+ Retail Local first"
  compose --profile lan config --services 2>/dev/null | grep -qx lan-gateway || \
    die "The installed compose.yml has no lan-gateway service. Update BMS POS+ Retail Local first"
  [[ -f $BMS_PAYLOAD_ROOT/lan/Caddyfile ]] || die "The LAN gateway configuration was not found in the package"
}

lan_require_tools() {
  local tool
  for tool in openssl ip iptables curl jq; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool was not found. Install it, then try again"
  done
}

# Key material is generated inside the root-only LAN directory, never in a shared /tmp.
lan_workdir() {
  install -d -m 0700 "$BMS_LAN_ROOT"
  mktemp -d "$BMS_LAN_ROOT/.work.XXXXXX"
}

lan_install_gateway_config() {
  install -d -m 0700 "$BMS_LAN_ROOT" "$BMS_LAN_CA_DIR" "$BMS_LAN_TLS_DIR"
  rm -rf -- "$BMS_LAN_ROOT"/.work.*
  install -m 0644 "$BMS_PAYLOAD_ROOT/lan/Caddyfile" "$BMS_LAN_ROOT/Caddyfile"
}

lan_ca_spki_pin() {
  openssl x509 -in "$BMS_LAN_CA_DIR/ca.crt" -noout -pubkey \
    | openssl pkey -pubin -outform DER \
    | openssl dgst -sha256 -binary \
    | openssl base64 -A
}

# The pin as the pairing QR carries it (`sha256/<base64 SPKI digest>`), validated.
lan_pairing_pin() {
  local pin
  pin=$(cat "$BMS_LAN_CA_DIR/ca.spki-sha256" 2>/dev/null) || return 1
  [[ $pin =~ ^sha256/[A-Za-z0-9+/]{43}=$ ]] || return 1
  [[ $pin == "sha256/$(lan_ca_spki_pin)" ]] || return 1
  printf '%s\n' "$pin"
}

lan_ensure_ca() {
  [[ -f $BMS_LAN_CA_DIR/ca.key && -f $BMS_LAN_CA_DIR/ca.crt ]] && return 0
  [[ ! -e $BMS_LAN_CA_DIR/ca.key && ! -e $BMS_LAN_CA_DIR/ca.crt ]] || \
    die "The shop CA is incomplete in $BMS_LAN_CA_DIR. Restore it from backup; do not delete it while devices are paired"
  local work
  work=$(lan_workdir)
  # shellcheck disable=SC2064
  trap "rm -rf -- '$work'; trap - RETURN" RETURN
  (
    umask 077
    openssl ecparam -name prime256v1 -genkey -noout -out "$work/ca.key"
    cat >"$work/ca.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
x509_extensions = v3_ca
[dn]
O = BMS Retail Local
CN = BMS Retail Local Shop CA $(openssl rand -hex 4)
[v3_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF
    openssl req -x509 -new -config "$work/ca.cnf" -key "$work/ca.key" -sha256 \
      -days "$BMS_LAN_CA_DAYS" -out "$work/ca.crt"
  )
  install -m 0600 "$work/ca.key" "$BMS_LAN_CA_DIR/ca.key"
  install -m 0644 "$work/ca.crt" "$BMS_LAN_CA_DIR/ca.crt"
  printf 'sha256/%s\n' "$(lan_ca_spki_pin)" >"$BMS_LAN_CA_DIR/ca.spki-sha256"
  chmod 0644 "$BMS_LAN_CA_DIR/ca.spki-sha256"
}

lan_issue_server_cert() {
  local address=$1 work
  lan_valid_ipv4 "$address" || die "Invalid LAN address"
  work=$(lan_workdir)
  # shellcheck disable=SC2064
  trap "rm -rf -- '$work'; trap - RETURN" RETURN
  (
    umask 077
    openssl ecparam -name prime256v1 -genkey -noout -out "$work/server.key"
    openssl req -new -key "$work/server.key" -subj "/O=BMS Retail Local/CN=$address" -out "$work/server.csr"
    cat >"$work/server.ext" <<EOF
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = IP:$address
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
EOF
    openssl x509 -req -in "$work/server.csr" -CA "$BMS_LAN_CA_DIR/ca.crt" -CAkey "$BMS_LAN_CA_DIR/ca.key" \
      -set_serial "0x$(openssl rand -hex 16)" -days "$BMS_LAN_SERVER_CERT_DAYS" -sha256 \
      -extfile "$work/server.ext" -out "$work/leaf.crt"
    openssl verify -CAfile "$BMS_LAN_CA_DIR/ca.crt" "$work/leaf.crt" >/dev/null
    cat "$work/leaf.crt" "$BMS_LAN_CA_DIR/ca.crt" >"$work/server.crt"
  )
  install -m 0600 "$work/server.key" "$BMS_LAN_TLS_DIR/server.key"
  install -m 0644 "$work/server.crt" "$BMS_LAN_TLS_DIR/server.crt"
}

lan_cert_matches() {
  local address=$1
  [[ -f $BMS_LAN_TLS_DIR/server.crt && -f $BMS_LAN_TLS_DIR/server.key ]] || return 1
  openssl x509 -in "$BMS_LAN_TLS_DIR/server.crt" -noout -checkend $((30 * 86400)) >/dev/null 2>&1 || return 1
  openssl x509 -in "$BMS_LAN_TLS_DIR/server.crt" -noout -ext subjectAltName 2>/dev/null \
    | grep -oE 'IP Address:[0-9.]+' | grep -qxF "IP Address:$address" || return 1
  openssl verify -CAfile "$BMS_LAN_CA_DIR/ca.crt" "$BMS_LAN_TLS_DIR/server.crt" >/dev/null 2>&1
}

lan_firewall_remove() {
  command -v iptables >/dev/null 2>&1 || return 0
  local rule
  while read -r rule; do
    [[ -n $rule ]] || continue
    local parts
    read -r -a parts <<<"${rule/#-A /-D }"
    iptables "${parts[@]}" || return 1
  done < <(iptables -S DOCKER-USER 2>/dev/null | grep -F -- "--comment $BMS_LAN_FIREWALL_TAG" || true)
}

# Docker-published ports bypass INPUT rules such as ufw. DOCKER-USER sees the forwarded,
# DNAT-ed connection; conntrack's original destination identifies the gateway port.
lan_firewall_apply() {
  local address=$1 port=$2 subnet=$3
  iptables -n -L DOCKER-USER >/dev/null 2>&1 || \
    die "Docker's DOCKER-USER firewall chain was not found. LAN access stays closed"
  lan_firewall_remove || die "Could not replace the existing LAN firewall rule"
  iptables -I DOCKER-USER 1 -p tcp -m conntrack --ctorigdst "$address" --ctorigdstport "$port" \
    ! -s "$subnet" -m comment --comment "$BMS_LAN_FIREWALL_TAG" -j DROP || \
    die "Could not add the LAN firewall rule. LAN access stays closed"
  lan_firewall_present "$address" "$port" "$subnet" || die "The LAN firewall rule could not be verified"
}

lan_firewall_present() {
  iptables -C DOCKER-USER -p tcp -m conntrack --ctorigdst "$1" --ctorigdstport "$2" \
    ! -s "$3" -m comment --comment "$BMS_LAN_FIREWALL_TAG" -j DROP >/dev/null 2>&1
}

lan_origin() {
  local address=$1 port=$2
  if [[ $port == 443 ]]; then printf 'https://%s' "$address"; else printf 'https://%s:%s' "$address" "$port"; fi
}

lan_ws_allowed_origins() {
  local web_port lan_origin_value=${1:-}
  web_port=$(env_value BMS_LOCAL_WEB_PORT)
  printf 'http://127.0.0.1:%s,http://localhost:%s%s' "$web_port" "$web_port" \
    "${lan_origin_value:+,$lan_origin_value}"
}

lan_https_ready() {
  local origin=$1
  curl --fail --silent --show-error --max-time 5 --cacert "$BMS_LAN_CA_DIR/ca.crt" \
    "$origin/admin/login" -o /dev/null
}

lan_websocket_ready() {
  local origin=$1 code
  code=$(curl --http1.1 --silent --max-time 4 --cacert "$BMS_LAN_CA_DIR/ca.crt" -o /dev/null \
    -w '%{http_code}' \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H "Sec-WebSocket-Key: $(openssl rand -base64 16)" -H 'Sec-WebSocket-Protocol: graphql-transport-ws' \
    -H "Origin: $origin" "$origin/graphql" || true)
  [[ $code == 101 ]]
}

lan_wait_ready() {
  local origin=$1 timeout=${BMS_LAN_READY_TIMEOUT_SECONDS:-90}
  [[ $timeout =~ ^[1-9][0-9]{0,3}$ ]] || timeout=90
  local deadline=$((SECONDS + timeout))
  while (( SECONDS < deadline )); do
    if lan_https_ready "$origin" >/dev/null 2>&1 && lan_websocket_ready "$origin"; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# Validates stored LAN settings against the current host before anything opens.
lan_check_current() {
  local address port subnet
  address=$(env_value BMS_LOCAL_LAN_ADDRESS)
  port=$(env_value BMS_LOCAL_LAN_HTTPS_PORT)
  subnet=$(env_value BMS_LOCAL_LAN_SUBNET)
  { lan_valid_ipv4 "$address" && lan_is_private_ipv4 "$address"; } || die "Stored LAN address is invalid"
  [[ $(lan_subnet_for "$subnet" "$address" || true) == "$subnet" ]] || die "Stored LAN subnet is invalid"
  lan_valid_port "$port" || die "Stored LAN port is invalid"
  lan_address_assigned "$address" || \
    die "LAN address $address is no longer on this server (did the router give it a new IP?). Reserve the address in the router, or run: sudo bms-retail-local-lan enable --address <new IP> --subnet <network>"
  lan_require_loopback_services
  [[ -f $BMS_LAN_ROOT/Caddyfile ]] || die "LAN gateway configuration is missing"
  lan_cert_matches "$address" || die "The LAN certificate is missing, expiring within 30 days or does not match $address. Run: sudo bms-retail-local-lan renew-cert"
}

# DHCP may still be configuring the interface when the unit starts at boot.
lan_wait_for_address() {
  local address=$1 wait=${BMS_LAN_ADDRESS_WAIT_SECONDS:-60}
  [[ $wait =~ ^[0-9]{1,3}$ ]] || wait=60
  local deadline=$((SECONDS + wait))
  until lan_address_assigned "$address"; do
    (( SECONDS < deadline )) || return 0
    sleep 2
  done
}

# Called by bms-retail-local-start after the core services are healthy.
lan_start_if_enabled() {
  lan_enabled || return 0
  lan_require_tools
  lan_wait_for_address "$(env_value BMS_LOCAL_LAN_ADDRESS)"
  lan_check_current
  local address port subnet origin
  address=$(env_value BMS_LOCAL_LAN_ADDRESS)
  port=$(env_value BMS_LOCAL_LAN_HTTPS_PORT)
  subnet=$(env_value BMS_LOCAL_LAN_SUBNET)
  origin=$(lan_origin "$address" "$port")
  lan_firewall_apply "$address" "$port" "$subnet"
  compose up -d lan-gateway
  lan_wait_ready "$origin" || \
    die "The LAN gateway did not answer over HTTPS. POS devices on Wi-Fi/LAN cannot connect; this computer still works at 127.0.0.1. Run sudo bms-retail-local-doctor"
  printf 'Shop LAN: %s (allowed from %s)\n' "$origin" "$subnet"
}
