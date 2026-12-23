import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const pkg = JSON.parse(read("package.json"));
const PAGES = ["setup", "startup"];

test("rebranded Desktop keeps the installed identity and paired user data", () => {
  assert.equal(pkg.build.appId, "com.bms.pos.desktop");
  assert.equal(pkg.build.productName, "BMS POS+");
  assert.equal(pkg.build.nsis.shortcutName, "BMS POS+");
  assert.equal(pkg.build.mac.executableName, "BMS POS", "reuse the existing .app path for in-place macOS upgrades");
  assert.match(read("src/main.mjs"), /app\.setPath\("userData", path\.join\(app\.getPath\("appData"\), "BMS POS"\)\)/);
  assert.match(read("src/main.mjs"), /app\.setAppUserModelId\("com\.bms\.pos\.desktop"\)/);
});

// electron-builder's default Depends: overriding `deb.depends` replaces this list, so every
// entry must be carried over or the package installs without a library Electron links against.
const ELECTRON_BUILDER_DEFAULT_DEB_DEPENDS = [
  "libgtk-3-0",
  "libnotify4",
  "libnss3",
  "libxss1",
  "libxtst6",
  "xdg-utils",
  "libatspi2.0-0",
  "libuuid1",
  "libsecret-1-0",
];

test("the .deb declares every library the Electron binary links against", () => {
  const depends = pkg.build?.deb?.depends;
  assert.ok(Array.isArray(depends), "build.deb.depends must be declared");
  for (const dependency of ELECTRON_BUILDER_DEFAULT_DEB_DEPENDS) {
    assert.ok(depends.includes(dependency), `deb.depends dropped electron-builder default ${dependency}`);
  }
  // libasound.so.2 is linked by the binary but missing from electron-builder's defaults: without
  // it apt reports success and the app cannot start. Ubuntu 24.04 renamed it libasound2t64.
  const alsa = depends.find((dependency) => /\blibasound2\b/.test(dependency));
  assert.ok(alsa, "deb.depends must require libasound2");
  assert.match(alsa, /^libasound2t64 \| libasound2$/, "keep the t64 name first so 24.04 and 22.04 both resolve");
});

test("the setup and startup pages use the bundled Thai font, not one the OS may lack", () => {
  const fontsCss = read("renderer/fonts/fonts.css");
  const faces = [...fontsCss.matchAll(/@font-face\s*{([^}]*)}/g)].map((match) => match[1]);
  assert.ok(faces.length > 0, "fonts.css declares no @font-face");

  const thaiWeights = new Set();
  for (const face of faces) {
    assert.match(face, /font-family:\s*"IBM Plex Sans Thai"/);
    const file = /url\("\.\/([^"]+)"\)/.exec(face)?.[1];
    assert.ok(file, "every @font-face must point at a bundled file");
    assert.ok(existsSync(new URL(`renderer/fonts/${file}`, root)), `missing bundled font file ${file}`);
    if (/U\+0E01-0E5B/.test(face)) thaiWeights.add(Number(/font-weight:\s*(\d+)/.exec(face)?.[1]));
  }
  assert.ok(existsSync(new URL("renderer/fonts/OFL-IBM-Plex-Sans-Thai.txt", root)), "OFL licence must ship with the font");

  for (const page of PAGES) {
    const html = read(`renderer/${page}.html`);
    const fontsLink = html.indexOf('href="./fonts/fonts.css"');
    assert.ok(fontsLink > 0, `${page}.html must load fonts/fonts.css`);
    assert.ok(fontsLink < html.indexOf(`href="./${page}.css"`), `${page}.html must load fonts before ${page}.css`);

    const css = read(`renderer/${page}.css`);
    assert.match(
      /:root\s*{[^}]*font-family:\s*([^;]+);/.exec(css)?.[1] ?? "",
      /^"IBM Plex Sans Thai"/,
      `${page}.css must put the bundled face first, ahead of any OS font`,
    );
    // Every weight the page asks for needs its own Thai face (700 is the heaviest IBM Plex Sans
    // Thai ships, so 800 resolves to it). Matching a lighter face would render bold text thin.
    for (const [, weight] of css.matchAll(/font-weight:\s*(\d+)/g)) {
      const required = Math.min(Number(weight), 700);
      assert.ok(thaiWeights.has(required), `${page}.css uses font-weight ${weight} with no bundled Thai ${required} face`);
    }
  }
});

test("the bundled fonts are inside the packaged files glob", () => {
  assert.ok(pkg.build.files.includes("renderer/**/*"), "renderer/fonts must be packaged");
});

test("the Windows installer targets x64 on an ARM build host too", () => {
  assert.match(pkg.scripts["pack:win"], /--win nsis --x64(?:\s|$)/);
});

test("pack commands never publish to GitHub Releases", () => {
  // Without the flag electron-builder tries to publish on any CI run that is not a pull request.
  const packs = Object.entries(pkg.scripts).filter(([name]) => name.startsWith("pack:"));
  assert.ok(packs.length > 0);
  for (const [name, command] of packs) assert.match(command, /--publish never(?:\s|$)/, name);
});

test("every native packaging workflow gates the build on setup smoke and retains screenshots", () => {
  for (const [platform, runner, command] of [
    ["windows", "windows-latest", "npm run test:smoke"],
    ["linux", "ubuntu-latest", "xvfb-run -a npm run test:smoke"],
    ["macos", "macos-latest", "npm run test:smoke"],
  ]) {
    const workflow = read(`../../.github/workflows/desktop-${platform}.yml`);
    assert.ok(workflow.includes(`runs-on: ${runner}`), `${platform}: use the native runner`);
    const smoke = workflow.indexOf(`run: ${command}`);
    const build = workflow.indexOf("run: npm run pack:");
    assert.ok(smoke > 0 && build > smoke, `${platform}: smoke must run before packaging`);
    assert.doesNotMatch(workflow, /continue-on-error:/, `${platform}: do not ignore smoke failures`);
    assert.match(workflow, /name: Upload setup smoke screenshots\s+if: always\(\)/);
    assert.ok(workflow.includes("path: apps/desktop/dist-smoke/*.png"));
  }
});

test("packaged Desktop disables Node entry points and verifies its own archive (recheck 2026-12-07, K6)", () => {
  assert.deepEqual(pkg.build.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
    resetAdHocDarwinSignature: true,
  });
  assert.equal(pkg.build.asar, true, "asar integrity needs an asar payload");
  const main = read("src/main.mjs");
  assert.doesNotMatch(main, /ELECTRON_RUN_AS_NODE|utilityProcess\.fork|child_process/, "nothing relies on run-as-node");
});
