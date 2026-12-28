# Deploy develop to the cloud server. Runs deploy.sh with the bash that ships with Git for Windows
# (a plain "bash" can start WSL, which has neither this machine's SSH key nor its Docker images).
param([switch]$Check, [switch]$Rollback, [switch]$History, [switch]$MigrationsDone, [switch]$StageMigrations, [switch]$CleanupSource, [switch]$Scheduler)
$ErrorActionPreference = 'Stop'
$gitRoot = Split-Path (Split-Path (Split-Path (git --exec-path)))
$bash = Join-Path $gitRoot 'bin\bash.exe'
if (-not (Test-Path $bash)) { throw "Git Bash not found: $bash" }
$options = @()
if ($Check) { $options += '--check' }
if ($Rollback) { $options += '--rollback' }
if ($History) { $options += '--history' }
if ($MigrationsDone) { $options += '--migrations-done' }
if ($StageMigrations) { $options += '--stage-migrations' }
if ($CleanupSource) { $options += '--cleanup-source' }
if ($Scheduler) { $options += '--scheduler' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
& $bash ((Join-Path $PSScriptRoot 'deploy.sh') -replace '\\', '/') @options
exit $LASTEXITCODE
