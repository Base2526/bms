// The images are uploaded on every deployment. These rules keep build tools and local files out of
// them, without losing what the running shop needs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** One build stage without its comments. */
const stage = (file: string, name?: string) => {
  const stages = read(file).replace(/^#.*\n/gm, "").split(/^FROM /m).slice(1);
  const found = name ? stages.find((text) => text.split("\n")[0].endsWith(` AS ${name}`)) : stages.at(-1);
  assert.ok(found, `${file}: stage ${name}`);
  return found;
};

test("local test output and dependencies never enter the build, in any folder", () => {
  const ignored = read(".dockerignore").split("\n");
  for (const entry of ["**/.test-output", "**/node_modules", "**/.next", "**/.env", "**/.env.*"]) {
    assert.ok(ignored.includes(entry), entry);
  }
});

test("the web image gets its packages from the runtime stage, not from the build", () => {
  const build = stage("apps/web/Dockerfile", "builder");
  assert.match(build, /RUN npm run build \\\n && rm -rf node_modules .*\.next\/trace /);
  const deps = stage("apps/web/Dockerfile", "deps");
  assert.match(deps, /npm ci --omit=dev --include=optional/);
  assert.match(deps, /node -e "require\('sharp'\)"/, "a missing image library fails the build, not the shop");
  assert.doesNotMatch(deps, /COPY (?!apps\/web\/package\*\.json )/, "a source change must not rebuild this layer");
  const runner = stage("apps/web/Dockerfile", "runner");
  const packages = runner.indexOf("COPY --from=deps /app/apps/web/node_modules ./node_modules");
  assert.ok(packages > 0 && packages < runner.indexOf("ARG BMS_SOURCE_COMMIT"), "a new commit keeps the package layer");
});

test("the WebSocket image has no compiler and no development packages", () => {
  const ws = stage("apps/ws/Dockerfile");
  assert.doesNotMatch(ws, /apt-get|g\+\+|python3/);
  for (const install of ws.match(/npm --prefix \S+ ci.*/g) ?? []) assert.match(install, /--omit=dev/);
  assert.equal(ws.match(/ ci --omit=dev/g)?.length, 3);
});

test("programs the images start with are runtime dependencies", () => {
  const web = JSON.parse(read("apps/web/package.json"));
  const lock = JSON.parse(read("apps/web/package-lock.json")).packages;
  // Retail Local provisions a shop with "node --import tsx" inside the web image.
  assert.match(read("deploy/retail-local/compose.yml"), /"--import", "tsx", "scripts\/retail-local-provision\.mts"/);
  assert.ok(web.dependencies.tsx && !web.devDependencies.tsx);
  for (const name of ["tsx", "esbuild", "@esbuild/linux-x64", "@esbuild/linux-arm64", "get-tsconfig"]) {
    assert.ok(lock[`node_modules/${name}`] && !lock[`node_modules/${name}`].dev, name);
  }
  assert.ok(JSON.parse(read("apps/ws/package.json")).dependencies.tsx);
});
