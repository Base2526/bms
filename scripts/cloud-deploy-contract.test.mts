// deploy/cloud: the order of the safety steps, and the commands that must never reach the server.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = (file: string) => read(file).replace(/^\s*#.*$/gm, "");
const remote = code("deploy/cloud/remote.sh");
const local = code("deploy/cloud/deploy.sh");
const body = (name: string) => {
  const match = new RegExp(`^${name}\\(\\) \\{.*\\n([\\s\\S]*?)^\\}`, "m").exec(remote);
  assert.ok(match, `function ${name} is missing`);
  return match[1];
};
function inOrder(text: string, ...steps: string[]) {
  let from = 0;
  for (const step of steps) {
    const at = text.indexOf(step, from);
    assert.notEqual(at, -1, `missing or out of order: ${step}`);
    from = at + step.length;
  }
}

test("the server never builds, migrates, prunes or touches other containers", () => {
  const ups = remote.match(/compose up .*/g) ?? [];
  assert.equal(ups.length, 1);
  assert.match(ups[0], /^compose up -d --no-build --no-deps web ws /);
  assert.doesNotMatch(remote, /compose build|docker build|remove-orphans|docker image rm|docker rmi -|prune|compose (?:down|restart|stop)|psql[^\n]*db\/migrations/);
  assert.match(remote, /stage_migrations_now\(\)/);
  assert.doesNotMatch(remote, /git fetch|git merge|update_code/);
  assert.doesNotMatch(remote, /rm -rf -- "\$DIR"(?:["\s;]|$)/);
});

test("nothing can be switched before the running images are kept and a backup is verified", () => {
  inOrder(body("prepare_now"), "stage_runtime_bundle", "docker image inspect", "docker tag \"$image\"", "sha256sum -c", "docker load", 'rm -f "$ARCHIVE"', "revision_of", "\n  backup\n", "/prepared");
  inOrder(body("backup"), "pg_dump", "die", "pg_restore -l", "bms_orders", "pg_restore -f /dev/null", "die", "mv ");
});

test("a new release that does not answer is replaced by the previous images", () => {
  inOrder(body("switch_now"), 'recreate "$SHORT" && healthy', "return 0", 'recreate "$tag" && healthy', "return 1");
});

test("cleanup runs only after a good switch and keeps the running and the previous release", () => {
  const cleanup = body("cleanup");
  inOrder(cleanup, '"myapp-web:$1" "myapp-ws:$1"', "docker image inspect", "return", '= "$COMMIT" ]', "return", "[0-9a-f]{9}|rollback-[0-9]{8}-[0-9]{6}", '":($SHORT|$1)$"', 'docker rmi "$image"');
  assert.doesNotMatch(cleanup, /\.dump/);
  assert.equal(remote.match(/docker rmi/g)?.length, 1);
  assert.equal(remote.match(/\bcleanup "\$tag"/g)?.length, 1);
  inOrder(body("switch_now"), 'recreate "$SHORT" && healthy', 'finish "OK-$SHORT"', 'cleanup "$tag" ||', "return 0", 'recreate "$tag"');
  // On the PC: archives go once the server has the images, older images only at the very end.
  inOrder(local, "job prepare", "rm -f .test-output/deploy/bms-*.tar.gz", "job switch", 'tidy_here "$SHORT" || true');
  assert.doesNotMatch(local, /prune|docker rmi -|volume rm/);
});

test("a Mac can deploy: no GNU-only command, and never an image for another processor", () => {
  assert.doesNotMatch(local, /base64 -w|\bstat -c|readlink -f|sed -i|date -d|mapfile|declare -A|\$\{\w+,,\}/);
  assert.doesNotMatch(local.replace(/^sha256\(\).*$/m, ""), /sha256sum/);
  // bash 3.2 can read a Thai letter right after $name as part of the name.
  assert.doesNotMatch(local, /\$\w+[^\x00-\x7f]/);
  inOrder(local, "export DOCKER_DEFAULT_PLATFORM=linux/amd64", 'echo "amd64 $COMMIT $PUBLIC"', 'echo "amd64 $COMMIT"', "compose build", '[ "$(built "$service" latest)" = "$(wanted "$service")" ]', "docker save");
  inOrder(body("prepare_now"), "docker load", "arch_of", "$STATE/prepared");
});

test("an upload never outlives a failed round, on the server or on this machine", () => {
  // Every way prepare can fail: before the detached half starts, and inside it.
  inOrder(body("start"), "flock -n 9 || die", "echo running", 'setsid nohup bash "$SCRIPT_PATH"', '"$NOTE64" >', "exec 9>&-");
  inOrder(body("ended"), 'if [ "$ACTION" = prepare-now ]; then', 'rm -f "$ARCHIVE" "$BUNDLE_ARCHIVE"', "\n  fi", "last-result");
  assert.match(remote, /\*-now\) trap 'ended \$\?' EXIT/);
  // Never completed: the server removes it alone, and the next round clears what a reboot left behind.
  assert.match(local, /setsid sh -c 'while sleep 60 && \[ -f \$2 \]; do find \$2 -mmin \+30 -delete; done'/);
  inOrder(body("sweep"), "-mmin +30", '! -path "$ARCHIVE"', "[0-9a-f]{9}-[0-9a-f]{12}", "-delete");
  inOrder(body("prepare_now"), "sweep || true", "docker load");
  assert.doesNotMatch(body("sweep"), /dump/);
  inOrder(local, "trap 'rm -f \"$ARCHIVE\"' EXIT", "docker save", 'upload "$ARCHIVE"');
});

test("every result gets one dated line, and success only after the new release answered", () => {
  inOrder(body("switch_now"), "before=$(commit_of web)", 'recreate "$SHORT" && healthy', 'finish "OK-$SHORT"', "record สำเร็จ", "return 0", "record ล้มเหลว", "record ล้มเหลว");
  inOrder(body("rollback_now"), 'recreate "$tag" && healthy', "record ย้อนกลับ", "record ล้มเหลว");
  assert.match(body("record"), /TZ=ICT-7 date '\+%d\/%m\/%Y %H:%M'/);
  assert.match(body("record"), />>"\$STATE\/history\.log" && .* \|\| echo/);
  assert.equal(remote.match(/>>"\$STATE\/history\.log"/g)?.length, 1, "written in one place");
  assert.doesNotMatch(remote, /[^>]>"\$STATE\/history\.log"|(?:\brm|truncate|sed -i).*history\.log/, "never shortened");
  // A prepared release that nobody switched to leaves a line too.
  inOrder(body("prepare_now"), "\n  backup\n", 'finish "PREPARED-$SHORT"', "record เตรียมแล้ว");
});

test("typed text in the history cannot become a command, a second field or a second line", () => {
  // Names and reasons cross the SSH command line only as base64, and both halves check that.
  assert.match(local, /bash -s -- \$action \$DIR \$commit \$image_sha \$bundle_sha \$id \$\{FROM:-unknown\} \$WHO64 \$NOTE64/);
  assert.match(local, /^encoded\(\) .*base64/m);
  assert.ok(body("main").includes('[[ "$WHO64$NOTE64" =~ ^[A-Za-z0-9+/=-]+$ ]] || die'));
  assert.match(body("plain"), /base64 -d .*tr -d '\\000-\\037\\177\|' \| tr -s ' '/);
  // The key comes from sshd, not from the machine that connects.
  assert.match(body("key_of_connection"), /SSH_CONNECTION[\s\S]*journalctl/);
  assert.doesNotMatch(local, /user\.email/);
});

test("the copy of the history on this machine only grows, and works without the server", () => {
  const copy = /^keep_history\(\) \{.*\n([\s\S]*?)^\}/m.exec(local)?.[1] ?? "";
  inOrder(copy, "seen[line]", '>>"$HISTORY_COPY"', "|| echo");
  assert.doesNotMatch(local, /[^>]>"\$HISTORY_COPY"/);
  assert.match(local, /^HISTORY_COPY=\$HOME\//m);
  inOrder(local, '[ "$MODE" = history ]', "remote history", "else echo", "show_history full", "exit 0", "job rollback");
});

test("a dropped connection stops neither the backup nor the switch, and never starts them twice", () => {
  inOrder(body("start"), "flock -n 9 || die", "echo running", 'setsid nohup bash "$SCRIPT_PATH" "$ACTION-now"', '"$JOB" "$FROM" "$WHO64" "$NOTE64" >', "exec 9>&-");
  assert.ok(body("main").includes('prepare|switch|rollback|scheduler|trim) [ -f "$STATE/$JOB.log" ] || start; follow ;;'));
  // Only ssh's own failure (255) is asked again, always with the same job name.
  const job = /^job\(\) \{.*\n([\s\S]*?)^\}/m.exec(local)?.[1] ?? "";
  inOrder(job, 'id="$1-', "for try in", '"$id" | tee "$log" || code=$?', '[ "$code" = 255 ] || return "$code"');
  assert.doesNotMatch(local, /^\s*remote (?:prepare|switch|rollback)/m);
});

test("the local half refuses to run inside the server checkout", () => {
  inOrder(local, '"$(pwd -P)" != "$(cd "$DIR" 2>/dev/null && pwd -P)"', "job rollback", "remote status", "compose build");
});

test("a repeated, pointless or once failed deployment is named before anything is built", () => {
  inOrder(local, '[ -z "$BLOCKED" ] || stop', '[ "$RUNNING" = "$COMMIT" ] && [ "$RUNNING_WS" = "$COMMIT" ]', "exit 0", "SAME_APP=yes", '"$TROUBLE"',
    '[ "$MODE" = check ]', '[ -z "$SAME_APP$TROUBLE" ] || confirm', "|| stop", "compose build", 'upload "$ARCHIVE"');
  // The comparison must cover everything the images are made from.
  const compared = /git diff --quiet "\$RUNNING" "\$COMMIT" -- (apps\/web .*); then/.exec(local)?.[1].split(" ") ?? [];
  for (const service of ["web", "ws"]) {
    for (const line of read(`apps/${service}/Dockerfile`).match(/^(?:COPY|ADD) .*$/gm) ?? []) {
      if (line.includes("--from=")) continue;
      for (const source of line.split(/\s+/).slice(1, -1).filter((part) => !part.startsWith("--"))) {
        assert.ok(compared.some((path) => source === path || source.startsWith(`${path}/`)), `${service}: ${source} is not compared`);
      }
    }
  }
});

/** Git's own bash on Windows: a plain "bash" there can start WSL. */
function findBash(): string | null {
  if (process.platform !== "win32") return "bash";
  const root = path.resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../..");
  return [path.join(root, "bin/bash.exe"), path.join(root, "usr/bin/bash.exe")].find((file) => existsSync(file)) ?? null;
}

test("an image built with other NEXT_PUBLIC values is built again, here and on the server", { skip: !findBash() }, () => {
  const steps = /^  built\(\) \{[\s\S]*?^  done$/m.exec(local)?.[0];
  assert.ok(steps, "the build step was not found");
  // A stand-in Docker: IMG_web and IMG_ws hold "processor commit digest" of the image tagged with this commit.
  const run = (web: string, ws: string) => {
    const result = spawnSync(findBash()!, ["-c", `set -euo pipefail
COMMIT=c0ffee SHORT=c0ffee PUBLIC=new IMG_web='${web}' IMG_ws='${ws}' NEW_web= NEW_ws=
say() { :; }; stop() { echo "STOP $*"; exit 1; }
docker() {
  case "$1" in info) echo 8000000000; return ;; tag) return ;; esac
  local name=\${3#myapp-}; local var="IMG_\${name%%:*}"; [ "\${name#*:}" != latest ] || var="NEW_\${name%%:*}"
  set -- "$5" \${!var}; [ $# -gt 1 ] || return 1
  case "$1" in *public-config*) echo "$2 $3 \${4:-}" ;; *) echo "$2 $3" ;; esac
}
compose() { echo "BUILD $2"; eval "NEW_$2='amd64 $BMS_SOURCE_COMMIT $BMS_PUBLIC_CONFIG_DIGEST'"; }
${steps}`], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.match(/^BUILD .*$/gm) ?? [];
  };
  assert.deepEqual(run("", ""), ["BUILD ws", "BUILD web"]);
  assert.deepEqual(run("amd64 c0ffee new", "amd64 c0ffee"), [], "nothing changed: the round continues with the same images");
  assert.deepEqual(run("amd64 c0ffee old", "amd64 c0ffee"), ["BUILD web"]);
  assert.deepEqual(run("amd64 c0ffee", "amd64 c0ffee"), ["BUILD web"], "an image from before the label");
  assert.deepEqual(run("amd64 older new", "arm64 c0ffee"), ["BUILD ws", "BUILD web"]);

  // The server skips the upload only for the same digest, and checks it again after loading.
  assert.match(local, /if \[ "\$\(value HAS_IMAGES\)" = yes \] && \[ "\$\(value IMAGE_PUBLIC\)" = "\$PUBLIC" \]; then/);
  assert.match(body("status"), /echo "IMAGE_PUBLIC=\$\(public_of "myapp-web:\$SHORT"\)"/);
  inOrder(body("prepare_now"), "docker load", '[ "$(public_of "myapp-web:$SHORT")" = "$(public_args "$RUNTIME/releases/$SHORT" | sha256sum | cut -c1-16)" ]', "|| die", "\n  backup\n");
  // Both halves digest the same lines in the same order, and neither prints one.
  const lines = "grep -E '^ {8}NEXT_PUBLIC_[A-Z0-9_]+:'";
  assert.ok(local.includes(`compose config web 2>/dev/null | ${lines}`) && remote.includes(`compose_at "$files" config web </dev/null | ${lines} | LC_ALL=C sort`));
  assert.match(local, /^PUBLIC=\$\(printf '%s\\n' "\$LOCAL_ARGS" \| LC_ALL=C sort \| sha256 \| cut -c1-16\)$/m);
  const uses = (text: string, name: string) => text.split("\n").filter((line) => line.includes(name)).length;
  assert.equal(uses(local, "$LOCAL_ARGS"), 3, "digest, per-name check and the site address: a new use may print a value");
  assert.equal(uses(remote, "public_args"), 3, "definition, active digest and release image check");
  assert.match(body("status"), /public_args \| while IFS= read -r line; do\n\s+name=\$\{line%%:\*\}; echo "ARG \$\{name\/\/ \/\} \$\(printf '%s' "\$line" \| sha256sum \| cut -c1-16\)"\n\s+done/);
  // The label reaches the image, and only the web image embeds these values.
  assert.match(read("docker-compose.prod.yml"), /^ {8}BMS_PUBLIC_CONFIG_DIGEST: \$\{BMS_PUBLIC_CONFIG_DIGEST:-unknown\}$/m);
  const runner = read("apps/web/Dockerfile").split(/^FROM .* AS runner$/m)[1];
  assert.match(runner, /^ARG BMS_PUBLIC_CONFIG_DIGEST=unknown\nLABEL bms\.public-config=\$BMS_PUBLIC_CONFIG_DIGEST$/m);
  assert.doesNotMatch(read("apps/ws/Dockerfile"), /NEXT_PUBLIC/);
});

test("a stopped Docker is not reported as too little memory", { skip: !findBash() }, () => {
  const check = /^  DOCKER_MEMORY=.*\n.*DOCKER_MEMORY.*$/m.exec(local)?.[0];
  assert.ok(check, "the Docker check was not found");
  // Docker prints 0 and fails when the daemon does not answer.
  const run = (memory: string, exit: number) => spawnSync(findBash()!, ["-c", `set -euo pipefail
stop() { echo "STOP $*"; exit 1; }
docker() { echo ${memory}; return ${exit}; }
${check}
echo READY`], { encoding: "utf8" }).stdout;
  assert.match(run("0", 1), /^STOP ต่อ Docker บนเครื่องนี้ไม่ได้/);
  assert.match(run("4000000000", 0), /^STOP Docker ต้องมีแรมอย่างน้อย 7\.5 GB/);
  assert.equal(run("8000000000", 0), "READY\n");
});

test("nothing is sent before the checks pass, and the switch needs a typed yes", () => {
  inOrder(local, "remote status", "READINESS_DONE", "MISSING=", "--migrations-done", '[ -z "$BLOCKED" ] || stop', "compose build", 'upload "$ARCHIVE"', 'upload "$BUNDLE_ARCHIVE"', "job prepare", "confirm ", "job switch", "job trim");
  // Anything but a plain yes is asked again; no answer, "no" and five wrong answers all stop.
  const confirm = /^confirm\(\) \{.*\n([\s\S]*?)^\}/m.exec(local)?.[1] ?? "";
  inOrder(confirm, "for try in 1 2 3 4 5", 'read -r answer || return 1', "in yes) return 0 ;; no) return 1 ;; esac", "done", "return 1");
  assert.equal(confirm.match(/return 0/g)?.length, 1);
  // An archive that carried ":latest" would move the tag the live server starts from.
  assert.match(local, /docker save "myapp-web:\$SHORT" "myapp-ws:\$SHORT" \|/);
});

test("the scheduler image is shipped only on request, for the running release, and is never started", () => {
  const start = local.indexOf('if [ "$MODE" = scheduler ]; then');
  const branch = local.slice(start, local.indexOf("\nfi\n", start));
  assert.ok(start > local.indexOf('[ -z "$BLOCKED" ] || stop'), "after every server check");
  inOrder(branch, '[ "$RUNNING" = "$COMMIT" ] && [ "$RUNNING_WS" = "$COMMIT" ] || stop', "--profile scheduler build scheduler", '= "amd64 $COMMIT" ]',
    'docker save "bms-scheduler:$SHORT" |', 'upload "$ARCHIVE"', "job scheduler", "exit 0");
  assert.doesNotMatch(branch, /job (?:prepare|switch)|compose [^\n]*\bup\b/);
  // An ordinary deployment neither builds nor mentions it.
  assert.doesNotMatch(local.slice(0, start) + local.slice(start + branch.length), /bms-scheduler|build scheduler/);
  const loaded = body("scheduler_now");
  inOrder(loaded, "sha256sum -c", "docker load", 'revision_of "bms-scheduler:$SHORT"', "docker tag");
  assert.doesNotMatch(loaded, /compose|recreate|docker (?:run|start)/);
  assert.match(body("main"), /^\s+scheduler-now\) scheduler_now ;;/m);
  assert.match(read("apps/web/Dockerfile"), /AS scheduler\n[\s\S]*?LABEL org\.opencontainers\.image\.revision=\$BMS_SOURCE_COMMIT[\s\S]*?AS runner/);
  assert.match(read("deploy/cloud/deploy.ps1"), /if \(\$Scheduler\) \{ \$options \+= '--scheduler' \}/);
});

test("a dropped upload continues, and both halves name the archive by its checksum", () => {
  assert.match(local, /'reput %s %s\\n' "\$1" "\$2" \| sftp /);
  // The meter's timer damaged uploads from Git for Windows, so sftp must not show progress itself.
  assert.doesNotMatch(local, /\bprogress\b/);
  assert.ok(local.includes('"bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"'));
  assert.ok(remote.includes('"$HOME/bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"'));
  assert.ok(local.includes('"bms-bundle-$SHORT-${BUNDLE_SHA:0:12}.tar.gz"'));
  assert.ok(remote.includes('"$HOME/bms-bundle-$SHORT-${RUNTIME_SHA:0:12}.tar.gz"'));
});

test("the cloud runtime bundle contains only the three release files", { skip: !findBash() }, (t) => {
  const packaging = /^BUNDLE_ARCHIVE=.*bms-runtime-.*\n[\s\S]*?(?=^BUNDLE_SHA=)/m.exec(local)?.[0];
  assert.ok(packaging, "the runtime packaging step was not found");

  const files = ["db/init.sql", "docker-compose.prod.yml", "docker-compose.yml"];
  const cwd = mkdtempSync(path.join(tmpdir(), "bms-runtime-bundle-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, ".test-output", "deploy"), { recursive: true });
  mkdirSync(path.join(cwd, "db"));
  for (const file of files) {
    writeFileSync(path.join(cwd, file), `${file}\n`);
    if (process.platform === "darwin") {
      execFileSync("xattr", ["-w", "com.example.bms-runtime", "fixture", file], { cwd });
    }
  }

  const result = spawnSync(findBash()!, ["-c", `set -euo pipefail
unset COPYFILE_DISABLE
SHORT=c0ffee123
stop() { echo "$*" >&2; exit 1; }
${packaging}`], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);

  const archive = ".test-output/deploy/bms-runtime-c0ffee123.tar.gz";
  // macOS tar can hide AppleDouble entries in its listing, but the Linux server sees them.
  const rawTar = gunzipSync(readFileSync(path.join(cwd, archive))).toString("latin1");
  assert.doesNotMatch(rawTar, /\._(?:docker-compose|init)|(?:LIBARCHIVE|SCHILY)\.xattr\./);
  const tar = (args: string[]) => execFileSync(findBash()!, ["-c", 'tar "$@"', "tar", ...args], { cwd });
  assert.deepEqual(tar(["-tzf", archive]).toString().trim().split(/\r?\n/).sort(), files);
  for (const file of files) {
    assert.equal(tar(["-xOzf", archive, file]).toString(), `${file}\n`);
  }
});

test("every SSH connection waits its turn, so the network does not take a deployment for a scan", () => {
  const connections = local.split("\n").filter((line) => /(?:^|[|;(]\s*|\s)(?:ssh|sftp|scp) "\$\{SSH_OPTIONS/.test(line));
  assert.equal(connections.length, 2, "one in remote(), one in upload()");
  inOrder(local, "SSH_GAP=90", "remote() {", "pace\n", "| ssh ", "upload() {", "pace\n", "| sftp ");
});

test("production services come back after a reboot, also after the next deployment", () => {
  // A deployment recreates web and ws from this file, so a policy set only on the server would be lost.
  const compose = read("docker-compose.prod.yml");
  for (const service of ["postgres", "redis", "ws", "web"]) {
    assert.match(compose, new RegExp(`^  ${service}:\\n    restart: unless-stopped$`, "m"), service);
  }
});

test("Windows and Mac each have a complete guide, and its examples quote the real script", () => {
  const windows = read("docs/manual/cloud-deploy-windows.md");
  const mac = read("docs/manual/cloud-deploy-mac.md");
  const shared = read("docs/architecture/cloud-deploy.md");
  for (const option of ["", " -Check", " -Rollback", " -History", " -StageMigrations", " -CleanupSource", " -MigrationsDone"]) assert.match(windows, new RegExp(`deploy\\.ps1${option}$`, "m"));
  for (const option of ["", " --check", " --rollback", " --history", " --stage-migrations", " --cleanup-source", " --migrations-done"]) assert.match(mac, new RegExp(`deploy\\.sh${option}$`, "m"));
  assert.doesNotMatch(windows, /deploy\.sh|```bash/);
  assert.doesNotMatch(mac, /deploy\.ps1|```powershell/);
  // Every Thai phrase shown as script output, or listed as an error message, must still be in the scripts.
  const thai = (text: string) => text.match(/[\u0e00-\u0e7f]+(?: [\u0e00-\u0e7f]+)*/g) ?? [];
  const quoted = (guide: string) => [...guide.matchAll(/^```text\n([\s\S]*?)^```$/gm)].flatMap((block) => thai(block[1]));
  const table = shared.slice(shared.indexOf("\n## ตารางแก้ปัญหา\n"), shared.indexOf("\n## ถ้า SSH ขึ้น"));
  const messages = [...table.matchAll(/^\| (`.*?) \|/gm)].flatMap((row) => [...row[1].matchAll(/`([^`]+)`/g)].flatMap((code) => thai(code[1])));
  assert.ok(quoted(windows).length > 20 && quoted(mac).length > 20 && messages.length > 15);
  for (const phrase of [...quoted(windows), ...quoted(mac), ...messages]) assert.ok((local + remote).includes(phrase), phrase);
});

test("documentation does not send an operator back to building on the server", () => {
  // Building is fine with the dev override, never with the production one.
  for (const file of ["README.md", "README-prod.md"]) {
    assert.doesNotMatch(read(file).replace(/\\\n\s*/g, ""), /^\s*(?:\w+=\S+ )?docker compose .*docker-compose\.prod\.yml.*\s(?:--build|build)(?:\s|$)/m, file);
  }
  assert.match(read("README-prod.md"), /docs\/architecture\/cloud-deploy\.md/);
});
