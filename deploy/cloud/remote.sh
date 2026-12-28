#!/usr/bin/env bash
# Server half of deploy/cloud/deploy.sh. The deploy script installs it over SSH; the stable home link
# is kept for the documented emergency rollback command.
#
#   status            read-only: what runs, free disk, migrations the database is missing
#   history           read-only: every line of history.log
#   stage-migrations   copy migration SQL files; never runs SQL
#   prepare           keep the running images, load the new ones, back up the database
#   switch, rollback  recreate web and ws
#   scheduler         load the scheduler image; starting it stays a manual, approved step
#   trim              remove the first source checkout after health checks
#
# Prepare, switch, rollback, scheduler and trim keep working if the SSH connection drops. Sending the same action
# with the same job name again never starts it twice; it only shows the log and the result.
#
# It never builds, never applies a migration, never restarts Postgres/Redis, and never deletes a
# backup. After a successful switch it removes older runtime releases/images and the first Git
# checkout, but only paths named by this script; ignored/untracked files and persistent data stay.
# An upload never outlives the round it was sent for. history.log gets one line per result and is
# never shortened.
set -euo pipefail
umask 077

ACTION=${1:-}; DIR=${2:-}; COMMIT=${3:-}; ARCHIVE_SHA=${4:-none}; RUNTIME_SHA=${5:-none}
JOB=${6:-$ACTION-$(date +%Y%m%d-%H%M%S)}
FROM=${7:-server}
# Free text (a person's name, a reason) travels as base64, so it can never become part of a command.
WHO64=${8:--}; NOTE64=${9:--}
READINESS_FILE=${10:-none}
SHORT=${COMMIT:0:9}
ARCHIVE="$HOME/bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"
BUNDLE_ARCHIVE="$HOME/bms-bundle-$SHORT-${RUNTIME_SHA:0:12}.tar.gz"
STATE="$HOME/bms-deploy"
RUNTIME="$DIR/runtime"
WAIT_SECONDS=${BMS_DEPLOY_WAIT_SECONDS:-120}
SCRIPT_PATH=${BASH_SOURCE[0]}

die() { echo "ERROR: $*" >&2; exit 1; }
compose_at() { # compose directory, then docker compose args
  local files=$1; shift
  docker compose --project-directory "$DIR" --env-file "$DIR/.env.prod" \
    -f "$files/docker-compose.yml" -f "$files/docker-compose.prod.yml" "$@" \
    2> >(grep -vE 'variable is not set|orphan containers' >&2)
}
compose() {
  if [ -f "$RUNTIME/current/docker-compose.yml" ]; then compose_at "$RUNTIME/current" "$@"
  else compose_at "$DIR" "$@"; fi
}
container() { compose ps -q "$1" </dev/null; }
# printenv reads the process environment, so a value here is what the running code sees.
commit_of() { local id; id=$(container "$1"); [ -n "$id" ] && docker exec "$id" printenv BMS_SOURCE_COMMIT </dev/null 2>/dev/null || echo unknown; }
revision_of() { docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null || true; }
# The browser bundle carries the NEXT_PUBLIC_* values of its build. The image names them by digest.
public_of() { docker image inspect "$1" --format '{{index .Config.Labels "bms.public-config"}}' 2>/dev/null || true; }
public_args() {
  local files=${1:-}
  if [ -z "$files" ]; then
    if [ -f "$RUNTIME/current/docker-compose.yml" ]; then files="$RUNTIME/current"; else files="$DIR"; fi
  fi
  compose_at "$files" config web </dev/null | grep -E '^ {8}NEXT_PUBLIC_[A-Z0-9_]+:' | LC_ALL=C sort
}
arch_of() { docker image inspect "$1" --format '{{.Architecture}}'; }
free_mb() { df -Pm "$1" | awk 'NR==2 {print $4}'; }
history_lines() { sed 's/^/HISTORY /' "$STATE/history.log" 2>/dev/null || true; }
building() { pgrep -f 'docker.*compose.*(--build| build )|next build' >/dev/null; }

status() {
  echo "ARCH=$(uname -m)"
  echo "RUNNING_WEB=$(commit_of web)"
  echo "RUNNING_WS=$(commit_of ws)"
  [ "$(revision_of "myapp-web:$SHORT")" = "$COMMIT" ] && [ "$(revision_of "myapp-ws:$SHORT")" = "$COMMIT" ] \
    && echo "HAS_IMAGES=yes" || echo "HAS_IMAGES=no"
  echo "IMAGE_PUBLIC=$(public_of "myapp-web:$SHORT")"
  echo "BACKUP_FREE_MB=$(free_mb "$HOME")"
  echo "DOCKER_FREE_MB=$(free_mb "$(docker info --format '{{.DockerRootDir}}')")"
  building && echo "BUILDING=yes" || echo "BUILDING=no"
  local last; last=$(cat "$STATE/last-result" 2>/dev/null || echo none)
  # "running" without the lock means the server stopped halfway; it must not block for ever.
  if [ "$last" = running ] && flock -n "$STATE/lock" true; then last=interrupted; fi
  echo "LAST_RESULT=$last"
  history_lines
  # The last time this commit went live, or was taken off again.
  grep -aE "  (สำเร็จ|ย้อนกลับ)  $SHORT  แทน |  ล้มเหลว  $SHORT  ย้อนกลับ|  ย้อนกลับ  [^ ]+  แทน $SHORT  " "$STATE/history.log" 2>/dev/null \
    | tail -n 1 | sed 's/^/SEEN /' || true
  # Baked into the browser bundle at build time, so both .env.prod files must agree. Digests only.
  public_args | while IFS= read -r line; do
    name=${line%%:*}; echo "ARG ${name// /} $(printf '%s' "$line" | sha256sum | cut -c1-16)"
  done
  # deploy.sh stages base64 readiness SQL in a private file; it only creates a TEMP table.
  local report
  [ "$READINESS_FILE" != none ] && [ -f "$READINESS_FILE" ] || die "ไม่ได้รับไฟล์ readiness"
  report=$({ base64 -d <"$READINESS_FILE"
    echo "SELECT 'MISSING ' || migration FROM bms_schema_readiness WHERE NOT ok GROUP BY migration ORDER BY 1;"
    echo "SELECT 'READINESS_DONE';"; } \
    | compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"') \
    || die "ตรวจ migration กับฐานข้อมูลไม่ได้"
  rm -f "$READINESS_FILE"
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

# Uploads that nobody finished. Another machine may be sending one right now, so not the recent ones.
sweep() {
  find "$HOME" -maxdepth 1 -type f -mmin +30 ! -path "$ARCHIVE" ! -path "$BUNDLE_ARCHIVE" -regextype posix-extended \
    -regex '.*/bms(-bundle)?-[0-9a-f]{9}-[0-9a-f]{12}\.tar\.gz' -delete -printf 'ลบไฟล์ส่งค้าง %f\n'
}

runtime_link_name() { # link name; empty when there is no active link
  [ -L "$1" ] || return 0
  local target=${1%/*}/$(readlink "$1")
  case "$target" in "$RUNTIME/releases/"*) basename "$target" ;; *) die "ลิงก์ runtime อยู่นอก releases" ;; esac
}

set_runtime_link() { # link path, release name
  local link=$1 name=$2 temp="$1.new.$$"
  [[ "$name" =~ ^(legacy-)?[A-Za-z0-9._-]+$ ]] || die "ชื่อ runtime ไม่ถูกต้อง"
  [ -d "$RUNTIME/releases/$name" ] || die "ไม่พบ runtime release $name"
  rm -f "$temp"
  ln -s "releases/$name" "$temp" && mv -Tf "$temp" "$link"
}

stage_runtime_bundle() {
  [ "$RUNTIME_SHA" != none ] || die "ไม่ได้รับ runtime bundle"
  [ -f "$BUNDLE_ARCHIVE" ] || die "ไม่พบ runtime bundle ที่ส่งมา"
  echo "$RUNTIME_SHA  $BUNDLE_ARCHIVE" | sha256sum -c --quiet - || die "runtime bundle เสียระหว่างส่ง"
  local listing stage release entry
  listing=$(tar -tzf "$BUNDLE_ARCHIVE") || die "อ่าน runtime bundle ไม่ได้"
  while IFS= read -r entry; do
    case "$entry" in docker-compose.yml|docker-compose.prod.yml|db/init.sql) ;; *) die "runtime bundle มี path ที่ไม่อนุญาต: $entry" ;; esac
  done <<<"$listing"
  grep -qx docker-compose.yml <<<"$listing" || die "runtime bundle ไม่มี docker-compose.yml"
  grep -qx docker-compose.prod.yml <<<"$listing" || die "runtime bundle ไม่มี docker-compose.prod.yml"
  grep -qx db/init.sql <<<"$listing" || die "runtime bundle ไม่มี db/init.sql"
  mkdir -p "$RUNTIME/releases"
  stage="$RUNTIME/releases/.$SHORT-$JOB"
  release="$RUNTIME/releases/$SHORT"
  [ ! -e "$stage" ] || die "runtime stage มีอยู่แล้ว: $stage"
  mkdir -m 700 "$stage"
  tar -xzf "$BUNDLE_ARCHIVE" -C "$stage" --no-same-owner || die "แตก runtime bundle ไม่สำเร็จ"
  [ -f "$stage/docker-compose.yml" ] && [ -f "$stage/docker-compose.prod.yml" ] || die "runtime Compose files ไม่ครบ"
  compose_at "$stage" config --quiet </dev/null || die "runtime Compose config ใช้ไม่ได้กับ .env.prod บนเซิร์ฟเวอร์"
  if [ -e "$release" ]; then
    cmp -s "$stage/docker-compose.yml" "$release/docker-compose.yml" \
      && cmp -s "$stage/docker-compose.prod.yml" "$release/docker-compose.prod.yml" \
      && cmp -s "$stage/db/init.sql" "$release/db/init.sql" \
      || die "มี runtime release $SHORT อยู่แล้วแต่เนื้อหาไม่ตรงกัน"
    rm -rf -- "$stage"
  else
    # Only these two files define a release. Data mounts remain at stable paths under DIR.
    mv "$stage" "$release"
  fi
  install -D -m 0644 "$release/db/init.sql" "$DIR/db/init.sql.new"
  mv -f "$DIR/db/init.sql.new" "$DIR/db/init.sql"
  rm -f "$BUNDLE_ARCHIVE"
  echo "RUNTIME_RELEASE=$SHORT"
}

stage_migrations_now() {
  [ "$RUNTIME_SHA" != none ] || die "ไม่ได้รับไฟล์ migrations"
  [ -f "$BUNDLE_ARCHIVE" ] || die "ไม่พบไฟล์ migrations ที่ส่งมา"
  echo "$RUNTIME_SHA  $BUNDLE_ARCHIVE" | sha256sum -c --quiet - || die "ไฟล์ migrations เสียระหว่างส่ง"
  local stage listing entry file target relative
  listing=$(tar -tzf "$BUNDLE_ARCHIVE") || die "อ่านไฟล์ migrations ไม่ได้"
  while IFS= read -r entry; do
    [[ "$entry" = db/ || "$entry" = db/migrations/ || "$entry" =~ ^db/migrations/[^/]+\.sql$ ]] \
      || die "migration archive มี path ที่ไม่อนุญาต: $entry"
  done <<<"$listing"
  stage="$DIR/.migrations-$SHORT-$JOB"
  [ ! -e "$stage" ] || die "migration stage มีอยู่แล้ว: $stage"
  mkdir -m 700 "$stage"
  tar -xzf "$BUNDLE_ARCHIVE" -C "$stage" --no-same-owner || die "แตกไฟล์ migrations ไม่สำเร็จ"
  mkdir -p "$DIR/db/migrations"
  while IFS= read -r -d '' file; do
    relative=${file#"$stage"/}
    target="$DIR/$relative"
    if { [ -e "$target" ] || [ -L "$target" ]; } && ! cmp -s "$file" "$target"; then
      rm -rf -- "$stage"
      die "migration ที่มีอยู่แก้ไขไม่ได้: $relative"
    fi
  done < <(find "$stage" -type f -path '*/db/migrations/*.sql' -print0)
  while IFS= read -r -d '' file; do
    relative=${file#"$stage"/}
    target="$DIR/$relative"
    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
      install -m 0644 "$file" "$target"
    fi
  done < <(find "$stage" -type f -path '*/db/migrations/*.sql' -print0)
  rm -rf -- "$stage"
  rm -f "$BUNDLE_ARCHIVE"
  echo "MIGRATIONS_STAGED=yes"
}

activate_runtime() { # release name; saves current as previous
  local name=$1 current previous legacy
  mkdir -p "$RUNTIME/releases"
  current=$(runtime_link_name "$RUNTIME/current")
  if [ -n "$current" ]; then
    set_runtime_link "$RUNTIME/previous" "$current"
  else
    legacy="legacy-${COMMIT:0:9}"
    mkdir -p "$RUNTIME/releases/$legacy"
    cp "$DIR/docker-compose.yml" "$RUNTIME/releases/$legacy/docker-compose.yml"
    cp "$DIR/docker-compose.prod.yml" "$RUNTIME/releases/$legacy/docker-compose.prod.yml"
    set_runtime_link "$RUNTIME/previous" "$legacy"
  fi
  set_runtime_link "$RUNTIME/current" "$name"
}

swap_runtime() {
  local current previous
  current=$(runtime_link_name "$RUNTIME/current")
  previous=$(runtime_link_name "$RUNTIME/previous")
  [ -n "$current" ] && [ -n "$previous" ] || die "ไม่มี runtime release ให้ย้อนกลับ"
  set_runtime_link "$RUNTIME/current" "$previous"
  set_runtime_link "$RUNTIME/previous" "$current"
}

cleanup_runtime() {
  local current previous path name
  current=$(runtime_link_name "$RUNTIME/current")
  previous=$(runtime_link_name "$RUNTIME/previous")
  for path in "$RUNTIME/releases"/*; do
    [ -d "$path" ] || continue
    name=${path##*/}
    [[ "$name" =~ ^(legacy-)?[0-9a-f]{9}$ ]] || continue
    [ "$name" = "$current" ] || [ "$name" = "$previous" ] || rm -rf -- "$path"
  done
}

trim_server_checkout() {
  if [ ! -f "$RUNTIME/current/docker-compose.yml" ] || [ ! -f "$RUNTIME/current/docker-compose.prod.yml" ]; then
    [ -f "$DIR/docker-compose.yml" ] && [ -f "$DIR/docker-compose.prod.yml" ] && [ -f "$DIR/db/init.sql" ] \
      || die "ยังไม่มี runtime release หรือไฟล์ Compose บนเซิร์ฟเวอร์ไม่ครบ"
    mkdir -p "$RUNTIME/releases"
    local adopted="legacy-$SHORT" release="$RUNTIME/releases/legacy-$SHORT"
    if [ -e "$release" ]; then
      cmp -s "$DIR/docker-compose.yml" "$release/docker-compose.yml" \
        && cmp -s "$DIR/docker-compose.prod.yml" "$release/docker-compose.prod.yml" \
        && cmp -s "$DIR/db/init.sql" "$release/db/init.sql" \
        || die "runtime release $adopted มีอยู่แล้วแต่เนื้อหาไม่ตรงกัน"
    else
      mkdir -m 700 "$release"
      cp "$DIR/docker-compose.yml" "$DIR/docker-compose.prod.yml" "$release/"
      mkdir -p "$release/db"
      cp "$DIR/db/init.sql" "$release/db/init.sql"
    fi
    set_runtime_link "$RUNTIME/current" "$adopted"
    set_runtime_link "$RUNTIME/previous" "$adopted"
  fi
  healthy || die "เว็บกับ ws ยังไม่ healthy จึงยังไม่ cleanup checkout"
  local manifest="$STATE/source-cleanup.list" temp file line tracked removed=0
  if [ -d "$DIR/.git" ] && [ ! -f "$manifest" ]; then
    [ "$(git -C "$DIR" rev-parse --show-toplevel)" = "$(cd "$DIR" && pwd -P)" ] \
      || die "Git checkout บนเซิร์ฟเวอร์ไม่ตรงกับ deploy directory"
    tracked=$(git -C "$DIR" status --porcelain --untracked-files=no)
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      case "$line" in
        ' M db/init.sql'|'M  db/init.sql'|'MM db/init.sql') ;;
        *) die "ไฟล์ที่ Git ติดตามบนเซิร์ฟเวอร์มีการแก้ไข จึงยังไม่ cleanup" ;;
      esac
    done <<<"$tracked"
    temp="$manifest.tmp.$$"
    : >"$temp"
    while IFS= read -r -d '' file; do
      case "$file" in
        db/init.sql|db/migrations/*.sql|apps/web/Dockerfile|apps/web/Caddyfile.server|apps/web/Caddyfile.local|apps/web/certs/*|apps/ws/Dockerfile|storage/*|releases/*) continue ;;
      esac
      printf '%s\0' "$file" >>"$temp"
    done < <(git -C "$DIR" ls-files -z)
    mv -f "$temp" "$manifest"
  fi
  if [ ! -f "$manifest" ]; then
    echo "SOURCE_CHECKOUT=already-removed"
    return
  fi
  while IFS= read -r -d '' file; do
    rm -f -- "$DIR/$file"
    removed=$((removed + 1))
  done <"$manifest"
  find "$DIR/apps" "$DIR/db" "$DIR/deploy" "$DIR/docs" "$DIR/packages" "$DIR/scripts" "$DIR/.github" \
    -depth -type d -empty -delete 2>/dev/null || true
  if ! compose config --quiet </dev/null; then
    if [ -d "$DIR/.git" ]; then
      git -C "$DIR" restore --worktree --pathspec-from-file="$manifest" --pathspec-file-nul \
        || die "Compose ตรวจหลัง cleanup ไม่ผ่าน และ restore source ไม่สำเร็จ; manifest อยู่ที่ $manifest"
      rm -f "$manifest"
    fi
    die "Compose config ตรวจหลัง cleanup ไม่ผ่าน; source ถูก restore เมื่อ Git ยังอยู่"
  fi
  if ! healthy; then
    if [ -d "$DIR/.git" ]; then
      git -C "$DIR" restore --worktree --pathspec-from-file="$manifest" --pathspec-file-nul \
        || die "health check หลัง cleanup ไม่ผ่าน และ restore source ไม่สำเร็จ; manifest อยู่ที่ $manifest"
      rm -f "$manifest"
    fi
    die "เว็บกับ ws ไม่ healthy หลัง cleanup; source ถูก restore เมื่อ Git ยังอยู่"
  fi
  rm -rf -- "$DIR/.git"
  rm -f "$manifest"
  echo "SOURCE_TRACKED_FILES_REMOVED=$removed"
  echo "GIT_CHECKOUT_REMOVED=yes"
}

# Two spaces separate the fields of a history line, so typed text must not contain them.
plain() { # base64
  [ "$1" = - ] || printf '%s' "$1" | base64 -d 2>/dev/null | tr -d '\000-\037\177|' | tr -s ' ' || true
}

# Everyone logs in as the same user and a git name can be anything, but the key of this connection is
# known to sshd. Only its fingerprint is kept.
key_of_connection() {
  local ip port
  read -r ip port _ <<<"${SSH_CONNECTION:-}" || true
  [ -z "$port" ] || journalctl -q --no-pager -o cat --since -10min -t sshd -t sshd-session 2>/dev/null \
    | grep -F " from $ip port $port " | grep -oE 'SHA256:[A-Za-z0-9+/]{43}' | tail -n 1 || true
}

# Thai time without needing the server's time zone data. A full disk must not turn a good switch into a failure.
record() { # result text [detail]
  local line who note
  who=$(plain "$WHO64"); note=$(plain "$NOTE64")
  line="$(TZ=ICT-7 date '+%d/%m/%Y %H:%M')  $1  $2  จาก $FROM  โดย ${who:-ไม่ทราบ}  |  ${3:+$3 · }${note:+$note · }key ${DEPLOY_KEY:-ไม่ทราบ}"
  echo "$line" >>"$STATE/history.log" && echo "บันทึก: $line" || echo "บันทึกประวัติไม่ได้: $line"
}

prepare_now() {
  STAMP=$(date +%Y%m%d-%H%M%S)
  STEP=เก็บรุ่นเดิม
  sweep || true
  STEP='ตรวจ runtime bundle'
  stage_runtime_bundle
  local service id image
  for service in web ws; do
    id=$(container "$service"); [ -n "$id" ] || die "ไม่พบ container $service ที่รันอยู่"
    image=$(docker inspect -f '{{.Image}}' "$id")
    # A build on the server can delete the image of a running container; then there is no way back.
    docker image inspect "$image" >/dev/null 2>&1 || die "image ของ $service ที่รันอยู่หายไป จึงย้อนกลับไม่ได้"
    docker tag "$image" "myapp-$service:rollback-$STAMP"
  done
  echo "ROLLBACK=rollback-$STAMP"

  STEP='โหลด image'
  # Loading only adds images. It comes before the backup, so the upload is gone as early as possible.
  if [ "$ARCHIVE_SHA" != loaded ]; then
    echo "$ARCHIVE_SHA  $ARCHIVE" | sha256sum -c --quiet - || die "ไฟล์ image ที่ส่งมาไม่ถูกต้อง เรียกคำสั่งเดิมเพื่อส่งใหม่"
    docker load -i "$ARCHIVE" >/dev/null || die "โหลด image ไม่สำเร็จ ตรวจพื้นที่ดิสก์ของ Docker"
    rm -f "$ARCHIVE"
  fi
  for service in web ws; do
    [ "$(revision_of "myapp-$service:$SHORT")" = "$COMMIT" ] || die "image $service ไม่ตรงกับ commit $SHORT"
    # An image for another processor would load and then fail to start.
    [ "$(arch_of "myapp-$service:$SHORT")" = "$(arch_of "myapp-$service:rollback-$STAMP")" ] || die "image $service สร้างมาสำหรับชิปคนละแบบกับเซิร์ฟเวอร์"
  done
  [ "$(public_of "myapp-web:$SHORT")" = "$(public_args "$RUNTIME/releases/$SHORT" | sha256sum | cut -c1-16)" ] \
    || die "ค่า NEXT_PUBLIC_* ใน image ไม่ตรงกับ .env.prod ของเซิร์ฟเวอร์ ตรวจด้วยคำสั่งตรวจแล้วเรียกใหม่"
  STEP=สำรองฐาน
  backup
  printf '%s\n' "$COMMIT rollback-$STAMP" >"$STATE/prepared"
  finish "PREPARED-$SHORT"
  record เตรียมแล้ว "$SHORT  ยังไม่สลับ" "สำรอง bms-before-$SHORT-$STAMP.dump"
}

# Loads and names the image, nothing else: starting it runs jobs for every shop (docs/architecture/scheduler.md).
# The upload removes itself after 30 minutes, like every upload that no deployment used.
scheduler_now() {
  sweep || true
  echo "$ARCHIVE_SHA  $ARCHIVE" | sha256sum -c --quiet - || die "ไฟล์ image ที่ส่งมาไม่ถูกต้อง เรียกคำสั่งเดิมเพื่อส่งใหม่"
  docker load -i "$ARCHIVE" >/dev/null || die "โหลด image ไม่สำเร็จ ตรวจพื้นที่ดิสก์ของ Docker"
  [ "$(revision_of "bms-scheduler:$SHORT")" = "$COMMIT" ] || die "image scheduler ไม่ตรงกับ commit $SHORT"
  docker tag "bms-scheduler:$SHORT" bms-scheduler:latest
  finish "SCHEDULER-LOADED-$SHORT"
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

# Plain "docker rmi" by name: no -f and no prune, so an image in use or named by hand stays.
cleanup() { # rollback-tag
  local image
  for image in "myapp-web:$1" "myapp-ws:$1" "myapp-web:$SHORT" "myapp-ws:$SHORT"; do
    docker image inspect "$image" >/dev/null 2>&1 || { echo "ไม่ลบ image เก่า เพราะไม่พบ $image"; return; }
  done
  # After a switch that stopped halfway, the "previous" release can be the new one. Keep the older ones then.
  if [ "$(revision_of "myapp-web:$1")" = "$COMMIT" ] || [ "$(revision_of "myapp-ws:$1")" = "$COMMIT" ]; then
    echo "ไม่ลบ image เก่า เพราะ $1 เป็นรุ่นเดียวกับรุ่นใหม่"; return
  fi
  docker image ls --format '{{.Repository}}:{{.Tag}}' \
    | { grep -E '^myapp-(web|ws):([0-9a-f]{9}|rollback-[0-9]{8}-[0-9]{6})$' || true; } \
    | { grep -vE ":($SHORT|$1)$" || true; } \
    | while read -r image; do
        if docker rmi "$image" </dev/null >/dev/null; then echo "ลบ image เก่า $image"; else echo "ลบไม่ได้ $image"; fi
      done
}

switch_now() {
  local prepared tag before
  read -r prepared tag <"$STATE/prepared" || die "ยังไม่ได้เตรียม"
  [ "$prepared" = "$COMMIT" ] || die "สิ่งที่เตรียมไว้ไม่ใช่ $SHORT"
  before=$(commit_of web)
  activate_runtime "$SHORT"
  if recreate "$SHORT" && healthy && [ "$(commit_of web)" = "$COMMIT" ] && [ "$(commit_of ws)" = "$COMMIT" ]; then
    echo "$tag" >"$STATE/rollback-tag"; rm -f "$STATE/prepared"
    finish "OK-$SHORT"
    record สำเร็จ "$SHORT  แทน ${before:0:9}" "สลับใน $SECONDS วินาที · สำรอง bms-before-$SHORT-${tag#rollback-}.dump"
    cleanup "$tag" || echo "เก็บกวาดไม่ครบ รุ่นใหม่ใช้งานได้ตามปกติ"
    cleanup_runtime || echo "เก็บกวาด runtime release เก่าไม่ครบ รุ่นใหม่ใช้งานได้ตามปกติ"
    return 0
  fi
  echo "รุ่นใหม่ไม่พร้อมใช้งาน log ล่าสุดของ web:"
  docker logs --tail 30 "$(compose ps -aq web </dev/null)" 2>&1 || true
  echo "กำลังย้อนกลับไปรุ่นเดิม"
  swap_runtime
  if recreate "$tag" && healthy; then
    finish "ROLLED-BACK-$SHORT"; record ล้มเหลว "$SHORT  ย้อนกลับไป ${before:0:9} แล้ว"
  else
    finish "ROLLBACK-FAILED-$SHORT"; record ล้มเหลว "$SHORT  ย้อนกลับไม่สำเร็จ เว็บอาจล่ม"
  fi
  return 1
}

rollback_now() {
  local tag before now stamp service id image
  tag=$(cat "$STATE/rollback-tag" 2>/dev/null) || die "ไม่มีรุ่นก่อนหน้าให้ย้อนกลับ"
  before=$(commit_of web)
  stamp=$(date +%Y%m%d-%H%M%S)
  for service in web ws; do
    id=$(container "$service"); [ -n "$id" ] || die "ไม่พบ container $service ที่รันอยู่"
    image=$(docker inspect -f '{{.Image}}' "$id")
    docker tag "$image" "myapp-$service:rollback-$stamp"
  done
  swap_runtime
  if recreate "$tag" && healthy; then
    now=$(commit_of web); finish "OK-$tag"; record ย้อนกลับ "${now:0:9}  แทน ${before:0:9}" "สลับใน $SECONDS วินาที"
    echo "rollback-$stamp" >"$STATE/rollback-tag"
    cleanup_runtime || true
  else
    swap_runtime
    finish "ROLLBACK-FAILED-$tag"; record ล้มเหลว "$tag  ย้อนกลับไม่สำเร็จ เว็บอาจล่ม"; return 1
  fi
}

# A backup or a switch must not stop halfway because a laptop lost its connection, so the work runs
# detached from the SSH session. It keeps the lock (fd 9) until it ends, and leaves its exit code.
start() {
  exec 9>"$STATE/lock"; flock -n 9 || die "มีการ deploy อื่นทำงานอยู่"
  export DEPLOY_KEY; DEPLOY_KEY=$(key_of_connection)
  [ "$ACTION" = trim ] || echo running >"$STATE/last-result"
  setsid nohup bash "$SCRIPT_PATH" "$ACTION-now" "$DIR" "$COMMIT" "$ARCHIVE_SHA" "$RUNTIME_SHA" "$JOB" "$FROM" "$WHO64" "$NOTE64" >"$STATE/$JOB.log" 2>&1 </dev/null &
  exec 9>&-
}

follow() {
  local code
  tail -n +1 -f "$STATE/$JOB.log" &
  while [ ! -f "$STATE/$JOB.exit" ] && ! flock -n "$STATE/lock" true; do sleep 1; done
  sleep 1; kill $! 2>/dev/null || true; wait || true
  code=$(cat "$STATE/$JOB.exit" 2>/dev/null) || die "งานบนเซิร์ฟเวอร์หยุดกลางทาง ดู $STATE/$JOB.log"
  return "$code"
}

ended() { # exit code of the detached half
  # First, because a full disk can be the reason it failed.
  if [ "$ACTION" = prepare-now ]; then
    rm -f "$ARCHIVE" "$BUNDLE_ARCHIVE" "$DIR/db/init.sql.new"
    rm -rf -- "$RUNTIME/releases/.$SHORT-$JOB"
  fi
  if [ "$ACTION" != trim-now ] && [ "$(cat "$STATE/last-result")" = running ]; then
    echo "FAILED-${ACTION%-now}" >"$STATE/last-result" || true
    case "$ACTION" in
      prepare-now) record ล้มเหลว "$SHORT  ขั้นเตรียม (${STEP:-เริ่มงาน}) เว็บยังเป็นรุ่นเดิม" ;;
      scheduler-now) echo "โหลด image ตัวตั้งเวลาไม่สำเร็จ เว็บไม่ถูกแตะ" ;;
      *) record ล้มเหลว "$SHORT  ขั้น ${ACTION%-now} ไม่สำเร็จ" ;;
    esac
  fi
  echo "$1" >"$STATE/$JOB.exit.new"; mv "$STATE/$JOB.exit.new" "$STATE/$JOB.exit"
}

main() {
  case "$DIR" in /*) ;; *) die "ไม่ได้ระบุโฟลเดอร์" ;; esac
  [[ "$JOB" =~ ^[a-z0-9-]+$ ]] || die "ชื่องานไม่ถูกต้อง"
  [[ "$FROM" =~ ^[A-Za-z0-9-]+$ ]] || die "ชื่อเครื่องไม่ถูกต้อง"
  [[ "$WHO64$NOTE64" =~ ^[A-Za-z0-9+/=-]+$ ]] || die "ข้อมูลสำหรับประวัติไม่ถูกต้อง"
  cd "$DIR"
  case "$ACTION" in
    status)
      [ "$READINESS_FILE" = "$STATE/readiness-$COMMIT.b64" ] && [ -f "$READINESS_FILE" ] && [ ! -L "$READINESS_FILE" ] \
        || die "ไม่ได้รับไฟล์ readiness ที่ถูกต้อง"
      status
      return
      ;;
    history) history_lines; return ;;
  esac
  mkdir -p "$STATE"
  if [ "$ACTION" = stage-migrations ]; then
    exec 9>"$STATE/lock"; flock -n 9 || die "มีการ deploy อื่นทำงานอยู่"
    stage_migrations_now
    return
  fi
  case "$ACTION" in *-now) trap 'ended $?' EXIT ;; esac
  case "$ACTION" in
    prepare|switch|rollback|scheduler|trim) [ -f "$STATE/$JOB.log" ] || start; follow ;;
    prepare-now) prepare_now ;;
    switch-now) switch_now ;;
    rollback-now) rollback_now ;;
    scheduler-now) scheduler_now ;;
    trim-now) trim_server_checkout ;;
    *) die "ไม่รู้จักคำสั่ง $ACTION" ;;
  esac
}
main; exit $?
