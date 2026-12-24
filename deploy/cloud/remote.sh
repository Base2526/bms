#!/usr/bin/env bash
# Server half of deploy/cloud/deploy.sh. Do not run by hand; deploy.sh sends it over SSH.
#
#   status            read-only: what runs, free disk, migrations the database is missing
#   prepare           back up the database, keep the running images, load the new ones
#   switch, rollback  recreate web and ws; both continue if the SSH connection drops
#
# It never builds, never applies a migration, never touches Postgres/Redis containers, and never
# deletes an image or a backup. The only file it removes is the archive deploy.sh uploaded.
set -euo pipefail
umask 077

ACTION=${1:-}; DIR=${2:-}; COMMIT=${3:-}; ARCHIVE_SHA=${4:-}
SHORT=${COMMIT:0:9}
STATE="$HOME/bms-deploy"
WAIT_SECONDS=${BMS_DEPLOY_WAIT_SECONDS:-120}

die() { echo "ERROR: $*" >&2; exit 1; }
compose() { docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml "$@" 2> >(grep -vE 'variable is not set|orphan containers' >&2); }
container() { compose ps -q "$1" </dev/null; }
# printenv reads the process environment, so a value here is what the running code sees.
commit_of() { local id; id=$(container "$1"); [ -n "$id" ] && docker exec "$id" printenv BMS_SOURCE_COMMIT </dev/null 2>/dev/null || echo unknown; }
revision_of() { docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null || true; }
free_mb() { df -Pm "$1" | awk 'NR==2 {print $4}'; }
building() { pgrep -f 'docker.*compose.*(--build| build )|next build' >/dev/null; }

status() {
  echo "ARCH=$(uname -m)"
  echo "RUNNING_WEB=$(commit_of web)"
  echo "RUNNING_WS=$(commit_of ws)"
  [ "$(revision_of "myapp-web:$SHORT")" = "$COMMIT" ] && [ "$(revision_of "myapp-ws:$SHORT")" = "$COMMIT" ] \
    && echo "HAS_IMAGES=yes" || echo "HAS_IMAGES=no"
  echo "BACKUP_FREE_MB=$(free_mb "$HOME")"
  echo "DOCKER_FREE_MB=$(free_mb "$(docker info --format '{{.DockerRootDir}}')")"
  building && echo "BUILDING=yes" || echo "BUILDING=no"
  local last; last=$(cat "$STATE/last-result" 2>/dev/null || echo none)
  # "running" without the lock means the server stopped halfway; it must not block for ever.
  if [ "$last" = running ] && flock -n "$STATE/lock" true; then last=interrupted; fi
  echo "LAST_RESULT=$last"
  # Baked into the browser bundle at build time, so both .env.prod files must agree. Digests only.
  compose config web </dev/null | grep -E '^ {8}NEXT_PUBLIC_[A-Z0-9_]+:' | sort | while IFS= read -r line; do
    name=${line%%:*}; echo "ARG ${name// /} $(printf '%s' "$line" | sha256sum | cut -c1-16)"
  done
  # deploy.sh puts the readiness SQL of the new commit in front of this file. It only creates a TEMP table.
  local report
  report=$({ printf '%s' "$READINESS_B64" | base64 -d
    echo "SELECT 'MISSING ' || migration FROM bms_schema_readiness WHERE NOT ok GROUP BY migration ORDER BY 1;"
    echo "SELECT 'READINESS_DONE';"; } \
    | compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"') \
    || die "ตรวจ migration กับฐานข้อมูลไม่ได้"
  grep -E '^(MISSING .*|READINESS_DONE)$' <<<"$report"
}

backup() {
  local file="$STATE/bms-before-$SHORT-$STAMP.dump" toc
  rm -f "$STATE"/*.dump.partial
  compose exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' </dev/null >"$file.partial" \
    || die "สำรองฐานข้อมูลไม่สำเร็จ"
  toc=$(compose exec -T postgres pg_restore -l <"$file.partial") || die "อ่านไฟล์สำรองไม่ได้"
  grep -q 'TABLE DATA public bms_orders ' <<<"$toc" || die "ไฟล์สำรองไม่มีตาราง bms_orders"
  compose exec -T postgres pg_restore -f /dev/null <"$file.partial" || die "ไฟล์สำรองอ่านไม่จบ"
  mv "$file.partial" "$file"
  echo "BACKUP=$file ($(du -h "$file" | cut -f1))"
}

prepare() {
  building && die "มี build ค้างอยู่บนเซิร์ฟเวอร์ หยุดก่อนแล้วลองใหม่"
  STAMP=$(date +%Y%m%d-%H%M%S)
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "ไฟล์ที่ git ติดตามบนเซิร์ฟเวอร์ถูกแก้ไว้ ตรวจ git status ใน $DIR"
  git fetch -q origin develop </dev/null || die "เซิร์ฟเวอร์ดึงโค้ดจาก git ไม่ได้"
  git merge -q --ff-only "$COMMIT" </dev/null || die "เลื่อนโค้ดบนเซิร์ฟเวอร์ไปที่ $SHORT ไม่ได้"
  [ "$(git rev-parse HEAD)" = "$COMMIT" ] || die "โค้ดบนเซิร์ฟเวอร์ไม่ใช่ $SHORT"

  local service id image
  for service in web ws; do
    id=$(container "$service"); [ -n "$id" ] || die "ไม่พบ container $service ที่รันอยู่"
    image=$(docker inspect -f '{{.Image}}' "$id")
    # A build on the server can delete the image of a running container; then there is no way back.
    docker image inspect "$image" >/dev/null 2>&1 || die "image ของ $service ที่รันอยู่หายไป จึงย้อนกลับไม่ได้"
    docker tag "$image" "myapp-$service:rollback-$STAMP"
  done
  echo "ROLLBACK=rollback-$STAMP"
  backup

  local archive="$HOME/bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"
  if [ "$ARCHIVE_SHA" != loaded ]; then
    echo "$ARCHIVE_SHA  $archive" | sha256sum -c --quiet - || { rm -f "$archive"; die "ไฟล์ image ที่ส่งมาไม่ถูกต้อง เรียกคำสั่งเดิมเพื่อส่งใหม่"; }
    docker load -i "$archive" >/dev/null
    rm -f "$archive"
  fi
  for service in web ws; do
    [ "$(revision_of "myapp-$service:$SHORT")" = "$COMMIT" ] || die "image $service ไม่ตรงกับ commit $SHORT"
  done
  printf '%s\n' "$COMMIT rollback-$STAMP" >"$STATE/prepared"
  echo "PREPARED=$SHORT"
}

recreate() { # tag
  docker tag "myapp-web:$1" myapp-web:latest && docker tag "myapp-ws:$1" myapp-ws:latest \
    && compose up -d --no-build --no-deps web ws </dev/null
}

healthy() {
  local web ws end=$((SECONDS + WAIT_SECONDS))
  while [ $SECONDS -lt $end ]; do
    web=$(container web); ws=$(container ws)
    if [ -n "$web" ] && [ -n "$ws" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$ws" 2>/dev/null)" = healthy ] \
      && docker exec "$web" node -e "fetch('http://127.0.0.1:3000/admin/login').then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))" </dev/null >/dev/null 2>&1
    then return 0; fi
    sleep 3
  done
  return 1
}

finish() { echo "$1" >"$STATE/last-result"; echo "RESULT=$1"; }

switch_now() {
  local prepared tag
  read -r prepared tag <"$STATE/prepared" || die "ยังไม่ได้เตรียม"
  [ "$prepared" = "$COMMIT" ] || die "สิ่งที่เตรียมไว้ไม่ใช่ $SHORT"
  if recreate "$SHORT" && healthy && [ "$(commit_of web)" = "$COMMIT" ] && [ "$(commit_of ws)" = "$COMMIT" ]; then
    echo "$tag" >"$STATE/rollback-tag"; rm -f "$STATE/prepared"
    finish "OK-$SHORT"; return 0
  fi
  echo "รุ่นใหม่ไม่พร้อมใช้งาน log ล่าสุดของ web:"
  docker logs --tail 30 "$(compose ps -aq web </dev/null)" 2>&1 || true
  echo "กำลังย้อนกลับไปรุ่นเดิม"
  if recreate "$tag" && healthy; then finish "ROLLED-BACK-$SHORT"; else finish "ROLLBACK-FAILED-$SHORT"; fi
  return 1
}

rollback_now() {
  local tag; tag=$(cat "$STATE/rollback-tag" 2>/dev/null) || die "ไม่มีรุ่นก่อนหน้าให้ย้อนกลับ"
  if recreate "$tag" && healthy; then finish "OK-$tag"; else finish "ROLLBACK-FAILED-$tag"; return 1; fi
}

# The switch must not stop halfway because a laptop lost its connection, so it runs detached from
# the SSH session and this process only follows its log.
detached() {
  local log pid; log="$STATE/$1-$(date +%Y%m%d-%H%M%S).log"
  echo running >"$STATE/last-result"
  setsid nohup bash deploy/cloud/remote.sh "$1-now" "$DIR" "$COMMIT" >"$log" 2>&1 </dev/null &
  pid=$!
  tail -n +1 -f --pid="$pid" "$log" &
  local code=0; wait "$pid" || code=$?
  wait || true
  return "$code"
}

main() {
  case "$DIR" in /*) ;; *) die "ไม่ได้ระบุโฟลเดอร์" ;; esac
  cd "$DIR"
  if [ "$ACTION" = status ]; then status; return; fi
  mkdir -p "$STATE"
  # One deployment at a time. The detached half takes the lock itself.
  case "$ACTION" in
    prepare|switch-now|rollback-now) exec 9>"$STATE/lock"; flock -n 9 || die "มีการ deploy อื่นทำงานอยู่" ;;
  esac
  case "$ACTION" in
    prepare) prepare ;;
    switch|rollback) detached "$ACTION" ;;
    switch-now) switch_now ;;
    rollback-now) rollback_now ;;
    *) die "ไม่รู้จักคำสั่ง $ACTION" ;;
  esac
}
main; exit $?
