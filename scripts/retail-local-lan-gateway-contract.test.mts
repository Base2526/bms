// =============================================================
// Retail Local shop-LAN gateway (M1, docs/architecture/local-pos-server-lan.md)
// -------------------------------------------------------------
// Pins the security shape of LAN access: only an HTTPS gateway with the shop's own CA
// listens on one private address; Web/WS stay on loopback; PostgreSQL/Redis are never
// published; the subnet firewall lands before the gateway starts; everything fails closed.
// Source scans strip comments first. The bash helpers are executed for real when bash exists.
//
//   node scripts/run-contract-tests.mjs pure retail-local-lan-gateway
// =============================================================

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const shellCode = (source: string) => source.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join("\n");
const yamlCode = shellCode;
const LINUX = "deploy/retail-local/linux-offline";

function service(compose: string, name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `compose has service ${name}`);
  const rest = compose.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z0-9-]*:\n|\nvolumes:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test("only the opt-in HTTPS gateway can bind the LAN; services and datastores stay local", () => {
  const compose = yamlCode(read("deploy/retail-local/compose.yml"));
  const gateway = service(compose, "lan-gateway");
  assert.match(gateway, /profiles: \["lan"\]/);
  // Docker must never start the gateway by itself: iptables rules do not survive a reboot, and only
  // bms-retail-local-start (re-run by systemd after boot and Docker restarts) adds the rule first.
  assert.match(gateway, /restart: "no"/);
  assert.match(read(`${LINUX}/bms-retail-local.service`), /^Requires=docker\.service$/m);
  assert.match(gateway, /"\$\{BMS_LOCAL_LAN_ADDRESS:-127\.0\.0\.1\}:\$\{BMS_LOCAL_LAN_HTTPS_PORT:-443\}:443"/);
  assert.match(gateway, /\.\/lan\/Caddyfile:\/etc\/caddy\/Caddyfile:ro/);
  assert.match(gateway, /\.\/lan\/tls:\/etc\/bms-lan-tls:ro/);
  assert.match(gateway, /read_only: true/);
  assert.match(gateway, /cap_drop: \["ALL"\]/);
  assert.match(gateway, /no-new-privileges:true/);
  assert.doesNotMatch(gateway, /docker\.sock|\.env|data\/storage|postgres|redis/i);
  assert.doesNotMatch(gateway, /0\.0\.0\.0/);

  for (const name of ["web", "ws"]) {
    const block = service(compose, name);
    const ports = [...block.matchAll(/^\s+- "([^"]+)"$/gm)].map((m) => m[1]).filter((p) => /:\d+$/.test(p));
    assert.equal(ports.length, 1, `${name} publishes exactly one port`);
    assert.match(ports[0], /^\$\{BMS_LOCAL_BIND_ADDRESS:-127\.0\.0\.1\}:\$\{BMS_LOCAL_(WEB|WS)_PORT:-310[01]\}:(3000|8080)$/,
      `${name} binds the loopback default, never the LAN gateway address`);
  }
  for (const name of ["postgres", "redis"]) {
    assert.doesNotMatch(service(compose, name), /\n\s+ports:/, `${name} is never published`);
  }
});

test("one image serves loopback and the LAN: relative GraphQL, same-origin WS only on HTTPS", () => {
  const compose = read("deploy/retail-local/compose.yml");
  assert.equal((compose.match(/NEXT_PUBLIC_GRAPHQL_HTTP: \$\{BMS_LOCAL_GRAPHQL_HTTP_URL:-\/api\/graphql\}/g) ?? []).length, 2,
    "runtime env and image build arg both default to the relative GraphQL URL");
  assert.equal((compose.match(/NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH: \/graphql/g) ?? []).length, 2);
  const dockerfile = read("apps/web/Dockerfile");
  assert.match(dockerfile, /ARG NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH\n/);
  assert.match(dockerfile, /ENV NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH=\$NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH\n/);
  for (const file of ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"]) {
    assert.match(read(file), /NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH: \$\{NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH:-\}/,
      `${file} declares the knob with an empty (Cloud-unchanged) default`);
  }
  const apollo = read("apps/web/lib/apollo.ts");
  assert.match(apollo, /resolveRealtimeWsUrl\(\{[\s\S]*NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH[\s\S]*window\.location\.protocol/);
  for (const file of ["deploy/retail-local/.env.example", `${LINUX}/bms-retail-local-setup`]) {
    const text = read(file);
    assert.match(text, /^BMS_LOCAL_BIND_ADDRESS=127\.0\.0\.1$/m, `${file} keeps raw ports on loopback`);
    assert.match(text, /^BMS_LOCAL_GRAPHQL_HTTP_URL=\/api\/graphql$/m);
    assert.match(text, /^BMS_LOCAL_LAN_ENABLED=0$/m, `${file} starts with LAN access closed`);
  }
});

test("the gateway routes only the WS upgrade path to ws and never exposes ws health or metrics", () => {
  const caddy = shellCode(read("deploy/retail-local/lan/Caddyfile"));
  assert.match(caddy, /auto_https off/);
  assert.match(caddy, /admin localhost:2019/);
  assert.match(caddy, /default_sni \{\$BMS_LAN_ADDRESS\}/);
  assert.match(caddy, /tls \/etc\/bms-lan-tls\/server\.crt \/etc\/bms-lan-tls\/server\.key \{\s*protocols tls1\.2 tls1\.3/);
  const upstreams = [...caddy.matchAll(/reverse_proxy (\S+) (\S+)/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(upstreams, ["@ws ws:8080", "web:3000 {"]);
  assert.match(caddy, /@ws \{\s*path \/graphql\s*header Connection \*Upgrade\*\s*header Upgrade websocket\s*\}/);
  assert.equal((caddy.match(/header_up X-Real-IP \{remote_host\}/g) ?? []).length, 2,
    "the web rate limiter trusts X-Real-IP, so the gateway must overwrite it for every upstream");
  assert.doesNotMatch(caddy, /metrics|healthz|readyz|5432|6379|trusted_proxies|:80\b|http:\/\//);
  assert.match(caddy, /header \{[^}]*X-Content-Type-Options "nosniff"[^}]*-Server[^}]*-Via[^}]*\}/);
});

test("the LAN tool fails closed and the firewall is applied before the gateway starts", () => {
  const lan = shellCode(read(`${LINUX}/lan.sh`));
  const cli = shellCode(read(`${LINUX}/bms-retail-local-lan`));
  const start = shellCode(read(`${LINUX}/bms-retail-local-start`));
  // Raw plain-HTTP ports carry the device token and must stay on loopback while LAN is open.
  assert.match(lan, /lan_require_loopback_services\(\) \{[\s\S]*BMS_LOCAL_BIND_ADDRESS[\s\S]*die /);
  assert.match(lan, /index\("lan-gateway"\)/, "old images without same-origin support are refused");
  // Docker-published ports bypass INPUT/ufw; the rule must be in DOCKER-USER on the DNAT origin.
  assert.match(lan, /iptables -I DOCKER-USER 1 -p tcp -m conntrack --ctorigdst "\$address" --ctorigdstport "\$port"\s*\\\s*! -s "\$subnet"/);
  assert.match(lan, /DOCKER-USER firewall chain was not found\. LAN access stays closed/);
  for (const [name, source, firewall, gateway] of [
    ["enable", cli, "lan_firewall_apply \"$address\"", "compose up -d lan-gateway"],
    ["start", lan.slice(lan.indexOf("lan_start_if_enabled()")), "lan_firewall_apply \"$address\"", "compose up -d lan-gateway"],
  ] as const) {
    const f = source.indexOf(firewall);
    const g = source.indexOf(gateway);
    assert.ok(f >= 0 && g > f, `${name}: firewall before gateway`);
  }
  assert.ok(start.indexOf("wait_healthy") < start.indexOf("lan_start_if_enabled"), "core services start first");
  // A failed enable rolls back instead of leaving a half-open LAN.
  assert.match(cli, /compose rm --stop --force lan-gateway[\s\S]*lan_firewall_remove[\s\S]*BMS_LOCAL_LAN_ENABLED 0/);
  // Disable stops the listener before dropping the firewall rule.
  const disable = cli.slice(cli.indexOf("cmd_disable()"));
  assert.ok(disable.indexOf("rm --stop --force lan-gateway") < disable.indexOf("lan_firewall_remove"));
  // Health is proven over TLS against the shop CA, including the WebSocket upgrade.
  assert.match(lan, /--cacert "\$BMS_LAN_CA_DIR\/ca\.crt"/);
  assert.match(lan, /\[\[ \$code == 101 \]\]/);
  assert.doesNotMatch(lan + cli, /--insecure|\s-k\s|0\.0\.0\.0/);
});

test("the shop CA stays private, is pinned by key, and certificates fit mobile limits", () => {
  const lan = shellCode(read(`${LINUX}/lan.sh`));
  assert.match(lan, /BMS_LAN_SERVER_CERT_DAYS=397/);
  assert.match(lan, /basicConstraints = critical,CA:TRUE,pathlen:0/);
  assert.match(lan, /extendedKeyUsage = serverAuth/);
  assert.match(lan, /subjectAltName = IP:\$address/);
  assert.match(lan, /install -m 0600 "\$work\/ca\.key" "\$BMS_LAN_CA_DIR\/ca\.key"/);
  assert.match(lan, /install -m 0600 "\$work\/server\.key" "\$BMS_LAN_TLS_DIR\/server\.key"/);
  assert.match(lan, /mktemp -d "\$BMS_LAN_ROOT\/\.work\.XXXXXX"/, "key material is never generated in a shared /tmp");
  assert.match(lan, /openssl pkey -pubin -outform DER[\s\S]*openssl dgst -sha256 -binary/);
  assert.doesNotMatch(lan, /cat "\$BMS_LAN_CA_DIR\/ca\.key"|ca\.key" *\|/, "the CA key is never printed or piped");
  const backup = shellCode(read(`${LINUX}/bms-retail-local-backup`));
  assert.match(backup, /tar -C "\$BMS_RUNTIME_ROOT" -czf "\$backup_dir\/lan\.tar\.gz"/);
  assert.match(backup, /chmod 0600 "\$backup_dir\/lan\.tar\.gz"/);
});

test("packages ship the gateway offline and advertise the capability", () => {
  const pack = read("deploy/retail-local/package.ps1");
  assert.match(pack, /docker pull caddy:2-alpine/);
  assert.match(pack, /"caddy:2-alpine"\s*\)/);
  assert.match(pack, /capabilities = @\("lan-gateway"\)/);
  assert.match(pack, /lan\\Caddyfile/);
  const debs = read(`${LINUX}/build-debs.sh`);
  assert.match(debs, /lan\/Caddyfile/);
  assert.match(debs, /lan\.sh/);
  assert.match(debs, /for command in setup start stop status doctor backup lan; do/);
  assert.match(debs, /iproute2, iptables/);
  // A Windows build host packages LF-normalised copies of an explicit file list.
  const windowsBuild = read(`${LINUX}/build-offline-linux.ps1`);
  assert.match(windowsBuild, /"lan\.sh", "bms-retail-local-lan"/);
  assert.match(read(".gitattributes"), /^deploy\/retail-local\/lan\/Caddyfile text eol=lf$/m);
});

const bash = spawnSync("bash", ["--version"], { encoding: "utf8" });
const linuxDir = fileURLToPath(new URL(`../${LINUX}/`, import.meta.url));
function lanShell(body: string) {
  return spawnSync("bash", ["-c", `set -euo pipefail; . "${linuxDir}common.sh"; . "${linuxDir}lan.sh"; ${body}`], { encoding: "utf8" });
}

test("address, subnet and origin validation (executed)", { skip: bash.status !== 0 && "bash is not available" }, () => {
  const ok = (body: string) => assert.equal(lanShell(body).status, 0, body);
  const no = (body: string) => assert.notEqual(lanShell(body).status, 0, body);
  for (const ip of ["10.0.0.5", "172.16.0.1", "172.31.255.254", "192.168.1.10"]) ok(`lan_valid_ipv4 ${ip} && lan_is_private_ipv4 ${ip}`);
  for (const ip of ["8.8.8.8", "172.32.0.1", "172.15.255.255", "100.64.0.1", "127.0.0.1", "169.254.1.1"]) no(`lan_is_private_ipv4 ${ip}`);
  for (const ip of ["256.1.1.1", "1.2.3", "01.2.3.4", "1.2.3.4 ", "a.b.c.d", "1.2.3.4/24"]) no(`lan_valid_ipv4 '${ip}'`);
  const subnet = (cidr: string, ip: string) => lanShell(`lan_subnet_for '${cidr}' ${ip}`);
  assert.equal(subnet("192.168.1.0/24", "192.168.1.10").stdout, "192.168.1.0/24");
  assert.equal(subnet("192.168.1.77/24", "192.168.1.10").stdout, "192.168.1.0/24", "host bits are normalised");
  assert.equal(subnet("10.20.0.0/16", "10.20.3.4").stdout, "10.20.0.0/16");
  for (const [cidr, ip] of [["192.168.2.0/24", "192.168.1.10"], ["0.0.0.0/0", "192.168.1.10"], ["192.168.0.0/8", "192.168.1.10"],
    ["192.168.1.0/31", "192.168.1.1"], ["8.8.8.0/24", "8.8.8.8"], ["192.168.1.0", "192.168.1.10"]]) {
    assert.notEqual(subnet(cidr, ip).status, 0, `${cidr} for ${ip}`);
  }
  assert.equal(lanShell("lan_origin 192.168.1.10 443").stdout, "https://192.168.1.10");
  assert.equal(lanShell("lan_origin 192.168.1.10 8443").stdout, "https://192.168.1.10:8443");
});

test("every Retail Local container rotates its log, and the doctor alarms on disk and clock", () => {
  const compose = read("deploy/retail-local/compose.yml");
  assert.match(compose, /x-logging: &rotated-logs\n  driver: json-file\n  options:\n    max-size: "10m"\n    max-file: "5"/);
  const services = [...compose.slice(compose.indexOf("\nservices:\n"), compose.indexOf("\nvolumes:\n"))
    .matchAll(/\n  ([a-z][a-z0-9-]*):\n/g)].map((match) => match[1]);
  assert.ok(services.length >= 8, `found services ${services.join(",")}`);
  for (const name of services) assert.match(service(compose, name), /\n    logging: \*rotated-logs\n/, `${name} log rotation`);

  const doctor = shellCode(read(`${LINUX}/bms-retail-local-doctor`));
  assert.match(doctor, /disk_check disk-runtime "\$BMS_RUNTIME_ROOT"/);
  assert.match(doctor, /docker info --format '\{\{\.DockerRootDir\}\}'/);
  assert.match(doctor, /fail\) printf '\[FAIL\][^\n]*failed=1 ;;/, "a nearly full disk fails the doctor");
  assert.match(doctor, /NTPSynchronized/);
  assert.doesNotMatch(doctor, /NTPSynchronized[^\n]*\n[^\n]*failed=1/, "an offline shop without NTP is a warning, not a failure");
});

test("disk levels and free-space reading (executed)", { skip: bash.status !== 0 && "bash is not available" }, () => {
  const level = (percent: string) => lanShell(`disk_level '${percent}'`).stdout.trim();
  assert.deepEqual(["0", "4", "5", "14", "15", "100", "", "x", "-1"].map(level),
    ["fail", "fail", "warn", "warn", "pass", "pass", "unknown", "unknown", "unknown"]);
  const root = lanShell("free_percent /");
  assert.equal(root.status, 0);
  assert.match(root.stdout.trim(), /^\d{1,3}$/);
  assert.notEqual(lanShell("free_percent /nonexistent-bms-path").status, 0);
});
