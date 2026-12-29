#!/usr/bin/env bash
# Deploy develop to the cloud server with one command. Windows: deploy/cloud/deploy.ps1
#
#   deploy.sh                    check, build here, upload images/config, back up, ask, switch, trim
#   deploy.sh --check            read-only: compare this commit with the server and its database
#   deploy.sh --migrations-done  confirm that the listed migrations were applied by hand
#   deploy.sh --stage-migrations upload migrations only; never runs SQL
#   deploy.sh --cleanup-source remove the production checkout without rebuilding or restarting apps
#   deploy.sh --rollback         go back to the images that ran before the last switch
#   deploy.sh --scheduler        build and send the scheduler image of the running release; never starts it
#   deploy.sh --history          read-only: every deployment so far, also from the copy on this machine
#
# The server has too little memory to build, so images are built here. Production needs no Git
# checkout after the first successful deploy. Nothing on the live site changes before typed yes.
# Settings: .env.deploy (see deploy.env.example).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

MODE=deploy; MIGRATIONS_DONE=no
for arg in "$@"; do case "$arg" in
  --check) MODE=check ;;
  --rollback) MODE=rollback ;;
  --history) MODE=history ;;
  --scheduler) MODE=scheduler ;;
  --migrations-done) MIGRATIONS_DONE=yes ;;
  --stage-migrations) MODE=stage-migrations ;;
  --cleanup-source) MODE=cleanup-source ;;
  *) echo "ไม่รู้จักตัวเลือก $arg" >&2; exit 2 ;;
esac; done

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nหยุด: %s\n' "$*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" .env.deploy | tail -1 | tr -d '\r'; }
compose() { docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml "$@"; }
# Keys pressed while waiting, or a half-deleted Thai letter, can sit invisibly in front of a typed yes.
# So ask again and show what arrived, instead of ending the round. No answer is ever taken as a yes.
confirm() {
  local answer try
  printf '\n%s\n' "$1"
  for try in 1 2 3 4 5; do
    printf 'พิมพ์ yes เพื่อทำต่อ หรือ no เพื่อหยุด: '
    read -r answer || return 1
    case "$(printf '%s' "$answer" | LC_ALL=C tr -d '\000-\040\177' | LC_ALL=C tr 'A-Z' 'a-z')" in yes) return 0 ;; no) return 1 ;; esac
    printf 'ไม่ใช่ yes หรือ no (ได้รับ %q) ลองพิมพ์ใหม่\n' "$answer"
  done
  return 1
}

[ -f .env.deploy ] || stop "ไม่มีไฟล์ .env.deploy (รันจากเครื่องนักพัฒนา ไม่ใช่บนเซิร์ฟเวอร์) คัดลอกจาก deploy/cloud/deploy.env.example แล้วใส่ค่า"
[ -f .env.prod ] || stop "ไม่มีไฟล์ .env.prod"
HOST=$(setting BMS_DEPLOY_HOST); DIR=$(setting BMS_DEPLOY_DIR)
# Both values end up in a remote command line, so accept plain names only.
[[ "$HOST" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || stop "BMS_DEPLOY_HOST ต้องเป็นรูปแบบ user@host"
[[ "$DIR" =~ ^/[A-Za-z0-9._/-]+$ ]] || stop "BMS_DEPLOY_DIR ต้องเป็น path เต็มบนเซิร์ฟเวอร์"
# On the server it would connect to itself and build there, so refuse before any SSH.
[ "$(pwd -P)" != "$(cd "$DIR" 2>/dev/null && pwd -P)" ] || stop "นี่คือเซิร์ฟเวอร์ ให้รันจากเครื่องของคุณ: Windows ใช้ deploy/cloud/deploy.ps1 · Mac ใช้ deploy/cloud/deploy.sh"
# This half also runs on macOS: bash 3.2 and BSD tools, where sha256sum may be missing.
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
SSH_OPTIONS=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=8)

# Office networks and security agents can take several SSH connections in a row for a scan and block
# the PC for a while (2026-12-24: about three in half a minute). Keep them apart, across runs too.
SSH_GAP=90
LAST_SSH=.test-output/deploy/last-ssh
pace() {
  local last left
  mkdir -p "${LAST_SSH%/*}"
  last=$(cat "$LAST_SSH" 2>/dev/null) || last=0
  [[ "$last" =~ ^[0-9]+$ ]] || last=0
  left=$((last + SSH_GAP - $(date +%s)))
  if [ "$left" -gt 0 ] && [ "$left" -le "$SSH_GAP" ]; then
    echo "เว้นช่วงก่อนต่อ SSH ครั้งถัดไป $left วินาที" >&2; sleep "$left"
  fi
  date +%s >"$LAST_SSH"
}

# Named in the server's deployment history. The text is base64 on the command line, "-" when empty.
FROM=$(hostname 2>/dev/null | cut -d. -f1 | tr -cd 'A-Za-z0-9-') || true
encoded() { if [ -n "$1" ]; then printf '%s' "$1" | base64 | tr -d '\n'; else printf '%s' -; fi; }
WHO64=$(encoded "$(git config user.name || id -un)")
NOTE64=-

# A copy outside the checkout, so the history outlives the server and a new clone. Lines are only added:
# a server that lost its history must not empty the copy.
HISTORY_COPY=$HOME/bms-deploy/history.log
keep_history() { # history lines on stdin
  { mkdir -p "${HISTORY_COPY%/*}" && touch "$HISTORY_COPY" \
    && awk -v copy="$HISTORY_COPY" 'BEGIN { while ((getline line < copy) > 0) seen[line] = 1 } /^[0-9]/ && !($0 in seen)' >>"$HISTORY_COPY"; } \
    || echo "เก็บสำเนาประวัติลงเครื่องนี้ไม่ได้: $HISTORY_COPY" >&2
}

# "Prepared" matters only when nothing followed it, so it is hidden once the same release has a result.
show_history() { # short|full
  awk -F '  ' -v view="$1" '
    function show(line) { if (view == "short") sub(/  [|]  .*/, "", line); else sub(/  [|]  /, "\n        ", line); print "    " line }
    { if (held != "" && $3 != commit) show(held); held = "" }
    $2 == "เตรียมแล้ว" { held = $0; commit = $3; next }
    { show($0) }
    END { if (held != "") show(held) }' "$HISTORY_COPY" 2>/dev/null || true
}

REMOTE_SCRIPT_SHA=$(sha256 deploy/cloud/remote.sh | cut -c1-32)
REMOTE_SCRIPT_NAME="remote-$REMOTE_SCRIPT_SHA.sh"
remote() { # action [commit] [image-sha] [bundle-sha] [job]
  local action=$1 commit=${2:-none} image_sha=${3:-none} bundle_sha=${4:-none} id=${5:-none}
  local marker="BMS_REMOTE_SCRIPT_${REMOTE_SCRIPT_SHA}"
  local readiness_marker="BMS_READINESS_SQL_${REMOTE_SCRIPT_SHA}"
  pace
  {
    printf '%s\n' 'set -eu' 'umask 077' 'mkdir -p "$HOME/bms-deploy"'
    printf 'script="$HOME/bms-deploy/%s"\ntmp="$script.tmp.$$"\n' "$REMOTE_SCRIPT_NAME"
    printf 'cat >"$tmp" <<'\''%s'\''\n' "$marker"
    cat deploy/cloud/remote.sh
    printf '\n%s\n' "$marker"
    printf '%s\n' 'if [ ! -f "$script" ] || ! cmp -s "$tmp" "$script"; then chmod 700 "$tmp"; mv -f "$tmp" "$script"; else rm -f "$tmp"; fi'
    printf '%s\n' 'ln -sfn "$script" "$HOME/bms-deploy/remote.sh"'
    if [ "$action" = status ]; then
      printf '%s\n' 'readiness="$HOME/bms-deploy/readiness-${3}.b64"' 'readiness_tmp="$readiness.tmp.$$"'
      printf 'cat >"$readiness_tmp" <<'\''%s'\''\n' "$readiness_marker"
      base64 <db/checks/schema-readiness.sql | tr -d '\n'
      printf '\n%s\n' "$readiness_marker"
      printf '%s\n' 'chmod 600 "$readiness_tmp"' 'mv -f "$readiness_tmp" "$readiness"' \
        'exec bash "$script" "$@" "$readiness"'
    else
      printf '%s\n' 'exec bash "$script" "$@"'
    fi
  } | ssh "${SSH_OPTIONS[@]}" "$HOST" "bash -s -- $action $DIR $commit $image_sha $bundle_sha $id ${FROM:-unknown} $WHO64 $NOTE64"
}

# The server finishes the work even if SSH drops (ssh then exits 255). Asking again with the same
# job name shows the result, or starts the work if the first request never arrived.
job() { # action [commit] [image-sha] [bundle-sha]
  local id try code log=.test-output/deploy/last-job.log
  mkdir -p "${log%/*}"
  id="$1-$(date +%Y%m%d-%H%M%S)-$$"
  for try in 1 2 3 4 5 6 7 8 9 10; do
    [ "$try" = 1 ] || echo "SSH หลุด งานที่เริ่มแล้วยังทำต่อบนเซิร์ฟเวอร์ จะต่อกลับไปดูผล (ครั้งที่ $try จาก 10)"
    code=0; remote "$1" "${2:-none}" "${3:-none}" "${4:-none}" "$id" | tee "$log" || code=$?
    sed -n 's/^บันทึก: //p' "$log" | keep_history
    [ "$code" = 255 ] || return "$code"
  done
  return 255
}

# One connection per attempt; each continues from what the server already has.
# Never turn on sftp's own progress meter: with Git for Windows its timer damages the data on a slow
# link and drops the connection (2026-12-24). The server reports the size instead.
upload() { # local-file remote-name
  local size try server
  size=$(wc -c <"$1" | tr -d ' ')
  # The server removes the file by itself 30 minutes after the last byte, because after a lost
  # connection nobody else can. A finished upload is loaded and removed long before that.
  # reput needs an existing file and refuses a complete one, so create it, or drop its last byte.
  server="umask 077; touch $2; [ \$(wc -c <$2) -lt $size ] || truncate -s $((size - 1)) $2
    setsid sh -c 'while sleep 60 && [ -f $2 ]; do find $2 -mmin +30 -delete; done' >/dev/null 2>&1 </dev/null &
    (while sleep 10 && kill -0 \$\$ 2>/dev/null; do echo \"  ส่งแล้ว \$((\$(wc -c <$2) / 1048576)) จาก $((size / 1048576)) MB\" >&2; done) >/dev/null </dev/null &
    exec /usr/lib/openssh/sftp-server"
  for try in 1 2 3 4 5 6; do
    [ "$try" = 1 ] || echo "การเชื่อมต่อหลุด จะส่งต่อจากที่ค้าง (ครั้งที่ $try จาก 6)"
    pace
    printf 'reput %s %s\n' "$1" "$2" | sftp "${SSH_OPTIONS[@]}" -b - -s "$server" "$HOST" && return 0
  done
  return 1
}

# Older images on this PC. The build cache stays, so the next build is still fast.
tidy_here() { # commit to keep
  local image
  docker image ls --format '{{.Repository}}:{{.Tag}}' \
    | { grep -E '^myapp-(web|ws):[0-9a-f]{9}$' || true; } | { grep -v ":$1$" || true; } \
    | while read -r image; do docker rmi "$image" </dev/null >/dev/null && echo "ลบ image เก่าบนเครื่องนี้ $image"; done
}

if [ "$MODE" = history ]; then
  if LINES_THERE=$(remote history); then sed -n 's/^HISTORY //p' <<<"$LINES_THERE" | keep_history
  else echo "ต่อเซิร์ฟเวอร์ไม่ได้ แสดงจากสำเนาบนเครื่องนี้ ซึ่งอาจไม่ใช่ล่าสุด"; fi
  say "ประวัติ deploy ทั้งหมด"
  show_history full
  printf '\nสำเนาบนเครื่องนี้: %s\n' "$HISTORY_COPY"; exit 0
fi

if [ "$MODE" = rollback ]; then
  confirm "ย้อน web และ ws กลับไปรุ่นก่อนหน้า (เว็บหลุดช่วงสั้น ๆ ฐานข้อมูลไม่ถูกย้อน)" || stop "ยกเลิกแล้ว ไม่มีอะไรเปลี่ยน"
  printf 'เหตุผลสั้น ๆ สำหรับประวัติ (กด Enter เพื่อข้าม): '; read -r REASON || REASON=
  [ -z "$REASON" ] || NOTE64=$(encoded "เหตุผล: ${REASON:0:200}")
  job rollback || stop "ย้อนกลับไม่สำเร็จ หรือต่อ SSH ไม่ได้ ตรวจด้วย --check"
  say "ย้อนกลับแล้ว ลอง login และ POS"; exit 0
fi

if [ "$MODE" = cleanup-source ]; then
  say "เก็บ source checkout บน production (ไม่ build และไม่ restart web/ws)"
  [ "$(git branch --show-current)" = develop ] || stop "ต้องอยู่ที่ branch develop"
  [ -z "$(git status --porcelain)" ] || stop "มีไฟล์ที่ยังไม่ commit ตรวจด้วย git status"
  git fetch -q origin develop || stop "ดึงข้อมูลจาก git ไม่ได้"
  COMMIT=$(git rev-parse HEAD)
  [ "$COMMIT" = "$(git rev-parse origin/develop)" ] || stop "develop ในเครื่องไม่ตรงกับ origin/develop"
  STATUS=$(remote status "$COMMIT") || stop "ตรวจเซิร์ฟเวอร์ไม่ได้ ดู docs/architecture/cloud-deploy.md"
  grep -qx READINESS_DONE <<<"$STATUS" || stop "ตรวจฐานข้อมูล production ไม่ครบ"
  RUNNING=$(sed -n 's/^RUNNING_WEB=//p' <<<"$STATUS" | tail -1)
  RUNNING_WS=$(sed -n 's/^RUNNING_WS=//p' <<<"$STATUS" | tail -1)
  [[ "$RUNNING" =~ ^[0-9a-f]{40}$ ]] || stop "ไม่พบ commit ของ web ที่รันอยู่"
  [ "$RUNNING" = "$RUNNING_WS" ] || stop "web กับ ws เป็นคนละรุ่น ให้ตรวจสถานะก่อน cleanup"
  [ "$(sed -n 's/^LAST_RESULT=//p' <<<"$STATUS" | tail -1)" != running ] || stop "มี deploy กำลังทำงานอยู่"
  [ "$(sed -n 's/^BUILDING=//p' <<<"$STATUS" | tail -1)" = no ] || stop "มี build บนเซิร์ฟเวอร์กำลังทำงานอยู่"
  confirm "ลบ Git checkout และ source ที่ไม่จำเป็นบนเซิร์ฟเวอร์ โดยเก็บ runtime files และข้อมูลไว้" \
    || stop "ยกเลิกแล้ว ไม่มีอะไรเปลี่ยน"
  job trim "$RUNNING" || stop "cleanup ไม่สำเร็จ หรือต่อ SSH ไม่ได้ ตรวจอีกครั้งด้วย -Check"
  say "เสร็จแล้ว: ลบ Git checkout และ source บนเซิร์ฟเวอร์ โดย web/ws ไม่ได้ restart"
  exit 0
fi

if [ "$MODE" = stage-migrations ]; then
  say "เตรียม migration บนเซิร์ฟเวอร์ (ไม่เปลี่ยนฐานข้อมูลหรือเว็บ)"
  [ "$(git branch --show-current)" = develop ] || stop "ต้องอยู่ที่ branch develop"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || stop "มีไฟล์ที่ git ติดตามถูกแก้ ตรวจด้วย git status"
  git fetch -q origin develop || stop "ดึงข้อมูลจาก git ไม่ได้"
  COMMIT=$(git rev-parse HEAD); SHORT=${COMMIT:0:9}
  [ "$COMMIT" = "$(git rev-parse origin/develop)" ] || stop "develop ในเครื่องไม่ตรงกับ origin/develop"
  ARCHIVE=.test-output/deploy/bms-migrations-$SHORT.tar.gz
  mkdir -p .test-output/deploy
  rm -f .test-output/deploy/bms-migrations-*.tar.gz || true
  trap 'rm -f "$ARCHIVE"' EXIT
  git archive --format=tar "$COMMIT" -- 'db/migrations/*.sql' | gzip -1 >"$ARCHIVE" \
    || stop "แพ็ก migration ไม่สำเร็จ"
  BUNDLE_SHA=$(sha256 "$ARCHIVE" | cut -c1-64)
  say "ส่งไฟล์ migration ที่ยังไม่มีไปยังเซิร์ฟเวอร์"
  upload "$ARCHIVE" "bms-bundle-$SHORT-${BUNDLE_SHA:0:12}.tar.gz" || stop "ส่ง migration ไม่สำเร็จ เรียกคำสั่งเดิมซ้ำได้"
  job stage-migrations "$COMMIT" none "$BUNDLE_SHA" || stop "เตรียม migration ไม่สำเร็จ หรือต่อ SSH ไม่ได้"
  rm -f "$ARCHIVE"
  say "เสร็จแล้ว: migration ถูกวางไว้บนเซิร์ฟเวอร์ ยังไม่ได้รัน"
  exit 0
fi

say "1/8 ตรวจโค้ดบนเครื่องนี้"
[ "$(git branch --show-current)" = develop ] || stop "ต้องอยู่ที่ branch develop"
[ -z "$(git status --porcelain)" ] || stop "มีไฟล์ที่ยังไม่ commit ตรวจด้วย git status"
git fetch -q origin develop || stop "ดึงข้อมูลจาก git ไม่ได้"
COMMIT=$(git rev-parse HEAD); SHORT=${COMMIT:0:9}
[ "$COMMIT" = "$(git rev-parse origin/develop)" ] || stop "develop ในเครื่องไม่ตรงกับ origin/develop"
echo "commit $SHORT: $(git log -1 --format=%s)"

say "2/8 ตรวจเซิร์ฟเวอร์และ migration (อ่านอย่างเดียว)"
STATUS=$(remote status "$COMMIT") || stop "ตรวจเซิร์ฟเวอร์ไม่ได้ ถ้าขึ้น Connection timed out ให้รอ 15 นาทีแล้วลองครั้งเดียว ดู docs/architecture/cloud-deploy.md"
value() { sed -n "s/^$1=//p" <<<"$STATUS" | tail -1; }
grep -qx READINESS_DONE <<<"$STATUS" || stop "ผลตรวจ migration ไม่ครบ"
RUNNING=$(value RUNNING_WEB)
echo "กำลังรัน web ${RUNNING:0:9} · ws $(value RUNNING_WS | cut -c1-9) · ผล deploy ล่าสุด $(value LAST_RESULT)"
echo "ดิสก์ว่าง: ที่เก็บไฟล์สำรอง $(value BACKUP_FREE_MB) MB · Docker $(value DOCKER_FREE_MB) MB"
HISTORY=$(sed -n 's/^HISTORY //p' <<<"$STATUS")
if [ -n "$HISTORY" ]; then
  keep_history <<<"$HISTORY"
  echo "ประวัติ deploy ล่าสุด:"; show_history short | tail -n 5
  # The release the last result left running. Empty after a rollback that failed.
  EXPECTED=$(awk -F '  ' '$2 == "สำเร็จ" || $2 == "ย้อนกลับ" { live = $3 }
    $2 == "ล้มเหลว" && $4 ~ /^ย้อนกลับ/ { live = ""; if (split($4, part, " ") == 3) live = part[2] } END { print live }' <<<"$HISTORY")
  [ -z "$EXPECTED" ] || [ "$EXPECTED" = "${RUNNING:0:9}" ] \
    || echo "⚠ รุ่นที่รันอยู่ ${RUNNING:0:9} ไม่ตรงกับประวัติล่าสุด ${EXPECTED} อาจมีคนเปลี่ยนโดยไม่ผ่านสคริปต์นี้"
fi

BLOCKED=
block() { BLOCKED=yes; echo "✗ $*"; }
[ "$(value BUILDING)" = no ] || block "มี build ค้างอยู่บนเซิร์ฟเวอร์"
[ "$(value LAST_RESULT)" != running ] || block "งานสำรองฐานหรือสลับรุ่นรอบก่อนยังทำงานอยู่ รอสักครู่แล้วลองใหม่"
[ "$(value ARCH)" = x86_64 ] || block "เซิร์ฟเวอร์เป็น $(value ARCH) แต่ script นี้ build สำหรับ x86_64"
[ "$(value BACKUP_FREE_MB)" -ge 2048 ] || block "พื้นที่สำหรับไฟล์สำรองเหลือน้อยกว่า 2 GB"
[ "$(value DOCKER_FREE_MB)" -ge 6144 ] || block "พื้นที่ Docker เหลือน้อยกว่า 6 GB ลบ image rollback เก่าที่ไม่ใช้แล้ว"

LOCAL_ARGS=$(compose config web 2>/dev/null | grep -E '^ {8}NEXT_PUBLIC_[A-Z0-9_]+:' | tr -d '\r') || stop "อ่าน .env.prod ไม่ได้"
# What the browser bundle of a build must carry. A digest, so no value is ever printed or stored.
PUBLIC=$(printf '%s\n' "$LOCAL_ARGS" | LC_ALL=C sort | sha256 | cut -c1-16)
while IFS= read -r line; do
  name=${line%%:*}; name=${name// /}
  theirs=$(sed -n "s/^ARG $name //p" <<<"$STATUS")
  [ -z "$theirs" ] || [ "$theirs" = "$(printf '%s' "$line" | sha256 | cut -c1-16)" ] || block "$name ใน .env.prod ของเครื่องนี้ไม่ตรงกับเซิร์ฟเวอร์"
done <<<"$LOCAL_ARGS"

MISSING=$(sed -n 's/^MISSING //p' <<<"$STATUS")
if [ -n "$MISSING" ]; then
  block "ฐานข้อมูลขาด migration:"; sed 's#^#    db/migrations/#' <<<"$MISSING"
fi
# The readiness check leaves some files out on purpose, so also name every file new to the server.
if git cat-file -e "$RUNNING^{commit}" 2>/dev/null; then
  NEW=$(git diff --name-only --diff-filter=AM "$RUNNING" "$COMMIT" -- 'db/migrations/*.sql')
else
  NEW="(ไม่รู้ commit ที่รันอยู่ ตรวจไฟล์ใหม่ใน db/migrations เอง)"
fi
if [ -n "$NEW" ]; then
  echo "migration ที่ใหม่กว่ารุ่นที่รันอยู่:"; sed 's/^/    /' <<<"$NEW"
  [ "$MIGRATIONS_DONE" = yes ] || block "อ่านหัวไฟล์เหล่านี้และรันบนฐานก่อน แล้วเรียกใหม่พร้อม --migrations-done"
fi

[ -z "$BLOCKED" ] || stop "ยัง deploy ไม่ได้ แก้รายการ ✗ ก่อน"

SEEN=$(sed -n 's/^SEEN //p' <<<"$STATUS"); SINCE="อยู่แล้ว"; TROUBLE=
case "$SEEN" in
  *"  สำเร็จ  $SHORT  "*|*"  ย้อนกลับ  $SHORT  "*) SINCE="อยู่แล้ว ตั้งแต่ ${SEEN:0:16}" ;;
  ?*) TROUBLE=$SEEN ;;
esac
RUNNING_WS=$(value RUNNING_WS)
if [ "$MODE" = scheduler ]; then
  # Its job list must match the routes of the Web release that answers them.
  [ "$RUNNING" = "$COMMIT" ] && [ "$RUNNING_WS" = "$COMMIT" ] || stop "ต้อง deploy $SHORT ให้เสร็จก่อน จึงส่ง image ตัวตั้งเวลาของรุ่นเดียวกันได้"
  say "3/4 build ตัวตั้งเวลาบนเครื่องนี้"
  export DOCKER_DEFAULT_PLATFORM=linux/amd64
  docker info >/dev/null 2>&1 || stop "ต่อ Docker บนเครื่องนี้ไม่ได้ เปิด Docker Desktop รอจนพร้อม แล้วเรียกคำสั่งเดิมซ้ำ"
  BMS_SOURCE_COMMIT=$COMMIT compose --profile scheduler build scheduler || stop "build scheduler ไม่ผ่าน"
  [ "$(docker image inspect bms-scheduler:latest --format '{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}')" = "amd64 $COMMIT" ] \
    || stop "image scheduler ไม่ตรงกับ $SHORT หรือไม่ใช่ amd64"
  docker tag bms-scheduler:latest "bms-scheduler:$SHORT"
  say "4/4 ส่งไปเซิร์ฟเวอร์ (ไม่เปิดใช้งาน)"
  ARCHIVE=.test-output/deploy/bms-$SHORT.tar.gz; mkdir -p .test-output/deploy
  rm -f .test-output/deploy/bms-*.tar.gz || true
  trap 'rm -f "$ARCHIVE"' EXIT
  docker save "bms-scheduler:$SHORT" | gzip -1 >"$ARCHIVE"
  ARCHIVE_SHA=$(sha256 "$ARCHIVE" | cut -c1-64)
  upload "$ARCHIVE" "bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz" || stop "ส่งไฟล์ไม่สำเร็จ เรียกคำสั่งเดิมซ้ำได้ เซิร์ฟเวอร์จะลบไฟล์ที่ค้างเองใน 30 นาที"
  job scheduler "$COMMIT" "$ARCHIVE_SHA" || stop "โหลด image ตัวตั้งเวลาไม่สำเร็จ เว็บไม่ถูกแตะ เรียกคำสั่งเดิมซ้ำได้"
  say "image ตัวตั้งเวลา $SHORT อยู่บนเซิร์ฟเวอร์แล้ว แต่ยังไม่ทำงาน"
  echo "ก่อนเปิดต้องนับของค้างและได้รับอนุมัติ ทำตาม docs/architecture/scheduler.md"
  exit 0
fi
if [ "$RUNNING" = "$COMMIT" ] && [ "$RUNNING_WS" = "$COMMIT" ]; then
  say "ไม่ต้อง deploy ซ้ำ: production ใช้ $SHORT $SINCE"
  echo "ถ้าแก้ NEXT_PUBLIC_* ใน .env.prod ต้องมี commit ใหม่ใน develop ก่อน จึงจะ build ค่าใหม่เข้าไป"
  exit 0
fi

# A new commit does not mean a new app: compare what the two Dockerfiles copy into the images.
SAME_APP=
if [ "$RUNNING" != "$RUNNING_WS" ]; then
  echo "web กับ ws เป็นคนละรุ่น การ deploy จะทำให้ตรงกัน"
elif git cat-file -e "$RUNNING^{commit}" 2>/dev/null && git diff --quiet "$RUNNING" "$COMMIT" -- apps/web apps/ws packages db; then
  SAME_APP=yes
  echo "⚠ โค้ดแอปเหมือนรุ่น ${RUNNING:0:9} ที่รันอยู่ จึงไม่จำเป็นต้อง deploy"
  echo "  ถ้าทำต่อ เว็บจะหลุดช่วงสั้น ๆ และรุ่นย้อนกลับเดิมจะถูกแทนด้วยรุ่นที่รันอยู่ ทำต่อเฉพาะเมื่อแก้ NEXT_PUBLIC_* หรือ docker-compose"
  git diff --quiet "$RUNNING" "$COMMIT" -- docker-compose.yml docker-compose.prod.yml \
    || echo "  docker-compose เปลี่ยนด้วย และจะมีผลเมื่อสลับ ดูด้วย git diff ${RUNNING:0:9} -- docker-compose.yml docker-compose.prod.yml"
fi
[ -z "$TROUBLE" ] || printf '⚠ รุ่นนี้เคยใช้แล้วต้องย้อนกลับ:\n    %s\n' "$TROUBLE"

if [ "$MODE" = check ]; then
  if [ -n "$SAME_APP" ]; then say "ไม่จำเป็นต้อง deploy $SHORT"
  elif [ -n "$TROUBLE" ]; then say "deploy $SHORT ได้ แต่ให้อ่านคำเตือน ⚠ ก่อน"
  else say "พร้อม deploy $SHORT"; fi
  exit 0
fi
[ -z "$SAME_APP$TROUBLE" ] || confirm "อ่านคำเตือน ⚠ ข้างบนก่อน ตอนนี้ยังไม่ได้ build หรือเปลี่ยนอะไรบนเซิร์ฟเวอร์" \
  || stop "ยกเลิกแล้ว ไม่มีอะไรเปลี่ยน"

NOTE="เริ่ม $(TZ=ICT-7 date '+%d/%m %H:%M') · ไม่มี migration ใหม่"
[ -z "$NEW" ] || NOTE="${NOTE%ไม่มี*}ยืนยันว่ารัน migration แล้ว: $(sed -E 's#^db/migrations/##; s/__.*//' <<<"$NEW" | paste -s -d , -)"
NOTE64=$(encoded "$NOTE")

ARCHIVE_SHA=loaded
if [ "$(value HAS_IMAGES)" = yes ] && [ "$(value IMAGE_PUBLIC)" = "$PUBLIC" ]; then
  say "3/8 ข้าม build: เซิร์ฟเวอร์มี image $SHORT แล้ว"
else
  # A Mac with an M chip builds arm64 unless told otherwise, and the server cannot run that.
  export DOCKER_DEFAULT_PLATFORM=linux/amd64
  built() { # service tag
    local format='{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
    [ "$1" != web ] || format="$format {{index .Config.Labels \"bms.public-config\"}}"
    docker image inspect "myapp-$1:$2" --format "$format" 2>/dev/null || true
  }
  wanted() { if [ "$1" = web ]; then echo "amd64 $COMMIT $PUBLIC"; else echo "amd64 $COMMIT"; fi; }
  say "3/8 build บนเครื่องนี้"
  # A stopped Docker reports no memory either, so ask whether it answers first.
  DOCKER_MEMORY=$(docker info --format '{{.MemTotal}}') || stop "ต่อ Docker บนเครื่องนี้ไม่ได้ เปิด Docker Desktop รอจนพร้อม แล้วเรียกคำสั่งเดิมซ้ำ"
  [ "$DOCKER_MEMORY" -ge 7500000000 ] || stop "Docker ต้องมีแรมอย่างน้อย 7.5 GB"
  for service in ws web; do # one at a time: the web build alone needs more than 5 GB
    HERE=$(built "$service" "$SHORT")
    if [ "$HERE" = "$(wanted "$service")" ]; then echo "$service มีอยู่แล้ว"; continue; fi
    case "$HERE" in "amd64 $COMMIT "*) echo "build ใหม่: $service รุ่นนี้เคย build ด้วยค่า NEXT_PUBLIC_* ชุดอื่น" ;; esac
    BMS_SOURCE_COMMIT=$COMMIT BMS_PUBLIC_CONFIG_DIGEST=$PUBLIC compose build "$service" || stop "build $service ไม่ผ่าน"
    [ "$(built "$service" latest)" = "$(wanted "$service")" ] || stop "image $service ไม่ตรงกับ $SHORT หรือไม่ใช่ amd64"
    docker tag "myapp-$service:latest" "myapp-$service:$SHORT"
  done
  say "4/8 ส่ง image ไปเซิร์ฟเวอร์"
  ARCHIVE=.test-output/deploy/bms-$SHORT.tar.gz; mkdir -p .test-output/deploy
  # It is made again on every run, so a kept copy has no use. The first line also clears earlier runs.
  rm -f .test-output/deploy/bms-*.tar.gz || true
  trap 'rm -f "$ARCHIVE"' EXIT
  # Only version tags go in the archive, so loading it cannot move the server's "latest".
  docker save "myapp-web:$SHORT" "myapp-ws:$SHORT" | gzip -1 >"$ARCHIVE"
  ARCHIVE_SHA=$(sha256 "$ARCHIVE" | cut -c1-64)
  # Named by content, so a resumed upload never mixes two different archives.
  upload "$ARCHIVE" "bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz" || stop "ส่งไฟล์ไม่สำเร็จ เรียกคำสั่งเดิมซ้ำได้ เซิร์ฟเวอร์จะลบไฟล์ที่ค้างเองใน 30 นาที"
fi

say "5/8 เตรียม runtime config"
BUNDLE_ARCHIVE=.test-output/deploy/bms-runtime-$SHORT.tar.gz
rm -f "$BUNDLE_ARCHIVE"
# macOS tar can add AppleDouble entries and extended attributes to plain release files.
runtime_tar=(tar)
if [ "$(uname -s)" = Darwin ]; then
  runtime_tar=(/usr/bin/tar --no-xattrs --no-acls --no-fflags)
fi
COPYFILE_DISABLE=1 "${runtime_tar[@]}" -czf "$BUNDLE_ARCHIVE" docker-compose.yml docker-compose.prod.yml db/init.sql \
  || stop "แพ็ก runtime config ไม่สำเร็จ"
BUNDLE_SHA=$(sha256 "$BUNDLE_ARCHIVE" | cut -c1-64)
upload "$BUNDLE_ARCHIVE" "bms-bundle-$SHORT-${BUNDLE_SHA:0:12}.tar.gz" \
  || stop "ส่ง runtime config ไม่สำเร็จ เรียกคำสั่งเดิมซ้ำได้"

say "6/8 สำรองฐานและเตรียมรุ่นใหม่ (เว็บยังเป็นรุ่นเดิม)"
job prepare "$COMMIT" "$ARCHIVE_SHA" "$BUNDLE_SHA" || stop "เตรียมไม่สำเร็จ หรือต่อ SSH ไม่ได้ เว็บยังเป็นรุ่นเดิม เรียกคำสั่งเดิมซ้ำได้"
# The server has both bundles now, so do not keep local copies while waiting for the answer.
rm -f .test-output/deploy/bms-*.tar.gz || true

confirm "พร้อมสลับ production เป็น $SHORT เว็บและ POS จะหลุดช่วงสั้น ๆ ควรทำนอกช่วงขาย" \
  || stop "ยังไม่สลับ เว็บยังเป็นรุ่นเดิม เรียกคำสั่งเดิมอีกครั้งเมื่อพร้อม"

say "7/8 สลับรุ่นและตรวจผล (ถ้ารุ่นใหม่ไม่ตอบ จะย้อนกลับเอง)"
job switch "$COMMIT" || stop "สลับไม่สำเร็จ หรือต่อ SSH ไม่ได้ ตรวจผลด้วย --check"
SITE=$(sed -nE 's/^ {8}NEXT_PUBLIC_BASE_URL: *"?([^"]*)"?$/\1/p' <<<"$LOCAL_ARGS")
if [ -n "$SITE" ]; then
  curl -fsS -m 20 --retry 5 --retry-delay 3 --retry-all-errors -o /dev/null "$SITE/admin/login" \
    || stop "รุ่นใหม่รันแล้ว แต่ $SITE เปิดจากภายนอกไม่ได้ ย้อนกลับด้วย --rollback"
fi
say "8/8 เก็บ source checkout ที่ไม่จำเป็นบนเซิร์ฟเวอร์"
job trim "$COMMIT" || stop "แอปใหม่ใช้งานได้ แต่ cleanup source checkout ไม่สำเร็จ ตรวจผลด้วย --check"
tidy_here "$SHORT" || true
say "เสร็จแล้ว: production ใช้ $SHORT"
echo "ลอง login และขายหนึ่งบิล ถ้ามีปัญหาย้อนกลับด้วย --rollback"
[ -z "$NEW" ] || echo "อ่านหัวไฟล์ migration ข้างบน บางไฟล์ต้องรันซ้ำหลัง deploy"
