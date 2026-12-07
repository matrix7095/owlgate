# Visual check for the OwlGate panel on a Windows desktop running Orca.
# Run it in the desktop session (not over SSH, which has no windows): it minimizes Orca's window, because
# `orca plugin shot --act` refuses to click while the window is in front, shoots each view in each theme
# and width, then puts the window back exactly as it was. Read the PNGs after every UI change.
#
#   powershell -File tools\panel-shots.ps1 -Plugin local.owlgate-dev -Out $env:TEMP\og-shots
#
# Orca 1.4.29x: --act can report ok while the capture still shows the first view. Check each PNG shows its view.
param(
  [string]$Plugin = 'local.owlgate-dev',
  [string]$Out = "$env:TEMP\og-shots\$(Get-Date -Format yyyyMMdd-HHmmss)",
  [string]$Views = 'main,models',
  [string]$Themes = 'dark,light',
  [string]$Widths = '360,480'
)
$ErrorActionPreference = 'Continue'
$log = "$Out\run.log"
# Each run writes into a new or empty folder (its own one by default), so earlier shots such as the "before" set are never touched.
if ((Test-Path $Out) -and (Get-ChildItem -Force $Out | Select-Object -First 1)) { Write-Error "$Out is not empty; pass a new -Out folder"; exit 2 }
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type @'
using System; using System.Runtime.InteropServices;
public struct WP { public int length, flags, showCmd; public int minX, minY, maxX, maxY; public int l, t, r, b; }
public static class W {
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WP p);
  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr h, ref WP p);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
}
'@
# PowerShell 5.1 drops bare quotes from native arguments and reads a BOM-less script as ANSI: escape both.
$acts = @{
  'main' = $null
  'models' = '[{\"press\":{\"label\":\"\u8bbe\u7f6e\"}}]'
}
$wins = @(Get-Process -Name Orca -EA SilentlyContinue | ? { $_.MainWindowHandle -ne 0 } | % { $_.MainWindowHandle })
$saved = @{}
foreach ($h in $wins) { $p = New-Object WP; $p.length = 44; [void][W]::GetWindowPlacement($h, [ref]$p); $saved[$h] = $p; [void][W]::ShowWindow($h, 7) }
"windows minimized: $($wins.Count)" | Out-File $log
try {
  # Right after `orca plugin dev load` the panel may not be ready; a plain shot warms it up.
  foreach ($i in 1..5) { $j = (& orca plugin shot $Plugin --panel owlgate --out "$Out\warmup.png" --json | Out-String); if ($j -match '"ok": true') { break }; Start-Sleep 2 }
  Remove-Item "$Out\warmup.png" -EA SilentlyContinue
  foreach ($v in $Views.Split(',')) { foreach ($t in $Themes.Split(',')) { foreach ($w in $Widths.Split(',')) {
    $f = "$Out\$v-$t-$w.png"
    $a = @('plugin', 'shot', $Plugin, '--panel', 'owlgate', '--theme', $t, '--width', $w, '--out', $f, '--json')
    if ($acts[$v]) { $a += @('--act', $acts[$v]) }
    $j = (& orca @a | Out-String) -replace '\s+', ' '
    "$v $t $w -> $(if (Test-Path $f) {'ok'} else {'missing'}) $($j.Substring(0, [Math]::Min(300, $j.Length)))" | Out-File $log -Append
  } } }
} finally {
  foreach ($h in $wins) { $p = $saved[$h]; [void][W]::SetWindowPlacement($h, [ref]$p) }
  "restored" | Out-File $log -Append
}
