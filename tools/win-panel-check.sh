#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

WIN_HOST="${OWLGATE_WIN_HOST:-}"
DO_SHOTS=0
USE_CHANGED=0
CHANGED_BASE="origin/main"
LOCALE="zh-CN"
LOCALE_EXPLICIT=0
VIEWS=""
OUT_DIR=""

usage() {
  cat <<'EOF'
Usage: bash tools/win-panel-check.sh [options]

Packages the current working tree's Orca plugin files (without node_modules or .git)
to a unique %TEMP%\owlgate-panel-check-<ts> directory on Windows, runs:
  1. orca plugin validate .
  2. orca plugin check . --json (ok=true, superset of known + exported scenarios, zero issues/warnings)
  3. orca plugin test <smoke-dir> (using tools/orca-panel-smoke.mjs)
  4. (optional --shots) tools/panel-shots.ps1 -Mode scenario and copies PNGs + run.log back locally

Options:
  --shots                 Capture scenario PNGs via tools/panel-shots.ps1 and copy back
  --changed               Select only scenario views affected by changes vs --base (TurboSnap-style)
  --base <git-ref>        Base git ref for --changed (default: origin/main)
  --locale <zh-CN|en>     Locale for --shots (default: zh-CN; optional filter when used with --changed)
  --views <csv>           Comma-separated scenario names for --shots (mutually exclusive with --changed)
  --out <local-dir>       Local output directory for --shots artifacts (default: temp dir)
  --host <user@host>      Windows SSH target (default: OWLGATE_WIN_HOST, then local Git config owlgate.winHost)
  -h, --help              Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --shots)
      DO_SHOTS=1
      shift
      ;;
    --changed)
      USE_CHANGED=1
      shift
      ;;
    --base)
      [[ $# -ge 2 ]] || { echo "ERROR: --base requires an argument" >&2; exit 2; }
      CHANGED_BASE="$2"
      shift 2
      ;;
    --locale)
      [[ $# -ge 2 ]] || { echo "ERROR: --locale requires an argument" >&2; exit 2; }
      LOCALE="$2"
      LOCALE_EXPLICIT=1
      shift 2
      ;;
    --views)
      [[ $# -ge 2 ]] || { echo "ERROR: --views requires an argument" >&2; exit 2; }
      VIEWS="$2"
      shift 2
      ;;
    --out)
      [[ $# -ge 2 ]] || { echo "ERROR: --out requires an argument" >&2; exit 2; }
      OUT_DIR="$2"
      shift 2
      ;;
    --host)
      [[ $# -ge 2 && -n "${2:-}" ]] || { echo "ERROR: --host requires an argument" >&2; exit 2; }
      WIN_HOST="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$LOCALE" != "zh-CN" && "$LOCALE" != "en" ]]; then
  echo "ERROR: --locale must be 'zh-CN' or 'en' (got '${LOCALE}')" >&2
  exit 2
fi

if [[ -n "$VIEWS" && ! "$VIEWS" =~ ^[A-Za-z0-9_,.-]+$ ]]; then
  echo "ERROR: --views contains invalid characters: '${VIEWS}'" >&2
  exit 2
fi

if [[ -n "$VIEWS" && "$USE_CHANGED" -eq 1 ]]; then
  echo "ERROR: --views and --changed are mutually exclusive." >&2
  exit 2
fi

if [[ "$USE_CHANGED" -eq 1 && "$DO_SHOTS" -eq 1 ]]; then
  RESOLVE_LOCALE="all"
  if [[ "$LOCALE_EXPLICIT" -eq 1 ]]; then
    RESOLVE_LOCALE="$LOCALE"
  fi
  RESOLVED_JSON="$(node "${REPO_ROOT}/tools/resolve-changed-panel-views.mjs" --base "$CHANGED_BASE" --locale "$RESOLVE_LOCALE" --cwd "$REPO_ROOT")"
  RESOLVED_SKIP="$(node -e 'const j = JSON.parse(process.argv[1]); process.stdout.write(j.skip ? "1" : "0");' "$RESOLVED_JSON")"
  RESOLVED_VIEWS="$(node -e 'const j = JSON.parse(process.argv[1]); process.stdout.write((j.views || []).join(","));' "$RESOLVED_JSON")"
  RESOLVED_REASONS="$(node -e 'const j = JSON.parse(process.argv[1]); process.stdout.write((j.reasons || []).join("; "));' "$RESOLVED_JSON")"
  echo "[win-panel-check] --changed (${CHANGED_BASE}): ${RESOLVED_REASONS}"
  if [[ "$RESOLVED_SKIP" == "1" || -z "$RESOLVED_VIEWS" ]]; then
    echo "[win-panel-check] No impacted panel scenarios to capture; skipping --shots."
    echo "[win-panel-check] SHOTS_STATUS=skipped"
    DO_SHOTS=0
  else
    VIEWS="$RESOLVED_VIEWS"
    echo "[win-panel-check] Targeted scenario views: ${VIEWS}"
  fi
fi

if [[ "$DO_SHOTS" -eq 1 && -z "$VIEWS" && "$LOCALE" == "en" ]]; then
  VIEWS="timeline_worktree_en,timeline_worktree_empty_en,timeline_project_en,timeline_host_en,settings_policy_en,settings_system_en"
fi

assert_out_dir_empty() {
  local dir="$1"
  if [[ -L "$dir" && ! -e "$dir" ]]; then
    echo "ERROR: --out path is a broken symlink: ${dir}" >&2
    return 2
  fi
  if [[ -e "$dir" && ! -d "$dir" ]]; then
    echo "ERROR: --out path exists and is not a directory: ${dir}" >&2
    return 2
  fi
  if [[ -d "$dir" ]]; then
    local entries
    entries="$(node -e '
      const fs = require("node:fs");
      const resolved = fs.realpathSync(process.argv[1]);
      process.stdout.write(String(fs.readdirSync(resolved).length));
    ' "$dir")"
    if [[ "$entries" != "0" ]]; then
      echo "ERROR: --out directory is not empty: ${dir}. Pass a new or empty directory to preserve existing artifacts." >&2
      return 2
    fi
  fi
}

if [[ "$DO_SHOTS" -eq 1 ]]; then
  if [[ -z "$OUT_DIR" ]]; then
    OUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/owlgate-win-shots-XXXXXX")"
  else
    assert_out_dir_empty "$OUT_DIR" || exit $?
  fi
fi

if [[ -z "$WIN_HOST" ]]; then
  WIN_HOST="$(git -C "$REPO_ROOT" config --local --get owlgate.winHost 2>/dev/null || true)"
fi
if [[ -z "$WIN_HOST" || "$WIN_HOST" == -* || "$WIN_HOST" =~ [[:space:]] ]]; then
  echo "ERROR: Set a Windows SSH target with --host, OWLGATE_WIN_HOST or git config --local owlgate.winHost." >&2
  exit 2
fi

REQUIRED_PATHS=(
  "orca-plugin.json"
  "package.json"
  "assets"
  "bin/owlgate-worker.bundle.mjs"
  "src/apps/plugin"
  "src/apps/shared"
  "src/kernel"
  "src/ports"
  "tools/orca-panel-smoke.mjs"
  "tools/orca-smoke-assert.mjs"
)
if [[ "$DO_SHOTS" -eq 1 ]]; then
  REQUIRED_PATHS+=("tools/panel-shots.ps1")
fi

for rel in "${REQUIRED_PATHS[@]}"; do
  if [[ ! -e "${REPO_ROOT}/${rel}" ]]; then
    echo "ERROR: Required path missing in working tree: ${rel}" >&2
    if [[ "$rel" == "bin/owlgate-worker.bundle.mjs" ]]; then
      echo "Hint: Run 'pnpm run build' before running win-panel-check.sh." >&2
    fi
    exit 1
  fi
done

PACKAGE_PATHS=("${REQUIRED_PATHS[@]}")
for opt in "LICENSE" "README.md" "README.zh-CN.md" "tools/panel-shots.ps1"; do
  if [[ -e "${REPO_ROOT}/${opt}" ]]; then
    found=0
    for existing in "${PACKAGE_PATHS[@]}"; do
      if [[ "$existing" == "$opt" ]]; then
        found=1
        break
      fi
    done
    if [[ "$found" -eq 0 ]]; then
      PACKAGE_PATHS+=("$opt")
    fi
  fi
done

SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=15)

encode_pwsh_b64() {
  node -e 'process.stdout.write(Buffer.from(process.argv[1], "utf16le").toString("base64"))' "$1"
}

ps_quote() {
  printf "'%s'" "${1//\'/\'\'}"
}

LOCAL_ARCHIVE="$(mktemp "${TMPDIR:-/tmp}/owlgate-panel-check-XXXXXX.tar.gz")"
LOCAL_PS1="$(mktemp "${TMPDIR:-/tmp}/owlgate-panel-check-XXXXXX.ps1")"
LOCAL_SHOTS_TAR="$(mktemp "${TMPDIR:-/tmp}/owlgate-panel-shots-XXXXXX.tar.gz")"
LOCAL_SHOTS_EXTRACT=""
LOCAL_OVERLAY=""
LOCAL_REMOTE_LOG="$(mktemp "${TMPDIR:-/tmp}/owlgate-panel-remote-XXXXXX.log")"
REMOTE_STAGE=""
REMOTE_ARCHIVE=""
REMOTE_SCRIPT=""

cleanup() {
  local rc=$?
  rm -f "$LOCAL_ARCHIVE" "$LOCAL_PS1" "$LOCAL_SHOTS_TAR" "$LOCAL_REMOTE_LOG" 2>/dev/null || true
  if [[ -n "$LOCAL_OVERLAY" ]]; then
    rm -rf "$LOCAL_OVERLAY" 2>/dev/null || true
  fi
  if [[ -n "$LOCAL_SHOTS_EXTRACT" ]]; then
    rm -rf "$LOCAL_SHOTS_EXTRACT" 2>/dev/null || true
  fi
  if [[ -n "$REMOTE_STAGE" ]]; then
    local cleanup_ps cleanup_enc
    cleanup_ps="foreach (\$p in @($(ps_quote "$REMOTE_STAGE"), $(ps_quote "$REMOTE_ARCHIVE"), $(ps_quote "$REMOTE_SCRIPT"))) { if (\$p -and (Test-Path -LiteralPath \$p)) { Remove-Item -LiteralPath \$p -Recurse -Force -ErrorAction SilentlyContinue } }"
    cleanup_enc="$(encode_pwsh_b64 "$cleanup_ps")"
    ssh "${SSH_OPTS[@]}" "$WIN_HOST" "pwsh -NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${cleanup_enc}" >/dev/null 2>&1 || true
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

echo "[win-panel-check] Packaging working-tree plugin files from ${REPO_ROOT}..."
if [[ -f "${REPO_ROOT}/dist/owlgate-worker.mjs" ]]; then
  LOCAL_OVERLAY="$(mktemp -d "${TMPDIR:-/tmp}/owlgate-panel-overlay-XXXXXX")"
  mkdir -p "${LOCAL_OVERLAY}/bin"
  cp "${REPO_ROOT}/dist/owlgate-worker.mjs" "${LOCAL_OVERLAY}/bin/owlgate-worker.bundle.mjs"
  BASE_PACKAGE_PATHS=()
  for p in "${PACKAGE_PATHS[@]}"; do
    if [[ "$p" != "bin/owlgate-worker.bundle.mjs" ]]; then
      BASE_PACKAGE_PATHS+=("$p")
    fi
  done
  tar -czf "$LOCAL_ARCHIVE" \
    -C "$REPO_ROOT" \
    --exclude='node_modules' \
    --exclude='.git' \
    --exclude='.orca' \
    "${BASE_PACKAGE_PATHS[@]}" \
    -C "$LOCAL_OVERLAY" \
    "bin/owlgate-worker.bundle.mjs"
else
  tar -czf "$LOCAL_ARCHIVE" \
    -C "$REPO_ROOT" \
    --exclude='node_modules' \
    --exclude='.git' \
    --exclude='.orca' \
    "${PACKAGE_PATHS[@]}"
fi

echo "[win-panel-check] Probing %TEMP% on ${WIN_HOST}..."
PROBE_ENC="$(encode_pwsh_b64 '[System.IO.Path]::GetTempPath().TrimEnd([char]92)')"
REMOTE_TEMP="$(ssh "${SSH_OPTS[@]}" "$WIN_HOST" "pwsh -NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${PROBE_ENC}" | tr -d '\r\n')"
if [[ -z "$REMOTE_TEMP" || ! "$REMOTE_TEMP" =~ ^[A-Za-z]:\\ ]]; then
  echo "ERROR: Could not resolve Windows %TEMP% directory on ${WIN_HOST} (got '${REMOTE_TEMP}')" >&2
  exit 1
fi

RUN_ID="owlgate-panel-check-$(date -u +%Y%m%dT%H%M%SZ)-$$-${RANDOM}"
REMOTE_STAGE="${REMOTE_TEMP}\\${RUN_ID}"
REMOTE_ARCHIVE="${REMOTE_TEMP}\\${RUN_ID}.tar.gz"
REMOTE_SCRIPT="${REMOTE_TEMP}\\${RUN_ID}.ps1"
REMOTE_ARCHIVE_SCP="${REMOTE_ARCHIVE//\\//}"
REMOTE_SCRIPT_SCP="${REMOTE_SCRIPT//\\//}"
REMOTE_SHOTS_TAR_SCP="${REMOTE_STAGE//\\//}/shots.tar.gz"

cat > "$LOCAL_PS1" <<'PSEOF'
param(
  [Parameter(Mandatory = $true)][string]$StageDir,
  [Parameter(Mandatory = $true)][string]$ArchivePath,
  [switch]$DoShots,
  [string]$Locale = 'zh-CN',
  [string]$Views = ''
)

$ErrorActionPreference = 'Stop'
$pluginDir = Join-Path $StageDir 'plugin'
$smokeDir = Join-Path $StageDir 'smoke'
$shotsDir = Join-Path $StageDir 'shots'
$shotsTar = Join-Path $StageDir 'shots.tar.gz'
$keepStageForPull = $false
$shotsHadMissing = $false

try {
  New-Item -ItemType Directory -Force -Path $pluginDir | Out-Null
  & tar.exe -xzf $ArchivePath -C $pluginDir
  if ($LASTEXITCODE -ne 0) {
    throw "tar.exe failed extracting archive (exit $LASTEXITCODE)"
  }

  Push-Location $pluginDir
  try {
    Write-Host "[Windows] 1/3 orca plugin validate ."
    & orca plugin validate .
    if ($LASTEXITCODE -ne 0) {
      throw "orca plugin validate . failed (exit $LASTEXITCODE)"
    }

    Write-Host "[Windows] 2/3 orca plugin check . --json"
    $checkJsonPath = Join-Path $StageDir 'check-output.json'
    $checkErrPath = Join-Path $StageDir 'check-stderr.log'
    $checkRaw = (& orca plugin check . --json 2> $checkErrPath | Out-String)
    $checkExit = $LASTEXITCODE
    if ([string]::IsNullOrWhiteSpace($checkRaw) -and (Test-Path -LiteralPath $checkErrPath)) {
      $checkRaw = Get-Content -LiteralPath $checkErrPath -Raw
    }
    [System.IO.File]::WriteAllText($checkJsonPath, $checkRaw, [System.Text.UTF8Encoding]::new($false))

    $validatorScript = @'
const fs = require("node:fs");
const path = require("node:path");

const BASELINE_SCENARIOS = [
  "timeline_worktree",
  "timeline_worktree_en",
  "timeline_unconfirmed",
  "timeline_question",
  "timeline_unconfirmed_en",
  "timeline_question_en",
  "timeline_worktree_empty",
  "timeline_project",
  "timeline_project_en",
  "timeline_host",
  "timeline_host_en",
  "settings_policy",
  "settings_policy_en",
  "settings_system",
  "settings_system_en",
  "cli_missing",
  "offline",
  "delegation_active",
  "delegation_active_en",
];

function extractExportedScenarios(filePath) {
  const src = fs.readFileSync(filePath, "utf8");
  const idx = src.indexOf("defineCheck(");
  if (idx === -1) return [];
  const braceStart = src.indexOf("{", idx);
  if (braceStart === -1) return [];
  const keys = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = braceStart;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  let expectingKey = true;
  const isTopLevel = () => braceDepth === 1 && parenDepth === 0 && bracketDepth === 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i += 2; continue; }
      i++;
      continue;
    }
    if (inStr) {
      if (ch === "\\") { i += 2; continue; }
      if (ch === inStr) inStr = null;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") { inLineComment = true; i += 2; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i += 2; continue; }
    if (ch === '"' || ch === "'" || ch === "`") {
      if (isTopLevel() && expectingKey && ch !== "`") {
        let j = i + 1;
        let key = "";
        while (j < src.length && src[j] !== ch) {
          if (src[j] === "\\") { key += src[j + 1] ?? ""; j += 2; continue; }
          key += src[j];
          j++;
        }
        let k = j + 1;
        while (k < src.length && /\s/.test(src[k])) k++;
        if (src[k] === ":") {
          keys.push(key);
          expectingKey = false;
          i = k + 1;
          continue;
        }
      }
      inStr = ch;
      i++;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
      if (isTopLevel()) expectingKey = true;
      i++;
      continue;
    }
    if (ch === "}") {
      braceDepth--;
      if (braceDepth === 0) break;
      i++;
      continue;
    }
    if (ch === "(") { parenDepth++; i++; continue; }
    if (ch === ")") { parenDepth = Math.max(0, parenDepth - 1); i++; continue; }
    if (ch === "[") { bracketDepth++; i++; continue; }
    if (ch === "]") { bracketDepth = Math.max(0, bracketDepth - 1); i++; continue; }
    if (isTopLevel()) {
      if (ch === ",") {
        expectingKey = true;
        i++;
        continue;
      }
      if (expectingKey && /[A-Za-z_$]/.test(ch)) {
        const m = /^[A-Za-z0-9_$]+/.exec(src.slice(i));
        if (m) {
          let k = i + m[0].length;
          while (k < src.length && /\s/.test(src[k])) k++;
          if (src[k] === ":" || src[k] === "," || src[k] === "}") {
            keys.push(m[0]);
            expectingKey = false;
            i = src[k] === ":" ? k + 1 : k;
            continue;
          }
        }
      }
    }
    i++;
  }
  return keys;
}

const raw = fs.readFileSync(process.argv[2], "utf8").trim();
const checkFile = process.argv[3];
const exitCode = Number(process.argv[4]);
const jsonStart = raw.indexOf("{");
if (jsonStart === -1) {
  console.error("ERROR: orca plugin check did not emit JSON:\n" + raw);
  process.exit(1);
}
let parsed;
try {
  parsed = JSON.parse(raw.slice(jsonStart));
} catch (err) {
  console.error("ERROR: Failed to parse orca plugin check JSON:", err.message);
  console.error(raw);
  process.exit(1);
}

const panels = parsed?.result?.panels ?? parsed?.error?.details?.panels ?? [];
const rendered = panels.map((p) => p.scenario).filter(Boolean);
const exported = extractExportedScenarios(checkFile);
const required = [...new Set([...BASELINE_SCENARIOS, ...exported])];
const failures = [];

if (exitCode !== 0 || parsed.ok !== true) {
  failures.push(`orca plugin check exited ${exitCode} (ok=${String(parsed.ok)}): ${parsed?.error?.message ?? "check failed"}`);
}
if (panels.length === 0 && failures.length === 0) {
  failures.push("orca plugin check returned 0 rendered panel entries");
}
if (panels.length > 0) {
  for (const name of required) {
    if (!rendered.includes(name)) {
      failures.push(`missing expected scenario "${name}" in rendered output`);
    }
  }
}
for (const p of panels) {
  const label = p.scenario ?? p.panel ?? "unknown";
  const issues = Array.isArray(p.issues) ? p.issues : [];
  const errors = Array.isArray(p.errors) ? p.errors : [];
  const warnings = Array.isArray(p.warnings) ? p.warnings : [];
  if (issues.length > 0) {
    failures.push(`${label}: ${issues.length} issue(s): ${issues.map((x) => x.message ?? JSON.stringify(x)).join("; ")}`);
  }
  if (errors.length > 0) {
    failures.push(`${label}: ${errors.length} error(s): ${errors.map((x) => x.message ?? JSON.stringify(x)).join("; ")}`);
  }
  if (warnings.length > 0) {
    failures.push(`${label}: ${warnings.length} warning(s): ${warnings.join("; ")}`);
  }
}

if (failures.length > 0) {
  console.error("FAIL: orca plugin check validation failed:");
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`PASS: orca plugin check passed (${panels.length} scenarios rendered, ${exported.length} exported, 0 issues, 0 warnings).`);
'@

    $validatorPath = Join-Path $StageDir 'validate-check.cjs'
    [System.IO.File]::WriteAllText($validatorPath, $validatorScript, [System.Text.UTF8Encoding]::new($false))
    & node $validatorPath $checkJsonPath (Join-Path $pluginDir 'src\apps\plugin\panel.check.ts') "$checkExit"
    if ($LASTEXITCODE -ne 0) {
      throw "orca plugin check JSON validation failed"
    }

    Write-Host "[Windows] 3/3 orca plugin test (shared smoke test)"
    New-Item -ItemType Directory -Force -Path $smokeDir | Out-Null
    Copy-Item -LiteralPath (Join-Path $pluginDir 'orca-plugin.json') -Destination (Join-Path $smokeDir 'orca-plugin.json')
    Copy-Item -LiteralPath (Join-Path $pluginDir 'package.json') -Destination (Join-Path $smokeDir 'package.json')
    Copy-Item -LiteralPath (Join-Path $pluginDir 'src') -Destination (Join-Path $smokeDir 'src') -Recurse
    Copy-Item -LiteralPath (Join-Path $pluginDir 'tools\orca-panel-smoke.mjs') -Destination (Join-Path $smokeDir 'panel-smoke.test.mjs')
    Copy-Item -LiteralPath (Join-Path $pluginDir 'tools\orca-smoke-assert.mjs') -Destination (Join-Path $smokeDir 'orca-smoke-assert.mjs')
    & orca plugin test $smokeDir
    if ($LASTEXITCODE -ne 0) {
      throw "orca plugin test failed (exit $LASTEXITCODE)"
    }

    if ($DoShots) {
      Write-Host "[Windows] 4/4 tools/panel-shots.ps1 -Mode scenario -Locale $Locale"
      $panelShotsScript = Join-Path $pluginDir 'tools\panel-shots.ps1'
      $mySession = (Get-Process -Id $PID).SessionId
      $orcaSessions = @(Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -gt 0 } | Select-Object -ExpandProperty SessionId -Unique)

      if ($orcaSessions.Count -gt 0 -and -not ($orcaSessions -contains $mySession)) {
        Write-Host "[Windows] Dispatching panel-shots.ps1 into Orca desktop session (session $($orcaSessions[0]) from session $mySession)..."
        $escapePs = { param([string]$s) "'" + ($s -replace "'", "''") + "'" }
        $sessionShotScript = Join-Path $StageDir 'run-shots-session.ps1'
        $sessionShotLog = Join-Path $StageDir 'shots-session.log'
        $sessionExitFile = Join-Path $StageDir 'shots.exit'

        $innerArgs = @('-NoLogo', '-NoProfile', '-NonInteractive', '-File', $panelShotsScript, '-Mode', 'scenario', '-Locale', $Locale, '-Out', $shotsDir)
        if ($Views) {
          $innerArgs += @('-Views', $Views)
        }
        $innerArgsLiteral = ($innerArgs | ForEach-Object { & $escapePs $_ }) -join ', '
        $sessionScriptBody = @(
          "Set-Location -LiteralPath $(& $escapePs $pluginDir)"
          "`$argsList = @($innerArgsLiteral)"
          "& pwsh @argsList *>&1 | Out-File -LiteralPath $(& $escapePs $sessionShotLog) -Encoding utf8"
          "`$rc = if (`$null -eq `$LASTEXITCODE) { 0 } else { [int]`$LASTEXITCODE }"
          "Set-Content -LiteralPath $(& $escapePs $sessionExitFile) -Value `"`$rc`" -NoNewline"
          "exit `$rc"
        ) -join "`r`n"
        [System.IO.File]::WriteAllText($sessionShotScript, $sessionScriptBody, [System.Text.UTF8Encoding]::new($false))

        $wtSelector = 'active'
        $wtRaw = (& orca worktree list --json 2>$null | Out-String)
        if ($wtRaw) {
          try {
            $wtParsed = $wtRaw | ConvertFrom-Json
            if ($wtParsed.ok -and $wtParsed.result.worktrees -and $wtParsed.result.worktrees.Count -gt 0 -and $wtParsed.result.worktrees[0].id) {
              $wtSelector = "id:$($wtParsed.result.worktrees[0].id)"
            }
          } catch {
            $wtSelector = 'active'
          }
        }

        $termCmd = "pwsh -NoLogo -NoProfile -NonInteractive -File $(& $escapePs $sessionShotScript); exit `$LASTEXITCODE"
        $createdRaw = (& orca terminal create --worktree $wtSelector --shell pwsh.exe --title 'owlgate-panel-shots' --command $termCmd --json | Out-String)
        if ($LASTEXITCODE -ne 0) {
          throw "orca terminal create failed (exit $LASTEXITCODE): $createdRaw"
        }
        $created = $createdRaw | ConvertFrom-Json
        $termHandle = if ($created.result.terminal -and $created.result.terminal.handle) {
          $created.result.terminal.handle
        } elseif ($created.result.handle) {
          $created.result.handle
        } else {
          $null
        }
        if (-not $termHandle) {
          throw "orca terminal create did not return a terminal handle: $createdRaw"
        }

        $viewCount = if ($Views) { @($Views.Split(',') | Where-Object { $_ }).Count } else { 6 }
        $waitTimeoutMs = [Math]::Max(360000, [Math]::Min(900000, $viewCount * 4 * 25000))
        try {
          $waitRaw = (& orca terminal wait --terminal $termHandle --for exit --timeout-ms $waitTimeoutMs --json | Out-String)
          if ($LASTEXITCODE -ne 0) {
            throw "orca terminal wait failed (exit $LASTEXITCODE): $waitRaw"
          }
        } finally {
          & orca terminal close --terminal $termHandle --tab --json *> $null
        }

        if (Test-Path -LiteralPath $sessionShotLog) {
          $sessionOut = (Get-Content -LiteralPath $sessionShotLog -Raw -ErrorAction SilentlyContinue)
          if ($sessionOut) { Write-Host $sessionOut.TrimEnd() }
        }
        if (-not (Test-Path -LiteralPath $sessionExitFile)) {
          throw "panel-shots.ps1 did not write exit status from Orca desktop session"
        }
        $sessionRc = [int]((Get-Content -LiteralPath $sessionExitFile -Raw).Trim())
        if ($sessionRc -ne 0 -and $sessionRc -ne 42) {
          throw "panel-shots.ps1 failed in Orca desktop session (exit $sessionRc)"
        }
      } else {
        $shotArgs = @('-NoLogo', '-NoProfile', '-NonInteractive', '-File', $panelShotsScript, '-Mode', 'scenario', '-Locale', $Locale, '-Out', $shotsDir)
        if ($Views) {
          $shotArgs += @('-Views', $Views)
        }
        & pwsh @shotArgs
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 42) {
          throw "panel-shots.ps1 failed (exit $LASTEXITCODE)"
        }
      }

      $pngs = @(Get-ChildItem -LiteralPath $shotsDir -Filter '*.png' -ErrorAction SilentlyContinue)
      $runLog = Join-Path $shotsDir 'run.log'
      if (-not (Test-Path -LiteralPath $runLog)) {
        throw "panel-shots.ps1 did not produce run.log"
      }
      $failedLines = @(Get-Content -LiteralPath $runLog | Where-Object { $_ -match '-> (missing|invalid)' })
      if ($pngs.Count -eq 0 -or $failedLines.Count -gt 0) {
        $shotsHadMissing = $true
        Write-Warning "Shot capture incomplete: $($pngs.Count) PNG(s), $($failedLines.Count) missing/invalid entry(ies)."
      } else {
        Write-Host "PASS: Captured $($pngs.Count) validated scenario PNG(s)."
      }
      & tar.exe -czf $shotsTar -C $shotsDir .
      if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed bundling shots archive (exit $LASTEXITCODE)"
      }
      $keepStageForPull = $true
      if ($shotsHadMissing) {
        Write-Host "[win-panel-check] SHOTS_STATUS=partial"
      } else {
        Write-Host "[win-panel-check] SHOTS_STATUS=ok"
      }
    }
  } finally {
    Pop-Location
  }
} finally {
  if (Test-Path -LiteralPath $ArchivePath) {
    Remove-Item -LiteralPath $ArchivePath -Force -ErrorAction SilentlyContinue
  }
  if (-not $keepStageForPull -and (Test-Path -LiteralPath $StageDir)) {
    Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
  }
}

if ($shotsHadMissing) {
  exit 42
}
PSEOF

echo "[win-panel-check] Uploading staging archive to ${WIN_HOST}:${REMOTE_STAGE}..."
scp "${SSH_OPTS[@]}" "$LOCAL_ARCHIVE" "${WIN_HOST}:${REMOTE_ARCHIVE_SCP}" >/dev/null
scp "${SSH_OPTS[@]}" "$LOCAL_PS1" "${WIN_HOST}:${REMOTE_SCRIPT_SCP}" >/dev/null

LAUNCH_PS="& $(ps_quote "$REMOTE_SCRIPT") -StageDir $(ps_quote "$REMOTE_STAGE") -ArchivePath $(ps_quote "$REMOTE_ARCHIVE") -Locale $(ps_quote "$LOCALE")"
if [[ "$DO_SHOTS" -eq 1 ]]; then
  LAUNCH_PS+=" -DoShots"
fi
if [[ -n "$VIEWS" ]]; then
  LAUNCH_PS+=" -Views $(ps_quote "$VIEWS")"
fi
LAUNCH_ENC="$(encode_pwsh_b64 "$LAUNCH_PS")"

REMOTE_RC=0
set +e
ssh "${SSH_OPTS[@]}" "$WIN_HOST" "pwsh -NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${LAUNCH_ENC}" 2>&1 | tee "$LOCAL_REMOTE_LOG"
REMOTE_RC="${PIPESTATUS[0]}"
set -e

SHOTS_STATUS="$(tr -d '\r' < "$LOCAL_REMOTE_LOG" | grep -E '^\[win-panel-check\] SHOTS_STATUS=(ok|partial)$' | tail -n 1 | cut -d= -f2 || true)"

if [[ "$DO_SHOTS" -eq 1 && ( "$SHOTS_STATUS" == "ok" || "$SHOTS_STATUS" == "partial" || "$REMOTE_RC" -eq 0 || "$REMOTE_RC" -eq 42 ) ]]; then
  echo "[win-panel-check] Copying shots + run.log back to ${OUT_DIR}..."
  scp "${SSH_OPTS[@]}" "${WIN_HOST}:${REMOTE_SHOTS_TAR_SCP}" "$LOCAL_SHOTS_TAR" >/dev/null
  LOCAL_SHOTS_EXTRACT="$(mktemp -d "${TMPDIR:-/tmp}/owlgate-panel-shots-extract-XXXXXX")"
  tar -xzf "$LOCAL_SHOTS_TAR" -C "$LOCAL_SHOTS_EXTRACT"
  rm -f "$LOCAL_SHOTS_TAR"
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const srcRoot = fs.realpathSync(process.argv[1]);
    const outArg = process.argv[2];
    if (fs.existsSync(outArg) && !fs.statSync(outArg).isDirectory()) {
      console.error(`ERROR: --out path exists and is not a directory: ${outArg}`);
      process.exit(2);
    }
    fs.mkdirSync(outArg, { recursive: true });
    const outRoot = fs.realpathSync(outArg);
    if (fs.readdirSync(outRoot).length > 0) {
      console.error(`ERROR: --out directory became non-empty after preflight: ${outArg}. Preserving existing artifacts.`);
      process.exit(2);
    }
    const collect = (dir, rel = "") => {
      const files = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const nextRel = rel ? path.join(rel, entry.name) : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...collect(full, nextRel));
        } else if (entry.isFile()) {
          files.push({ src: full, rel: nextRel });
        }
      }
      return files;
    };
    const files = collect(srcRoot);
    for (const f of files) {
      const dst = path.resolve(outRoot, f.rel);
      if (!dst.startsWith(outRoot + path.sep)) {
        console.error(`ERROR: Refusing unsafe archive entry path: ${f.rel}`);
        process.exit(2);
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      try {
        fs.copyFileSync(f.src, dst, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        if (err && err.code === "EEXIST") {
          console.error(`ERROR: Refusing to overwrite existing file in --out: ${dst}`);
          process.exit(2);
        }
        throw err;
      }
    }
  ' "$LOCAL_SHOTS_EXTRACT" "$OUT_DIR"
  rm -rf "$LOCAL_SHOTS_EXTRACT"
  LOCAL_SHOTS_EXTRACT=""
  PNG_COUNT="$(find -H "$OUT_DIR" -maxdepth 1 -type f -name '*.png' | wc -l | tr -d ' ')"
  echo "[win-panel-check] Local artifacts in ${OUT_DIR}: ${PNG_COUNT} PNG(s), run.log=$(test -f "${OUT_DIR}/run.log" && echo yes || echo no)"
  if [[ "$SHOTS_STATUS" == "partial" || "$REMOTE_RC" -eq 42 || "$PNG_COUNT" -eq 0 ]]; then
    echo "ERROR: Scenario shot capture had missing PNGs. Inspect ${OUT_DIR}/run.log:" >&2
    cat "${OUT_DIR}/run.log" >&2 || true
    exit 1
  fi
fi

if [[ "$REMOTE_RC" -ne 0 ]]; then
  exit "$REMOTE_RC"
fi

echo "[win-panel-check] All Windows Orca Desktop checks passed."
