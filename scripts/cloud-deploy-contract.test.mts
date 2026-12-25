// deploy/cloud: the order of the safety steps, and the commands that must never reach the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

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
  assert.doesNotMatch(remote, /compose build|docker build|remove-orphans|docker image rm|docker rmi -|prune|compose (?:down|restart|stop)|db\/migrations/);
  assert.deepEqual(remote.match(/\brm -\S+ .*?(?=;|$)/gm), ['rm -f "$STATE"/*.dump.partial', 'rm -f "$ARCHIVE"', 'rm -f "$STATE/prepared"', 'rm -f "$ARCHIVE"', 'rm -f "$ARCHIVE"']);
});

test("nothing can be switched before the running images are kept and a backup is verified", () => {
  inOrder(body("prepare_now"), "docker image inspect", "docker tag \"$image\"", "sha256sum -c", "docker load", 'rm -f "$ARCHIVE"', "revision_of", "\n  backup\n", "/prepared");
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
  inOrder(local, "export DOCKER_DEFAULT_PLATFORM=linux/amd64", "compose build", '"amd64 $COMMIT"', "docker save");
  inOrder(body("prepare_now"), "docker load", "arch_of", "$STATE/prepared");
});

test("an upload never outlives a failed round, on the server or on this machine", () => {
  // Every way prepare can fail: before the detached half starts, and inside it.
  inOrder(body("start"), "flock -n 9 || die", "! (update_code)", 'rm -f "$ARCHIVE"', "exit 1", "setsid nohup");
  inOrder(body("ended"), '[ "$ACTION" != prepare-now ] || rm -f "$ARCHIVE"', "last-result");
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
  assert.match(local, /bash -s -- [^\n]*\$\{FROM:-unknown\} \$WHO64 \$NOTE64\}"/);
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
  inOrder(body("start"), "flock -n 9 || die", "(update_code) 9>&-", 'setsid nohup bash deploy/cloud/remote.sh "$ACTION-now"', '"$JOB" "$FROM" "$WHO64" "$NOTE64" >', "exec 9>&-");
  assert.ok(body("main").includes('prepare|switch|rollback) [ -f "$STATE/$JOB.log" ] || start; follow ;;'));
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

test("nothing is sent before the checks pass, and the switch needs a typed yes", () => {
  inOrder(local, "remote status", "READINESS_DONE", "MISSING=", "--migrations-done", '[ -z "$BLOCKED" ] || stop', "compose build", 'upload "$ARCHIVE"', "job prepare", "confirm ", "job switch");
  // Anything but a plain yes is asked again; no answer, "no" and five wrong answers all stop.
  const confirm = /^confirm\(\) \{.*\n([\s\S]*?)^\}/m.exec(local)?.[1] ?? "";
  inOrder(confirm, "for try in 1 2 3 4 5", 'read -r answer || return 1', "in yes) return 0 ;; no) return 1 ;; esac", "done", "return 1");
  assert.equal(confirm.match(/return 0/g)?.length, 1);
  // An archive that carried ":latest" would move the tag the live server starts from.
  assert.match(local, /docker save "myapp-web:\$SHORT" "myapp-ws:\$SHORT" \|/);
});

test("a dropped upload continues, and both halves name the archive by its checksum", () => {
  assert.match(local, /'reput %s %s\\n' "\$1" "\$2" \| sftp /);
  // The meter's timer damaged uploads from Git for Windows, so sftp must not show progress itself.
  assert.doesNotMatch(local, /\bprogress\b/);
  assert.ok(local.includes('"bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"'));
  assert.ok(remote.includes('"$HOME/bms-$SHORT-${ARCHIVE_SHA:0:12}.tar.gz"'));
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
  for (const option of ["", " -Check", " -Rollback", " -History", " -MigrationsDone"]) assert.match(windows, new RegExp(`deploy\\.ps1${option}$`, "m"));
  for (const option of ["", " --check", " --rollback", " --history", " --migrations-done"]) assert.match(mac, new RegExp(`deploy\\.sh${option}$`, "m"));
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
