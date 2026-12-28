import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { skipPortablePowerShell, windowsPowerShell } from './testing/portablePowerShell.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(repo, path), 'utf8');
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'bms-bootstrap-behavior-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', timeout: 60000, ...options });
}

test('Windows license bridge schedules the paired WSL worker and starts it immediately', {
  skip: skipPortablePowerShell,
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const bridge = source.match(/function Register-LicenseUIBridge \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(bridge);
  const fixture = join(root, 'license-task.ps1');
  writeFileSync(fixture, '\ufeff' + `
$ErrorActionPreference = 'Stop'
$installedAgent='C:\\Program Files\\BMS\\bms-runtime-agent.exe'
$InstallRoot='C:\\ProgramData\\BMS Retail Local'
$ActivationUri='https://license.example.invalid/activate'
$distroName='BMSRuntime'
function Register-LicenseEvidenceTask { $script:evidence=$true }
function New-ScheduledTaskAction { param($Execute,$Argument) @{Execute=$Execute;Argument=$Argument} }
function New-ScheduledTaskTrigger { param([switch]$Once,$At,$RepetitionInterval) @{Once=[bool]$Once;Seconds=$RepetitionInterval.TotalSeconds} }
function New-ScheduledTaskPrincipal { param($UserId,$LogonType,$RunLevel) @{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel} }
function New-ScheduledTaskSettingsSet { param([switch]$StartWhenAvailable,$MultipleInstances,$ExecutionTimeLimit) @{Instances=$MultipleInstances;Seconds=$ExecutionTimeLimit.TotalSeconds} }
function Register-ScheduledTask { param($TaskName,$Action,$Trigger,$Principal,$Settings,[switch]$Force) $script:task=@{Name=$TaskName;Action=$Action;Trigger=$Trigger;Principal=$Principal;Settings=$Settings} }
function Start-ScheduledTask { param($TaskName) $script:started=$TaskName }
${bridge}
Register-LicenseUIBridge
@{Task=$task;Started=$started;Evidence=$evidence;User=$env:USERNAME} | ConvertTo-Json -Depth 6 -Compress
`);
  const result = run(windowsPowerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fixture]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const state = JSON.parse(result.stdout.trim());
  assert.equal(state.Evidence, true);
  assert.equal(state.Started, state.Task.Name);
  assert.equal(state.Task.Name, 'BMS Retail Local License UI');
  assert.equal(state.Task.Trigger.Seconds, 60);
  assert.equal(state.Task.Settings.Seconds, 55);
  assert.equal(state.Task.Settings.Instances, 'IgnoreNew');
  assert.equal(state.Task.Principal.UserId, state.User);
  assert.equal(state.Task.Principal.LogonType, 'S4U');
  assert.equal(state.Task.Action.Argument, 'license-ui -root "C:\\ProgramData\\BMS Retail Local" -engine windows-wsl -distro BMSRuntime -activation-uri "https://license.example.invalid/activate"');
});

test('macOS license LaunchAgent has a runnable plist and polls only a running Lima instance', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const extract = name => {
    const fn = source.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
    assert.ok(fn);
    return fn;
  };
  writeFileSync(join(root, 'activation-url'), 'https://license.example.invalid/activate\n');
  writeFileSync(join(root, 'installation.json'), '{}');
  const script = `set -euo pipefail
INSTALL_MODE=online; BOOTSTRAP_ROOT=$1; CONTROL_ROOT="$1/control with spaces"
LICENSE_UI_AGENT="$1/license.plist"; RECEIPT="$1/installation.json"; STATE_ROOT="$1/state with spaces"
INSTANCE=bms-retail-local; AGENT=agent_probe; state=Running
# OS registration is intercepted; plutil writes and parses a real temporary plist.
mkdir() { :; }
launchctl() { printf '%s\\n' "$*" >>"$BOOTSTRAP_ROOT/launch-calls"; }
load_installed_release() { :; }
instance_status() { printf '%s\\n' "$state"; }
agent_probe() { printf '%s\\n' "$@" >"$BOOTSTRAP_ROOT/agent-args"; }
${extract('install_license_ui_agent')}
${extract('poll_license_ui')}
install_license_ui_agent
poll_license_ui
mv "$BOOTSTRAP_ROOT/agent-args" "$BOOTSTRAP_ROOT/running-args"
state=Stopped
poll_license_ui
test ! -e "$BOOTSTRAP_ROOT/agent-args"
/usr/bin/plutil -convert json -o - "$LICENSE_UI_AGENT"
`;
  const result = run('bash', ['-c', script, 'test', root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const plist = JSON.parse(result.stdout);
  assert.equal(plist.Label, 'com.bms.retail-local.license-ui');
  assert.equal(plist.StartInterval, 30);
  assert.equal(plist.RunAtLoad, true);
  assert.deepEqual(plist.ProgramArguments, [join(root, 'control with spaces/bms-retail-local'), 'license-ui']);
  assert.match(readFileSync(join(root, 'launch-calls'), 'utf8'), /bootstrap gui\//);
  assert.deepEqual(readFileSync(join(root, 'running-args'), 'utf8').trim().split('\n'), [
    'license-ui', '-root', join(root, 'state with spaces'), '-engine', 'macos-lima',
    '-distro', 'bms-retail-local', '-activation-uri', 'https://license.example.invalid/activate',
  ]);
});

test('Windows/Linux online wrapper refuses a missing activation endpoint before building', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const result = run('pwsh', ['-NoProfile', '-NonInteractive', '-File',
    join(repo, 'deploy/retail-local/build-online-bootstrap.ps1'), '-Version', '0.0.1-test',
    '-Keyring', join(root, 'unused-keyring.json'), '-Target', 'Windows']);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /ActivationUri/);
});

for (const builder of ['linux/build-deb.sh', 'macos/build-bootstrap-pkg.sh', 'macos/build-bootstrap-dmg.sh']) {
  test(`${builder} refuses missing or unsafe activation endpoints before packaging`, {
    skip: process.platform === 'win32',
  }, t => {
    const root = workspace(t);
    const keyring = join(root, 'keyring.json');
    writeFileSync(keyring, '{}');
    for (const endpoint of ['', 'http://control.example.invalid/activate', 'https://user:secret@control.example.invalid/activate']) {
      const result = run('bash', ['-c', read(`deploy/retail-local/managed-runtime/${builder}`).replace(/\r\n/g, '\n'), 'test',
        '--keyring', keyring, '--version', '0.0.1-test', '--manifest-url', 'https://release.example.invalid/manifest',
        ...(builder.startsWith('macos') ? ['--architecture', 'arm64'] : []),
        ...(endpoint ? ['--activation-url', endpoint] : []),
      ]);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stderr, /activation URL/);
    }
  });
}

const shopTypeFixture = {
  formatVersion: 1,
  defaultArchetype: 'retail',
  archetypes: [
    { id: 'retail', enabledForNewInstall: true, deprecated: false, starterCatalog: true,
      labels: { en: 'Retail shop', th: 'ร้านค้าปลีก' } },
    { id: 'cafe', enabledForNewInstall: true, deprecated: false, starterCatalog: true,
      labels: { en: '', th: 'คาเฟ่' } },
    { id: 'restaurant', enabledForNewInstall: true, deprecated: false, starterCatalog: true,
      labels: { th: 'ร้านอาหาร' } },
    { id: 'disabled', enabledForNewInstall: false, deprecated: false, starterCatalog: false,
      labels: { en: 'Disabled shop', th: 'ปิดใช้งาน' } },
  ],
};

for (const path of [
  'deploy/retail-local/managed-runtime/linux/install-managed-runtime.sh',
  'deploy/retail-local/linux-offline/bms-retail-local-setup',
  'deploy/retail-local/managed-runtime/macos/bms-retail-local',
]) {
  const mac = path.includes('/macos/');
  test(`English shop-type choices preserve IDs and default selection: ${path}`, {
    skip: process.platform === 'win32' || (mac && process.platform !== 'darwin') ||
      (!mac && run('jq', ['--version']).status !== 0),
  }, t => {
    const root = workspace(t);
    const manifest = join(root, 'shop-archetypes.json');
    writeFileSync(manifest, JSON.stringify(shopTypeFixture));
    const name = mac ? 'select_business_archetype' : 'choose_archetype';
    const fn = read(path).match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
    assert.ok(fn);
    const script = `set -euo pipefail
archetype_manifest=$1
BMS_PAYLOAD_ROOT=$(dirname "$1")
artifact_path() { printf '%s' "$archetype_manifest"; }
die() { echo "$*" >&2; exit 1; }
${fn}
${mac ? `${name}; printf '\\nSELECTED=%s\\n' "$BUSINESS_ARCHETYPE"` : `selected=$(${name}); printf '\\nSELECTED=%s\\n' "$selected"`}
`;
    for (const [input, id] of [['\n', 'retail'], ['2\n', 'cafe'], ['99\n3\n', 'restaurant']]) {
      const result = run('bash', ['-c', script, 'test', manifest], { input });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const output = result.stdout + result.stderr;
      assert.match(output, /Retail shop/);
      assert.match(output, /cafe/);
      assert.match(output, /restaurant/);
      assert.doesNotMatch(output, /[\u0e00-\u0e7f]|Disabled shop|Could not extract/);
      assert.match(result.stdout, new RegExp(`SELECTED=${id}\\n`));
    }
  });
}

for (const path of [
  'deploy/retail-local/install.ps1',
  'deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1',
]) {
  test(`Windows English shop-type choices preserve IDs: ${path}`, {
    skip: skipPortablePowerShell,
  }, t => {
    const root = workspace(t);
    const manifest = join(root, 'shop-archetypes.json');
    writeFileSync(manifest, JSON.stringify(shopTypeFixture));
    const fn = read(path).match(/function Get-ShopArchetypeCatalog\([^\n]*\) \{[\s\S]*?\r?\n\}/)?.[0];
    assert.ok(fn);
    const script = join(root, 'catalog.ps1');
    writeFileSync(script, '\ufeff' + `param($Manifest)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Read-Utf8Text([string]$Path) { [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) }
${fn}
Get-ShopArchetypeCatalog $Manifest | ConvertTo-Json -Depth 5
`);
    const result = run(windowsPowerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, manifest]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const catalog = JSON.parse(result.stdout);
    assert.equal(catalog.DefaultValue, 'retail');
    assert.deepEqual(catalog.Options.map(({ Value, Label }) => [Value, Label]),
      [['retail', 'Retail shop'], ['cafe', 'cafe'], ['restaurant', 'restaurant']]);
  });
}

for (const shell of ['powershell.exe', join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64/WindowsPowerShell/v1.0/powershell.exe')]) {
test(`Windows diagnostics redact sensitive errors, bound inventory and preserve failures (${shell})`, {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const result = run(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    join(repo, 'scripts/retail-local-setup-diagnostics.test.ps1'),
    join(repo, 'deploy/retail-local/managed-runtime/windows/setup-diagnostics.ps1'), root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /diagnostics checks passed/);
});
}

test('Windows x86 POS, x64 POS and server setup compile with the error-report button', {
  skip: process.platform !== 'win32' || !process.env.BMS_INNO_COMPILER,
}, t => {
  const root = workspace(t);
  for (const [name, directory, filename, target, packageType = 'server-pos'] of [
    ['pos-x86', 'pos-online/windows', 'BMSPOSOnline.iss', 'windows-10-x86-pos'],
    ['pos-x64', 'pos-online/windows', 'BMSPOSOnline.iss', 'windows-11-x64'],
    ['server-x64', 'managed-runtime/windows', 'BMSRetailLocal.iss', 'windows-11-x64', 'server'],
    ['server-pos-x64', 'managed-runtime/windows', 'BMSRetailLocal.iss', 'windows-11-x64', 'server-pos'],
  ]) {
    const sourceDir = join(repo, 'deploy/retail-local', directory);
    const iss = join(sourceDir, filename);
    const bundle = join(root, name, 'bundle');
    mkdirSync(bundle, { recursive: true });
    for (const match of readFileSync(iss, 'utf8').matchAll(/Source: "\{#BuildRoot\}\\([^"]+)"/g)) {
      const destination = resolve(bundle, ...match[1].split('\\'));
      mkdirSync(resolve(destination, '..'), { recursive: true });
      const original = resolve(sourceDir, ...match[1].split('\\'));
      if (existsSync(original)) copyFileSync(original, destination);
      else writeFileSync(destination, 'compile fixture');
    }
    copyFileSync(join(repo, 'deploy/retail-local/managed-runtime/windows/setup-diagnostics.ps1'), join(bundle, 'setup-diagnostics.ps1'));
    const compiled = run(process.env.BMS_INNO_COMPILER, [
      `/DBuildRoot=${bundle}`, `/DOutputRoot=${root}`, '/DProductVersion=0.0.0-test',
      '/DManifestUri=https://example.invalid/release.json', `/DPlatformTarget=${target}`,
      `/DPackageType=${packageType}`,
      `/DArtifactBaseFilename=${name}`, iss,
    ]);
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
    assert.ok(existsSync(join(root, `${name}.exe`)));
  }
});

test('Windows completion shows the local admin handoff and waits only after reboot resume', {
  skip: skipPortablePowerShell,
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const completion = source.match(/function Show-SetupCompletion \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(completion);
  const fixture = join(root, 'complete.ps1');
  writeFileSync(fixture, '\ufeff' + `
param($PackageType, $ResumeConfig)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Write-Step { param($Step, $Message) }
function Read-Host { param($Prompt) Write-Output 'ACKNOWLEDGED' | Out-Host }
${completion}
Show-SetupCompletion
`);
  for (const packageType of ['server', 'server-pos']) {
    for (const resume of ['', 'resume.json']) {
      const result = run(windowsPowerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', fixture, '-PackageType', packageType, ...(resume ? ['-ResumeConfig', resume] : [])]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /http:\/\/127\.0\.0\.1:3100\/admin\/login/);
      assert.match(result.stdout, /BMS POS\+ Retail Local Admin/);
      assert.match(result.stdout, /Configure Off-host Backup/);
      assert.equal(result.stdout.includes('POS Devices'), packageType === 'server');
      assert.equal(result.stdout.includes('ACKNOWLEDGED'), Boolean(resume));
    }
  }
});

test('Windows runner reports successful setup despite optional native failures, preserving failures and reboot', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const tail = source.slice(source.indexOf('# Anonymous successful-install inventory.'));
  const repair = source.slice(source.indexOf('if (Test-Path -LiteralPath $installationReceipt -PathType Leaf)'), source.indexOf('Write-Step 1'));
  const runner = join(repo, 'deploy/retail-local/managed-runtime/windows/run-managed-runtime.ps1');
  const harness = join(root, 'harness.ps1');
  writeFileSync(harness, `param($Runner, $Install, $ErrorFile, $LogFile, $Package)
function icacls { $global:LASTEXITCODE = 0 }
function Get-CimInstance { [pscustomobject]@{UserName=''} }
& $Runner -InstallScript $Install -ManifestUri 'https://release.example.invalid/release.json' -ActivationUri 'https://control.example.invalid/activate' -PackageType $Package -ErrorFile $ErrorFile -LogFile $LogFile
exit $LASTEXITCODE
`);
  for (const packageType of ['server', 'server-pos']) {
    for (const scenario of ['inventory-failed', 'repair', 'failed', 'failed-with-message', 'reboot']) {
      const dir = join(root, `${packageType}-${scenario}`);
      mkdirSync(dir);
      const installer = join(dir, 'install.ps1');
      const errorFile = join(dir, 'setup-error.txt');
      const logFile = join(dir, 'transcript.log');
      // A real native failure leaves LASTEXITCODE=1 on Windows PowerShell 5.1.
      writeFileSync(join(dir, 'agent.cmd'), '@echo off\r\necho %* > "%~dp0arguments.txt"\r\nexit /b 1\r\n');
      const body = scenario === 'inventory-failed' ? tail : scenario === 'repair' ? repair :
        scenario === 'reboot' ? 'exit 3010' : scenario === 'failed-with-message' ?
          "[IO.File]::WriteAllText($ErrorFile, 'verified setup failure'); exit 23" : 'exit 23';
      writeFileSync(installer, '\ufeff' + `param($ManifestUri,$PackageType,$ActivationUri,$ErrorFile,$InstallerVersion)
$ErrorActionPreference='Stop'
$InstallRoot=$PSScriptRoot; $installedAgent=Join-Path $PSScriptRoot 'agent.cmd'
$LicenseId=''; $ResumeConfig=''; $distroName='BMSRuntime'
$release=[pscustomobject]@{platformTarget='windows-11-x64';releaseVersion='1.2.3'}
$provisionResult=[pscustomobject]@{tenantId='123'}
function Register-LicenseUIBridge { & $env:ComSpec /d /c 'exit 1' }
function Unregister-ScheduledTask { param($TaskName,[switch]$Confirm,$ErrorAction) }
function Show-SetupCompletion { Write-Host 'SETUP_COMPLETED' }
function Start-ManagedRuntime {}
function Invoke-WslCommand { param($Arguments,[switch]$Quiet); [pscustomobject]@{ExitCode=0;Output=@('BMSRuntime')} }
$installationReceipt=Join-Path $PSScriptRoot 'receipt.json'
[IO.File]::WriteAllText($installationReceipt, '{}')
$installedUpdateScript=Join-Path $PSScriptRoot 'update.ps1'
${body}
`);
      writeFileSync(join(dir, 'update.ps1'), 'param($ManifestUri,$InstallRoot,[switch]$ConfirmUpdate,[switch]$RepairSameVersion)\n');
      const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        harness, runner, installer, errorFile, logFile, packageType]);
      const expected = scenario === 'reboot' ? 3010 : scenario.startsWith('failed') ? 23 : 0;
      assert.equal(result.status, expected, `${packageType}/${scenario}: ${result.stdout}${result.stderr}`);
      if (expected === 0) {
        assert.match(result.stdout, /SETUP_COMPLETED/);
        assert.equal(existsSync(errorFile), false, 'success must clear the pending error');
      } else if (scenario === 'failed') {
        assert.match(readFileSync(errorFile, 'utf8'), /exit code 23/);
      } else if (scenario === 'failed-with-message') {
        assert.equal(readFileSync(errorFile, 'utf8'), 'verified setup failure');
      }
      if (scenario === 'inventory-failed') {
        const args = readFileSync(join(dir, 'arguments.txt'), 'utf8');
        assert.match(args, /-force/);
        assert.doesNotMatch(args, /-license-reference/, 'an absent license must not consume the next flag');
      }
    }
  }
});

test('Windows server failure trap exports a report and retains the original error', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  copyFileSync(join(repo, 'deploy/retail-local/managed-runtime/windows/setup-diagnostics.ps1'), join(root, 'setup-diagnostics.ps1'));
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const trap = source.slice(0, source.indexOf('$distroName ='));
  assert.ok(trap.includes('New-BmsSetupDiagnostics'));
  const fixture = join(root, 'install.ps1');
  writeFileSync(fixture, '\ufeff' + trap.replace(/^\ufeff/, '') + `
function Read-Host { return '' }
$script:BmsSetupStage = 'step-4-of-7'
throw 'compose failed: postgres is not running'
`, 'utf8');
  const error = join(root, 'setup-error.txt');
  const harness = join(root, 'run.ps1');
  writeFileSync(harness, `param($Script, $Root, $ErrorFile)
& $Script -InstallRoot $Root -ErrorFile $ErrorFile -InstallerVersion '1.2.3-test'
exit $LASTEXITCODE
`);
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    harness, fixture, root, error]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(existsSync(error), result.stdout + result.stderr);
  assert.match(readFileSync(error, 'utf8'), /postgres is not running[\s\S]*Support report/);
  assert.equal(readdirSync(join(root, 'diagnostics')).filter(name => name.endsWith('.zip')).length, 1);
});

async function uninstallAndCheck(executable, log) {
  const removed = run(executable, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/LOG=${log}`]);
  // Inno runs a copied second-phase uninstaller; the launcher can exit before its log closes.
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && (!existsSync(log) || !readFileSync(log, 'utf8').includes('Log closed.'))) {
    await delay(100);
  }
  const output = existsSync(log) ? readFileSync(log, 'utf8') : removed.stdout + removed.stderr;
  assert.equal(removed.error, undefined, String(removed.error));
  assert.equal(removed.status, 0, output);
  assert.match(output, /Log closed\./, 'second-phase uninstaller did not finish');
  assert.match(output, /Uninstallation process succeeded\./);
  assert.doesNotMatch(output, /Runtime error|Could not call proc|raised an exception/);
}

test('Unix bootstrap entrypoints have LF shebangs, including extensionless commands', () => {
  for (const directory of ['managed-runtime/linux', 'managed-runtime/macos', 'pos-online/linux']) {
    const root = join(repo, 'deploy/retail-local', directory);
    for (const name of readdirSync(root)) {
      if (!/^(?:bms-[^.]+|postinstall[^.]*)$|\.(sh|command)$/.test(name)) continue;
      const source = readFileSync(join(root, name), 'utf8');
      assert.ok(source.startsWith('#!'), `${directory}/${name}: missing shebang`);
      assert.ok(!source.includes('\r'), `${directory}/${name}: CRLF breaks native launch`);
    }
  }
});

test('macOS renders omitted progress fields, retry, heartbeat, and completion', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = workspace(t);
  const events = [
    { phase: 'connect', component: 'desktop', percent: 0 },
    { phase: 'download', component: 'desktop', percent: 50, componentCompletedBytes: 1048576, componentTotalBytes: 2097152, heartbeat: true },
    { phase: 'retry', component: 'desktop', percent: 50, retryAfterSeconds: 2 },
    { phase: 'verify', component: 'desktop', percent: 100 },
    { phase: 'cached', component: 'desktop', percent: 100 },
    { phase: 'staged', percent: 100 },
  ].map(event => `BMS_PROGRESS ${JSON.stringify(event)}`).join('\n') + '\n';
  const controller = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const renderer = controller.match(/render_stage_output\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(renderer, 'production controller renderer missing');
  const pos = read('deploy/retail-local/managed-runtime/macos/bms-pos-online-setup.command');
  const posLoop = pos.match(/\| (while IFS= read -r line; do[\s\S]*?\n  done)/)?.[1];
  assert.ok(posLoop, 'production POS renderer missing');
  for (const [name, script] of [
    ['server', `${renderer}\nrender_stage_output "$1"`],
    ['pos', `stage_output=$1\n${posLoop}`],
  ]) {
    const output = join(root, `${name}.jsonl`);
    const result = run('/bin/bash', ['-c', `set -euo pipefail\n${script}`, 'test', output], { input: events });
    assert.equal(result.status, 0, `${name}: ${result.stderr}\n${result.stdout}`);
    assert.match(result.stdout, /1\/2 MiB/);
    assert.match(result.stdout, /100%/);
    assert.match(result.stdout, /2s/);
    assert.ok(!/Could not extract|syntax error|No value/.test(result.stdout));
    assert.equal(readFileSync(output, 'utf8'), events, 'lost stage result evidence');
  }
});

for (const scenario of ['success', 'offline', 'signature', 'download', 'child-failure', 'cancel']) {
  test(`Windows POS executes setup and reports ${scenario} truthfully`, {
    skip: process.platform !== 'win32',
  }, t => {
    const root = workspace(t);
    const bootstrap = join(root, 'bootstrap');
    mkdirSync(bootstrap);
    const agent = join(bootstrap, 'agent.ps1');
    writeFileSync(agent, `
if ($args[0] -eq 'verify-release') {
  if ($env:BMS_TEST_SCENARIO -eq 'signature') { $global:LASTEXITCODE=42; 'invalid signature'; return }
  $global:LASTEXITCODE=0; '{"releaseVersion":"1.0.0-test"}'; return
}
$release=Join-Path $env:LOCALAPPDATA 'BMS\\POSBootstrap\\releases\\1.0.0-test'
New-Item -ItemType Directory -Force $release | Out-Null
[IO.File]::WriteAllText((Join-Path $release 'desktop.artifact.part'), 'partial')
if ($env:BMS_TEST_SCENARIO -eq 'download') { $global:LASTEXITCODE=43; 'download interrupted'; return }
[IO.File]::WriteAllText((Join-Path $release 'desktop.artifact'), 'verified executable fixture')
'BMS_PROGRESS {"phase":"staged","percent":100,"completedBytes":27,"totalBytes":27}'
$global:LASTEXITCODE=0
`);
    const keyring = join(bootstrap, 'keys.json');
    writeFileSync(keyring, '{}');
    const harness = join(root, 'harness.ps1');
    writeFileSync(harness, `
param($Script, $Agent, $Keyring, $ErrorFile)
$ErrorActionPreference='Stop'
function Invoke-WebRequest {
  param($Uri, $OutFile, [switch]$UseBasicParsing, [int]$TimeoutSec)
  if ($TimeoutSec -le 0 -or $TimeoutSec -gt 60) { throw 'manifest timeout missing' }
  if ($env:BMS_TEST_SCENARIO -eq 'offline') { throw 'network unavailable' }
  [IO.File]::WriteAllText($OutFile, 'signed envelope fixture')
}
function Start-Process {
  param($FilePath, [switch]$Wait, [switch]$PassThru)
  if (-not (Test-Path -LiteralPath $FilePath)) { throw 'verified installer missing' }
  [IO.File]::WriteAllText((Join-Path $env:LOCALAPPDATA 'launched'), 'yes')
  $code=0
  if ($env:BMS_TEST_SCENARIO -eq 'child-failure') { $code=23 }
  if ($env:BMS_TEST_SCENARIO -eq 'cancel') { $code=1602 }
  return [pscustomobject]@{ExitCode=$code}
}
& $Script -ManifestUri 'https://release.example.invalid/release.json' -PlatformTarget windows-11-x64 -AgentPath $Agent -KeyringPath $Keyring -ErrorFile $ErrorFile
exit $LASTEXITCODE
`);
    const errorFile = join(root, 'error.txt');
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness,
      join(repo, 'deploy/retail-local/pos-online/windows/install-pos-online.ps1'), agent, keyring, errorFile], {
      env: { ...process.env, LOCALAPPDATA: root, BMS_TEST_SCENARIO: scenario },
    });
    assert.equal(result.error, undefined, String(result.error));
    const success = scenario === 'success';
    assert.equal(result.status === 0, success, result.stdout + result.stderr);
    assert.equal(result.stdout.includes('BMS POS+ installation completed.'), success);
    assert.equal(existsSync(join(root, 'launched')), ['success', 'child-failure', 'cancel'].includes(scenario));
    if (!success) {
      assert.match(readFileSync(errorFile, 'utf8'), /Support report .*\.zip/, 'missing diagnostic report path');
      assert.equal(readdirSync(join(root, 'BMS/POSBootstrap/diagnostics')).filter(name => name.endsWith('.zip')).length, 1);
    } else {
      assert.equal(existsSync(join(root, 'BMS/POSBootstrap/diagnostics')), false);
    }
    if (scenario === 'download') assert.ok(existsSync(join(root, 'BMS/POSBootstrap/releases/1.0.0-test/desktop.artifact.part')));
  });
}

for (const product of ['pos', 'server']) {
test(`compiled Windows ${product} EXE fails when its child setup fails or is cancelled`, {
  skip: process.platform !== 'win32' || !process.env.CI || !process.env.BMS_INNO_COMPILER,
}, async t => {
  const root = workspace(t);
  const bundle = join(root, 'bundle');
  mkdirSync(bundle);
  writeFileSync(join(bundle, 'bms-runtime-agent.exe'), 'packaging fixture');
  writeFileSync(join(bundle, 'trusted-release-keys.json'), '{}');
  copyFileSync(join(repo, 'deploy/retail-local/managed-runtime/windows/setup-diagnostics.ps1'), join(bundle, 'setup-diagnostics.ps1'));
  const iss = product === 'pos'
    ? 'deploy/retail-local/pos-online/windows/BMSPOSOnline.iss'
    : 'deploy/retail-local/managed-runtime/windows/BMSRetailLocal.iss';
  if (product === 'server') {
    for (const match of read(iss).matchAll(/Source: "\{#BuildRoot\}\\([^"]+)"/g)) {
      const path = resolve(bundle, ...match[1].split('\\'));
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, 'packaging fixture');
    }
    writeFileSync(join(bundle, 'uninstall-managed-runtime.ps1'), 'exit 0');
  }
  writeFileSync(join(bundle, product === 'pos' ? 'install-pos-online.ps1' : 'run-managed-runtime.ps1'), `
param($ManifestUri, $PlatformTarget, $AgentPath, $KeyringPath, $ErrorFile, $InstallScript, $LogFile, $InstallerVersion)
[IO.File]::WriteAllText($ErrorFile, 'Child setup was executed ' + [char]0x0E17 + [char]0x0E14 + [char]0x0E2A + [char]0x0E2D + [char]0x0E1A, [Text.UTF8Encoding]::new($false))
exit ([int]([Uri]$ManifestUri).AbsolutePath.Trim('/'))
`);
  for (const code of product === 'server' ? [0, 23, 1602, 3010] : [0, 23, 1602]) {
    const name = `probe-${code}`;
    const compiled = run(process.env.BMS_INNO_COMPILER, [
      `/DBuildRoot=${bundle}`, `/DOutputRoot=${root}`, '/DProductVersion=0.0.0-ci',
      `/DManifestUri=https://example.invalid/${code}`, '/DPlatformTarget=windows-11-x64',
      `/DArtifactBaseFilename=${name}`, resolve(repo, iss),
    ]);
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
    const log = join(root, `${name}.log`);
    const installed = join(root, `installed-${code}`);
    try {
      const result = run(join(root, `${name}.exe`), ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', `/DIR=${installed}`, `/LOG=${log}`]);
      assert.equal(result.error, undefined, String(result.error));
      assert.equal(result.status === 0, code === 0 || code === 3010, readFileSync(log, 'utf8'));
      if (code === 23 || code === 1602) {
        const output = readFileSync(log, 'utf8');
        assert.match(output, /Child setup was executed/);
        assert.ok(output.includes('\u0e17\u0e14\u0e2a\u0e2d\u0e1a'), 'Inno must preserve Thai error text');
        assert.doesNotMatch(output, /Runtime error|raised an exception/);
      }
    } finally {
      const uninstaller = join(installed, 'unins000.exe');
      if (existsSync(uninstaller)) await uninstallAndCheck(uninstaller, join(root, `uninstall-${code}.log`));
    }
  }
});
}

test('compiled Windows uninstaller executes its production progress callback', {
  skip: process.platform !== 'win32' || !process.env.BMS_INNO_COMPILER,
}, async t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/BMSRetailLocal.iss');
  const callback = source.match(/procedure CurUninstallStepChanged[\s\S]*?\r?\nend;/)?.[0];
  assert.ok(callback);
  const script = join(root, 'uninstall-probe.iss');
  const installed = join(root, 'installed');
  writeFileSync(join(root, 'payload.txt'), 'disposable test payload');
  writeFileSync(script, `
[Setup]
AppId=BMS-Uninstall-Callback-Test
AppName=BMS Uninstall Callback Test
AppVersion=0.0.0-test
DefaultDirName=${installed}
PrivilegesRequired=lowest
Uninstallable=yes
CreateUninstallRegKey=no
DisableProgramGroupPage=yes
OutputDir=${root}
OutputBaseFilename=uninstall-probe
[Files]
Source: "${join(root, 'payload.txt')}"; DestDir: "{app}"
[Code]
${callback}
`);
  const compiled = run(process.env.BMS_INNO_COMPILER, [script]);
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const setup = run(join(root, 'uninstall-probe.exe'), ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-']);
  assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  const log = join(root, 'uninstall.log');
  await uninstallAndCheck(join(installed, 'unins000.exe'), log);
  assert.equal(existsSync(join(installed, 'payload.txt')), false, 'uninstaller did not remove test payload');
});

test('Windows uninstall completes on a partial installation and preserves data', {
  skip: process.platform !== 'win32' || !process.env.CI,
}, t => {
  const root = workspace(t);
  const state = join(root, 'shop');
  mkdirSync(state);
  writeFileSync(join(state, 'data-sentinel'), 'keep shop data');
  writeFileSync(join(state, '.env'), 'keep secrets');
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    join(repo, 'deploy/retail-local/managed-runtime/windows/uninstall-managed-runtime.ps1'),
    '-InstallRoot', state, '-LogFile', join(root, 'uninstall.log')], { timeout: 30000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(join(state, 'data-sentinel'), 'utf8'), 'keep shop data');
  assert.equal(readFileSync(join(state, '.env'), 'utf8'), 'keep secrets');
});

test('Windows first-install accepts reboot-required DISM and recognizes UTF-16 WSL names', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const enableFeatures = source.match(/if \(\$preflight.requiresReboot\) \{\r?\n([\s\S]+?)  \$resumePath/)?.[1];
  const wsl = source.match(/function Invoke-WslCommand\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(enableFeatures && wsl);
  const script = join(root, 'features.ps1');
  // The source contains Thai messages, so Windows PowerShell 5.1 needs a BOM.
  writeFileSync(script, '\uFEFF' + `
$ErrorActionPreference='Stop'
function dism.exe { $global:LASTEXITCODE=[int]$env:BMS_DISM_RESULT }
${enableFeatures}
${wsl}
function wsl.exe {
  [string]::Join([char]0, [char[]]'BMSRuntime') + [char]0
  $global:LASTEXITCODE=0
}
$result=Invoke-WslCommand -Arguments @('--list', '--quiet') -Quiet
if ($result.ExitCode -ne 0 -or $result.Output.Count -ne 1 -or $result.Output[0] -cne 'BMSRuntime') {
  throw 'Existing WSL distribution was not recognized'
}
exit 0
`);
  for (const code of [0, 3010, 5]) {
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      env: { ...process.env, BMS_DISM_RESULT: String(code) },
    });
    assert.equal(result.status === 0, code !== 5, result.stdout + result.stderr);
  }
});

test('macOS uninstall bounds a stuck VM stop and preserves shop data', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const timeout = source.match(/run_with_timeout\(\) \{[\s\S]*?\n\}/)?.[0];
  const uninstall = source.match(/uninstall_runtime\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(timeout && uninstall);
  mkdirSync(join(root, 'vm/instance'), { recursive: true });
  writeFileSync(join(root, 'data-sentinel'), 'keep shop data');
  writeFileSync(join(root, '.env'), 'keep secrets');
  writeFileSync(join(root, 'launch.plist'), 'fixture');
  writeFileSync(join(root, 'limactl'), '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
  const result = run('/bin/bash', ['-c', `set -euo pipefail
STATE_ROOT=$1; LIMA_HOME="$1/vm"; INSTANCE=instance; LIMACTL="$1/limactl"
RECEIPT="$1/no-receipt"; INSTALL_MODE=online; AGENT="$1/missing-agent"
LAUNCH_AGENT="$1/launch.plist"; LAUNCH_LABEL=fixture; LICENSE_UI_AGENT="$1/license-ui.plist"
package_type() { printf server; }
die() { echo "$*" >&2; exit 1; }
note() { echo "$*"; }
uninstall_step() { echo "$*"; }
launchctl() { return 0; }
${timeout}
${uninstall}
uninstall_runtime
`, 'test', root], { timeout: 20000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(existsSync(join(root, 'launch.plist')), false);
  assert.equal(readFileSync(join(root, 'data-sentinel'), 'utf8'), 'keep shop data');
  assert.equal(readFileSync(join(root, '.env'), 'utf8'), 'keep secrets');
  assert.ok(existsSync(join(root, 'vm/instance')));
});

test('Windows atomic metadata replaces torn pending files and preserves the old file on failure', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const writer = source.match(/function Write-Utf8NoBom\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(writer);
  const harness = join(root, 'atomic.ps1');
  writeFileSync(harness, `param($Root)
$ErrorActionPreference='Stop'
${writer}
$path=Join-Path $Root 'installation.json'
[IO.File]::WriteAllText("$path.pending", 'torn')
Write-Utf8NoBom $path 'original'
$locked=[IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
$failed=$false
try { Write-Utf8NoBom $path 'new-value' } catch { $failed=$true } finally { $locked.Dispose() }
if (-not $failed -or [IO.File]::ReadAllText($path) -ne 'original') { throw 'Previous receipt was lost' }
Write-Utf8NoBom $path 'new-value'
if ([IO.File]::ReadAllText($path) -ne 'new-value' -or (Test-Path "$path.pending")) { throw 'Retry failed' }
`);
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness, root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('Windows retries unregistered WSL imports without deleting an orphaned disk', {
  skip: skipPortablePowerShell,
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const block = source.match(/\$installedDistroResult = Invoke-WslCommand[\s\S]*?(?=Start-ManagedRuntime)/)?.[0];
  assert.ok(block);
  mkdirSync(join(root, 'wsl'));
  writeFileSync(join(root, 'wsl/ext4.vhdx'), 'preserve orphaned disk');
  const harness = join(root, 'import.ps1');
  writeFileSync(harness, '\uFEFF' + `param($InstallRoot)
$ErrorActionPreference='Stop'
$distroName='BMSRuntime'; $runtime=@{path='verified-runtime.artifact'}
function Invoke-WslCommand {
  param($Arguments, [switch]$Quiet)
  if ($Arguments[0] -eq '--list') { return @{ExitCode=0; Output=@()} }
  [IO.File]::WriteAllText((Join-Path $Arguments[2] 'partial.vhdx'), 'partial import')
  return @{ExitCode=1; Output=@('simulated interruption')}
}
foreach ($attempt in 1..2) {
  try { & { ${block} }; throw 'Expected import failure' }
  catch { if ($_.Exception.Message -notmatch 'simulated interruption') { throw } }
}
if (@(Get-ChildItem $InstallRoot -Directory -Filter 'wsl-import-*').Count -ne 2) { throw 'Retry reused a partial import directory' }
`);
  const result = run(windowsPowerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness, root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(join(root, 'wsl/ext4.vhdx'), 'utf8'), 'preserve orphaned disk');
});

test('Linux repeat setup recognizes a completed shop without provisioning it again', {
  skip: process.platform !== 'linux',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/linux/install-managed-runtime.sh');
  const block = source.match(/agent_source="\$bundle_root\/bms-runtime-agent"\r?\n[\s\S]*?\nfi/)?.[0];
  assert.ok(block);
  const receipt = JSON.stringify({version: '1.0.0', tenantId: 'shop', posDeviceId: 'register'});
  writeFileSync(join(root, 'installation.json'), receipt);
  const result = run('/bin/bash', ['-c', `set -euo pipefail
RUNTIME_ROOT=$1
bundle_root=$1; BOOTSTRAP_ROOT="$1/bootstrap"; SERVICE_NAME=bms-retail-local.service
localctl_source="$1/bms-localctl"; transaction_source="$1/bms-update-transaction"
die() { echo "$*" >&2; exit 1; }
install() { echo "install:$*"; }
systemctl() { echo "service:$*"; }
bms-localctl() { echo "health:$*"; }
${block}
echo 'must-not-reprovision'
`, 'test', root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /health:doctor/);
  assert.match(result.stdout, /install:.*bms-localctl/);
  assert.match(result.stdout, /install:.*bms-update-transaction/);
  assert.match(result.stdout, /install:.*bms-retail-local.service/);
  assert.match(result.stdout, /install:.*bms-runtime-agent/);
  assert.match(result.stdout, /service:daemon-reload[\s\S]*service:enable --now docker.service[\s\S]*service:enable --now bms-retail-local.service/);
  assert.doesNotMatch(result.stdout, /must-not-reprovision/);
  assert.equal(readFileSync(join(root, 'installation.json'), 'utf8'), receipt);
});

for (const existingReceipt of [false, true]) {
test(`macOS server-only setup completes with real POS skip helpers (receipt=${existingReceipt})`, {
  skip: process.platform === 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const functions = ['setup_runtime', 'install_pos_desktop', 'launch_pos_desktop'].map(name => {
    const fn = source.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
    assert.ok(fn, name);
    return fn;
  }).join('\n');
  if (existingReceipt) writeFileSync(join(root, 'installation.json'), '{}');
  const result = run('/bin/bash', ['-c', `set -euo pipefail
STATE_ROOT=$1; RECEIPT="$1/installation.json"; BOOTSTRAP_ROOT=$1
INSTALL_MODE=online; AGENT=true; LIMACTL=true; INSTANCE=fixture; WEB_PORT=3100
BMS_RETAIL_LOCAL_TEST_MODE=0
package_type() { echo server; }
for name in require_bootstrap require_matching_mac_architecture activate_license \\
  stage_signed_release extract_runtime require_installed_payload render_lima_config \\
  start_setup_vm install_release provision_shop wait_for_http record_license_evidence \\
  ensure_runtime install_license_ui_agent; do
  eval "$name() { :; }"
done
artifact_path() { echo unexpected-desktop-artifact >&2; exit 91; }
open() { echo unexpected-desktop-launch >&2; exit 92; }
die() { echo "$*" >&2; exit 93; }
guest() { echo "guest:$*"; }
wait_for_guest_doctor() { echo checked-health; }
write_receipt() { printf '{}' >"$RECEIPT"; echo wrote-receipt; }
install_launch_agent() { echo installed-launch-agent; }
step() { echo "step:$1"; }
note() { echo "$*"; }
${functions}
setup_runtime
echo setup-returned-success
`, 'test', root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /checked-health[\s\S]*setup-returned-success/);
  assert.doesNotMatch(result.stdout + result.stderr, /unexpected-desktop/);
  assert.equal(readFileSync(join(root, 'installation.json'), 'utf8'), '{}');
  if (existingReceipt) {
    assert.match(result.stdout, /Installed and ready/);
    assert.doesNotMatch(result.stdout, /wrote-receipt/);
  } else {
    assert.match(result.stdout, /checked-health[\s\S]*wrote-receipt[\s\S]*installed-launch-agent[\s\S]*step:7/);
  }
});
}

test('macOS offline setup skips online POS installation successfully', {
  skip: process.platform === 'win32',
}, () => {
  const fn = read('deploy/retail-local/managed-runtime/macos/bms-retail-local')
    .match(/install_pos_desktop\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(fn);
  const result = run('/bin/bash', ['-c', `set -euo pipefail
INSTALL_MODE=offline
package_type() { echo server-pos; }
artifact_path() { echo unexpected-desktop-artifact >&2; exit 91; }
${fn}
install_pos_desktop
echo offline-setup-continues
`]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout.trim(), 'offline-setup-continues');
});

test('macOS resumes the final launch step after a receipt has already been written', {
  skip: process.platform === 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const setup = source.match(/setup_runtime\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(setup);
  writeFileSync(join(root, 'installation.json'), '{}');
  const result = run('/bin/bash', ['-c', `set -euo pipefail
RECEIPT="$1/installation.json"
require_bootstrap() { :; }
ensure_runtime() { echo resumed-runtime; }
wait_for_guest_doctor() { echo checked-health; }
guest() { return 0; }
provision_shop() { echo reused-checkpoint; }
launch_pos_desktop() { echo opened-pos; }
note() { :; }
${setup}
setup_runtime
`, 'test', root]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /resumed-runtime[\s\S]*checked-health[\s\S]*reused-checkpoint[\s\S]*opened-pos/);
});

test('macOS app entrypoint runs setup recovery even when a receipt exists', {
  skip: process.platform === 'win32',
}, t => {
  const root = workspace(t);
  mkdirSync(join(root, 'Library/Application Support/BMS/RetailLocal'), { recursive: true });
  writeFileSync(join(root, 'Library/Application Support/BMS/RetailLocal/installation.json'), '{}');
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local-setup.command')
    .replaceAll('/usr/local/bin/bms-retail-local', 'fixture_control');
  for (const status of [0, 1]) {
    const result = run('/bin/bash', ['-c', `
clear() { :; }
fixture_control() { echo "control:$*"; return ${status}; }
open() { echo "open:$*"; }
${source}`, 'test'], { env: { ...process.env, HOME: root }, input: '\n' });
    assert.equal(result.status, status, result.stdout + result.stderr);
    assert.match(result.stdout, /control:setup/);
    if (status) assert.doesNotMatch(result.stdout, /open:http/);
    else assert.match(result.stdout, /open:http/);
  }
});

test('Windows receipt recovery restores startup before repair and refuses a missing runtime', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/install-managed-runtime.ps1');
  const startup = source.match(/function Start-ManagedRuntime \{[\s\S]*?\r?\n\}/)?.[0];
  const recovery = source.match(/if \(Test-Path -LiteralPath \$installationReceipt -PathType Leaf\) \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(startup && recovery);
  writeFileSync(join(root, 'installation.json'), '{}');
  writeFileSync(join(root, 'update.ps1'), `param($ManifestUri, $InstallRoot, [switch]$ConfirmUpdate, [switch]$RepairSameVersion)
if (-not $ConfirmUpdate -or -not $RepairSameVersion) { throw 'missing repair flags' }
Write-Host 'repair-called'
`);
  const harness = join(root, 'resume.ps1');
  writeFileSync(harness, '\uFEFF' + `param($Root, $Scenario)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$InstallRoot=$Root; $installationReceipt=Join-Path $Root 'installation.json'
$installedUpdateScript=Join-Path $Root 'update.ps1'; $ManifestUri='https://example.invalid/release'
$distroName='BMSRuntime'; $ResumeConfig='resume.json'
function Invoke-WslCommand {
  param($Arguments, [switch]$Quiet)
  if ($Arguments[0] -eq '--list') { return @{ExitCode=0; Output=@($(if ($Scenario -eq 'present') { 'BMSRuntime' }))} }
  Write-Host 'engine-ready'; return @{ExitCode=0; Output=@()}
}
function New-ScheduledTaskAction { param($Execute, $Argument); return 'action' }
function New-ScheduledTaskTrigger { param([switch]$AtStartup, [switch]$AtLogOn); return 'trigger' }
function New-ScheduledTaskPrincipal { param($UserId, $LogonType, $RunLevel); return 'principal' }
function New-ScheduledTaskSettingsSet { param($ExecutionTimeLimit, $RestartCount, $RestartInterval); return 'settings' }
function Register-ScheduledTask { param($TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force); Write-Host "registered:$TaskName" }
function Start-ScheduledTask { param($TaskName); Write-Host "started:$TaskName" }
function Unregister-ScheduledTask { param($TaskName, $Confirm, $ErrorAction); Write-Host "removed:$TaskName" }
function Register-LicenseUIBridge { Write-Host 'license-bridge-registered' }
function Show-SetupCompletion { Write-Host 'setup-complete' }
${startup}
${recovery}
throw 'fell through to first install'
`);
  for (const scenario of ['present', 'missing']) {
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness, root, scenario]);
    assert.equal(result.status === 0, scenario === 'present', result.stdout + result.stderr);
    if (scenario === 'present') assert.match(result.stdout, /registered:BMS Retail Local Runtime[\s\S]*started:BMS Retail Local Runtime[\s\S]*engine-ready[\s\S]*repair-called[\s\S]*license-bridge-registered[\s\S]*removed:BMS Retail Local Setup Resume/);
    else assert.doesNotMatch(result.stdout, /registered:|repair-called/);
  }
});

test('Windows same-version repair verifies and reinstalls POS without a server update', {
  skip: process.platform !== 'win32',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/windows/update-managed-runtime.ps1');
  const body = source.match(/\n(Assert-Administrator\r?\n[\s\S]*)/)?.[1];
  assert.ok(body.startsWith('Assert-Administrator'));
  const harness = join(root, 'repair.ps1');
  writeFileSync(harness, '\uFEFF' + `param($Root, $Scenario)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$InstallRoot=$Root; $bootstrapRoot=$Root; $hostReceipt=Join-Path $Root 'installation.json'
$agent=Join-Path $Root 'agent.ps1'; $keyring=Join-Path $Root 'keyring.json'
$distroName='fixture'; $runtimeData='/fixture'; $ManifestUri='https://example.invalid/release'
$CheckOnly=$Scenario -eq 'check'; $RepairSameVersion=$true; $ConfirmUpdate=$true
function Assert-Administrator {}
function Assert-HttpsUri($Value) {}
function Sync-HostReceipt {}
function Invoke-WebRequest { param($Uri, $OutFile, [switch]$UseBasicParsing, $TimeoutSec); [IO.File]::WriteAllText($OutFile, '{}') }
function Invoke-AgentJson($Arguments) {
  Write-Host ('agent:' + ($Arguments -join ' '))
  switch ($Arguments[0]) {
    'preflight' { return @{} }
    'check-update' {
      if ($Scenario -eq 'rejected') { throw 'manifest rejected' }
      return [pscustomobject]@{updateAvailable=($Scenario -eq 'newer'); releaseVersion='1.0.0'; components=@([pscustomobject]@{name='desktop';sizeBytes=1}); rollbackSafe=$true; channel='pilot'; schemaVersion='1'; createdAt='fixture'}
    }
    'stage-desktop' { return @{releaseDirectory=$Root} }
    'stage-release' { throw 'newer-update-path' }
    default { throw ('unexpected agent command: ' + $Arguments[0]) }
  }
}
function Invoke-Transaction($Arguments) { Write-Host ('transaction:' + ($Arguments -join ' ')) }
function Get-ArtifactPath($Release, $Name) { return @{path=(Join-Path $Root 'desktop.artifact')} }
function Start-Process {
  param($FilePath, $ArgumentList, $WindowStyle, [switch]$Wait, [switch]$PassThru)
  Write-Host 'desktop-installed'
  return @{ExitCode=$(if ($Scenario -eq 'desktop-failed') { 7 } else { 0 })}
}
${body}
`);
  writeFileSync(join(root, 'installation.json'), JSON.stringify({version: '1.0.0', platformTarget: 'windows-11-x64'}));
  writeFileSync(join(root, 'agent.ps1'), '$global:LASTEXITCODE=0\n');
  for (const file of ['keyring.json', 'bms-localctl', 'bms-update-transaction', 'bms-wsl-keepalive', 'desktop.artifact']) {
    writeFileSync(join(root, file), 'fixture');
  }
  mkdirSync(join(root, 'releases/1.0.0'), { recursive: true });
  writeFileSync(join(root, 'releases/1.0.0/desktop.artifact'), 'rollback');
  const receipt = readFileSync(join(root, 'installation.json'), 'utf8');
  for (const scenario of ['repair', 'check', 'desktop-failed', 'rejected', 'newer']) {
    const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness, root, scenario]);
    assert.equal(result.status === 0, ['repair', 'check'].includes(scenario), result.stdout + result.stderr);
    if (scenario === 'repair' || scenario === 'desktop-failed') {
      assert.match(result.stdout, /agent:check-update[\s\S]*transaction:prepare[\s\S]*agent:stage-desktop[\s\S]*desktop-installed/);
      assert.doesNotMatch(result.stdout, /stage-release|transaction:begin|transaction:commit/);
    }
    if (scenario === 'check' || scenario === 'rejected') assert.doesNotMatch(result.stdout, /transaction:|stage-desktop|desktop-installed/);
    if (scenario === 'newer') assert.match(result.stderr, /newer-update-path/);
    assert.equal(readFileSync(join(root, 'installation.json'), 'utf8'), receipt);
  }
});

test('macOS does not use null or plutil diagnostics as a recovered device token', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = workspace(t);
  const source = read('deploy/retail-local/managed-runtime/macos/bms-retail-local');
  const assignment = source.match(/    PROVISION_DEVICE_TOKEN=\$\([^\n]+\n    \[\[ \$PROVISION_DEVICE_TOKEN[^\n]+/)?.[0];
  assert.ok(assignment);
  for (const value of [{}, {deviceToken: null}, {deviceToken: 'pos_verified'}]) {
    const path = join(root, 'checkpoint.json');
    writeFileSync(path, JSON.stringify(value));
    const result = run('/bin/bash', ['-c', `set -euo pipefail\ncheckpoint_file=$1\n${assignment}\nprintf '%s' "$PROVISION_DEVICE_TOKEN"`, 'test', path]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, value.deviceToken || '');
  }
});
