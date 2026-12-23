// The commit reaches the process that writes the log, and both services read it the same way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeRelease as wsRelease } from "../apps/ws/src/release.ts";
import { normalizeRelease as webRelease } from "../apps/web/lib/log/serverRelease.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("web and WebSocket logs name one commit identically", () => {
  for (const value of ["900a397b8f1e2d3c4b5a69788796a5b4c3d2e1f0", "900A397B8F1E", "unknown", "", undefined, "main", "x; y"]) {
    assert.equal(wsRelease(value), webRelease(value), String(value));
  }
  assert.match(read("apps/ws/src/ws.ts"), /component: "ws", release: RELEASE, event/);
});

test("both images turn the build argument into a runtime variable", () => {
  for (const file of ["apps/web/Dockerfile", "apps/ws/Dockerfile"]) {
    const runner = read(file).split(/^FROM /m).at(-1)!;
    assert.match(runner, /ARG BMS_SOURCE_COMMIT=unknown\n[\s\S]*ENV BMS_SOURCE_COMMIT=\$BMS_SOURCE_COMMIT/, file);
  }
  const ws = read("apps/ws/Dockerfile");
  assert.ok(ws.indexOf("ARG BMS_SOURCE_COMMIT") > ws.lastIndexOf(" ci"), "a new commit keeps the dependency layers cached");
});

test("the production compose file passes it at build time and never overrides it at run time", () => {
  const compose = read("docker-compose.prod.yml");
  assert.equal(compose.match(/^ {8}BMS_SOURCE_COMMIT: \$\{BMS_SOURCE_COMMIT:-unknown\}$/gm)?.length, 2);
  for (const file of ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"]) {
    assert.doesNotMatch(read(file), /^ {6}BMS_SOURCE_COMMIT:/m, `${file} environment`);
  }
});
