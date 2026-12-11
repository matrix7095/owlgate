param(
  [string]$Plugin = 'local.owlgate',
  [ValidateSet('live', 'scenario')][string]$Mode = 'live',
  [ValidateSet('zh-CN', 'en')][string]$Locale = 'zh-CN',
  [string]$Out = "$env:TEMP\og-shots\$(Get-Date -Format yyyyMMdd-HHmmss)",
  [string]$Views = 'timeline_worktree,timeline_worktree_empty,timeline_project,timeline_host,settings_policy,settings_system',
  [string]$Themes = 'dark,light',
  [string]$Widths = '360,480'
)
$ErrorActionPreference = 'Continue'
$log = "$Out\run.log"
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
  } else {
    $firstView = $Views.Split(',')[0]
    if ($firstView) {
      [void](& orca plugin shot '.' --panel owlgate --scenario $firstView --theme dark --width 360 --out "$Out\warmup.png" --json | Out-String)
      Remove-Item "$Out\warmup.png" -EA SilentlyContinue
    }
  }
  foreach ($v in $Views.Split(',')) { foreach ($t in $Themes.Split(',')) { foreach ($w in $Widths.Split(',')) {
    $f = "$Out\$v-$t-$w.png"
    if ($Mode -eq 'scenario') {
      $a = @('plugin', 'shot', '.', '--panel', 'owlgate', '--scenario', $v, '--theme', $t, '--width', $w, '--out', $f, '--json')
    } else {
      $a = @('plugin', 'shot', $Plugin, '--panel', 'owlgate', '--theme', $t, '--width', $w, '--out', $f, '--json')
      if ($acts[$v]) { $a += @('--act', $acts[$v]) }
    }
    $j = (& orca @a | Out-String) -replace '\s+', ' '
    "$v $t $w -> $(if (Test-Path $f) {'ok'} else {'missing'}) $($j.Substring(0, [Math]::Min(320, $j.Length)))" | Out-File $log -Append
    if ($Mode -eq 'scenario') { Start-Sleep -Milliseconds 600 }
  } } }
} finally {
  foreach ($h in $wins) { $p = $saved[$h]; [void][W]::SetWindowPlacement($h, [ref]$p) }
  "restored" | Out-File $log -Append
}
