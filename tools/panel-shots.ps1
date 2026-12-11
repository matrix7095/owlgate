param(
  [string]$Plugin = 'local.owlgate',
  [ValidateSet('live', 'scenario')][string]$Mode = 'live',
  [ValidateSet('zh-CN', 'en')][string]$Locale = 'zh-CN',
  [string]$Out = "$env:TEMP\og-shots\$(Get-Date -Format yyyyMMdd-HHmmss)",
  [string]$Views = 'timeline_worktree,timeline_worktree_empty,timeline_project,timeline_host,settings_policy,settings_system',
  [string]$Themes = 'dark,light',
  [string]$Widths = '360,480',
  [int]$MaxAttempts = 5
)
$ErrorActionPreference = 'Continue'
$log = "$Out\run.log"
$validatorScript = Join-Path $PSScriptRoot 'validate-panel-shot.mjs'
$hasValidator = Test-Path -LiteralPath $validatorScript
$acceptedHashes = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$retryDelaysMs = @(1200, 1800, 2400, 3000)
$hadFailure = $false
if ((Test-Path $Out) -and (Get-ChildItem -Force $Out | Select-Object -First 1)) { Write-Error "$Out is not empty; pass a new -Out folder"; exit 2 }
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public struct WP { public int length, flags, showCmd; public int minX, minY, maxX, maxY; public int l, t, r, b; }
public static class W {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WP p);
  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr h, ref WP p);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public static List<IntPtr> FindByPids(HashSet<uint> pids) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pids.Contains(pid) && IsWindowVisible(h)) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@
# PowerShell 5.1 drops bare quotes from native arguments and reads a BOM-less script as ANSI;
# PowerShell 7+ passes quotes natively, so only escape quotes on PS < 7 while keeping \uXXXX ASCII-safe.
$rawActs = if ($Locale -eq 'en') {
  @{
    'timeline_worktree' = $null
    'timeline_worktree_empty' = $null
    'timeline_project' = '[{"press":{"type":"Button","text":"Project"}}]'
    'timeline_host' = '[{"press":{"type":"Button","text":"Host"}}]'
    'settings_policy' = '[{"press":{"type":"IconButton","label":"Settings"}}]'
    'settings_system' = '[{"press":{"type":"IconButton","label":"Settings"}},{"press":{"type":"Button","text":"Host & System"}}]'
  }
} else {
  @{
    'timeline_worktree' = $null
    'timeline_worktree_empty' = $null
    'timeline_project' = '[{"press":{"type":"Button","text":"\u9879\u76ee"}}]'
    'timeline_host' = '[{"press":{"type":"Button","text":"\u673a\u5668"}}]'
    'settings_policy' = '[{"press":{"type":"IconButton","label":"\u8bbe\u7f6e"}}]'
    'settings_system' = '[{"press":{"type":"IconButton","label":"\u8bbe\u7f6e"}},{"press":{"type":"Button","text":"\u4e3b\u673a\u4e0e\u7cfb\u7edf"}}]'
  }
}
$acts = @{}
foreach ($k in $rawActs.Keys) {
  $v = $rawActs[$k]
  if ($null -eq $v) {
    $acts[$k] = $null
  } elseif ($PSVersionTable.PSVersion.Major -ge 7) {
    $acts[$k] = $v
  } else {
    $acts[$k] = ($v -replace '"', '\"')
  }
}
$orcaPids = [System.Collections.Generic.HashSet[uint32]]::new([uint32[]](Get-Process -Name Orca -EA SilentlyContinue | % { [uint32]$_.Id }))
$wins = [W]::FindByPids($orcaPids)
$saved = @{}
foreach ($h in $wins) { $p = New-Object WP; $p.length = 44; [void][W]::GetWindowPlacement($h, [ref]$p); $saved[$h] = $p; [void][W]::ShowWindow($h, 7) }
"mode: $Mode | windows minimized: $($wins.Count)" | Out-File $log
if ($wins.Count -eq 0) {
  "WARNING: No Orca window found in this shell's desktop session; --act and --theme require Orca minimized in the interactive desktop." | Out-File $log -Append
}
try {
  if ($Mode -eq 'live') {
    foreach ($i in 1..5) { $j = (& orca plugin shot $Plugin --panel owlgate --out "$Out\warmup.png" --json | Out-String); if ($j -match '"ok": true') { break }; Start-Sleep 2 }
    Remove-Item "$Out\warmup.png" -EA SilentlyContinue
  }
  $viewList = @($Views.Split(',') | Where-Object { $_ })
  $themeList = @($Themes.Split(',') | Where-Object { $_ })
  $widthList = @($Widths.Split(',') | Where-Object { $_ })
  $shotResults = [ordered]@{}
  $runOneShot = {
    param([string]$v, [string]$t, [string]$w, [int]$maxTries)
    $f = "$Out\$v-$t-$w.png"
    if ($Mode -eq 'scenario') {
      $a = @('plugin', 'shot', '.', '--panel', 'owlgate', '--scenario', $v, '--theme', $t, '--width', $w, '--out', $f, '--json')
    } else {
      $a = @('plugin', 'shot', $Plugin, '--panel', 'owlgate', '--theme', $t, '--width', $w, '--out', $f, '--json')
      if ($acts[$v]) { $a += @('--act', $acts[$v]) }
    }
    $passed = $false
    $lastReason = 'unknown'
    $lastJson = ''
    $finalAttempt = 0
    for ($attempt = 1; $attempt -le $maxTries; $attempt++) {
      $finalAttempt = $attempt
      if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -EA SilentlyContinue }
      $raw = (& orca @a | Out-String)
      $shotRc = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }
      $lastJson = ($raw -replace '\s+', ' ').Trim()
      $parsed = $null
      try { $parsed = $raw | ConvertFrom-Json } catch { $parsed = $null }

      $reason = $null
      if (-not (Test-Path -LiteralPath $f)) {
        $reason = 'missing_file'
      } elseif ($shotRc -ne 0) {
        $reason = "orca_exit_$shotRc"
      } elseif ($null -eq $parsed -or $parsed.ok -ne $true -or $null -eq $parsed.result) {
        $reason = 'shot_json_not_ok'
      } elseif ($parsed.result.settled -ne $true) {
        $reason = 'not_settled'
      } elseif ($parsed.result.themeApplied -ne $true) {
        $reason = 'theme_not_applied'
      } elseif ($null -eq $parsed.result.errors -or @($parsed.result.errors).Count -gt 0) {
        $reason = "shot_errors_$(if ($null -eq $parsed.result.errors) { 'null' } else { @($parsed.result.errors).Count })"
      } elseif ($Mode -eq 'scenario' -and $hasValidator) {
        $vRaw = (& node $validatorScript $f $t $w | Out-String)
        $vParsed = $null
        try { $vParsed = $vRaw | ConvertFrom-Json } catch { $vParsed = $null }
        if ($null -eq $vParsed -or $vParsed.ok -ne $true) {
          $reason = if ($vParsed -and $vParsed.reason) { [string]$vParsed.reason } else { 'validator_failed' }
        } elseif ($vParsed.sha256 -and $acceptedHashes.Contains([string]$vParsed.sha256)) {
          $reason = 'duplicate_frame_hash'
        } elseif ($vParsed.sha256) {
          [void]$acceptedHashes.Add([string]$vParsed.sha256)
        }
      }

      if ($null -eq $reason) {
        $passed = $true
        break
      }
      $lastReason = $reason
      if ($attempt -lt $maxTries) {
        $delayIdx = [Math]::Min($attempt - 1, $retryDelaysMs.Count - 1)
        Start-Sleep -Milliseconds $retryDelaysMs[$delayIdx]
      }
    }
    return @{ passed = $passed; reason = $lastReason; json = $lastJson; attempts = $finalAttempt; file = $f }
  }

  $firstPassMax = [Math]::Min(2, $MaxAttempts)
  $secondPassMax = [Math]::Max(0, $MaxAttempts - $firstPassMax)
  $deferred = [System.Collections.ArrayList]::new()

  foreach ($t in $themeList) {
    if ($Mode -eq 'scenario' -and $viewList.Count -gt 0) {
      [void](& orca plugin shot '.' --panel owlgate --scenario $viewList[0] --theme $t --width $widthList[0] --out "$Out\warmup-$t.png" --json | Out-String)
      Remove-Item -LiteralPath "$Out\warmup-$t.png" -Force -EA SilentlyContinue
      Start-Sleep -Milliseconds 1000
    }
    foreach ($v in $viewList) { foreach ($w in $widthList) {
      $key = "$v|$t|$w"
      $res = & $runOneShot $v $t $w $firstPassMax
      $shotResults[$key] = $res
      if (-not $res.passed -and $secondPassMax -gt 0) {
        [void]$deferred.Add(@($v, $t, $w, $key, $res.attempts))
      }
      if ($Mode -eq 'scenario') { Start-Sleep -Milliseconds 1000 }
    } }
  }

  # Second sweep for any stuck frames after Orca's compositor has moved through other views
  foreach ($item in $deferred) {
    $v = $item[0]; $t = $item[1]; $w = $item[2]; $key = $item[3]; $prevAttempts = [int]$item[4]
    Start-Sleep -Milliseconds 1200
    $res = & $runOneShot $v $t $w $secondPassMax
    $res.attempts = $prevAttempts + [int]$res.attempts
    $shotResults[$key] = $res
    if ($Mode -eq 'scenario') { Start-Sleep -Milliseconds 1000 }
  }

  foreach ($key in $shotResults.Keys) {
    $parts = $key.Split('|')
    $v = $parts[0]; $t = $parts[1]; $w = $parts[2]
    $res = $shotResults[$key]
    if ($res.passed) {
      "$v $t $w -> ok (attempt $($res.attempts)) $($res.json)" | Out-File $log -Append
    } elseif (-not (Test-Path -LiteralPath $res.file)) {
      $hadFailure = $true
      "$v $t $w -> missing ($($res.reason)) $($res.json)" | Out-File $log -Append
    } else {
      $hadFailure = $true
      "$v $t $w -> invalid ($($res.reason); attempts $($res.attempts)) $($res.json)" | Out-File $log -Append
    }
  }
} finally {
  foreach ($h in $wins) { $p = $saved[$h]; [void][W]::SetWindowPlacement($h, [ref]$p) }
  "restored" | Out-File $log -Append
}
if ($hadFailure) { exit 42 }
