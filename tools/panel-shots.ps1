param(
  [string]$Plugin = 'local.owlgate',
  [ValidateSet('live', 'scenario')][string]$Mode = 'live',
  [ValidateSet('zh-CN', 'en')][string]$Locale = 'zh-CN',
  [string]$Out = "$env:TEMP\og-shots\$(Get-Date -Format yyyyMMdd-HHmmss)",
  [string]$Views = 'timeline_worktree,timeline_worktree_empty,timeline_project,timeline_host,settings_policy,settings_system',
  [string]$Themes = 'dark,light',
  [string]$Widths = '360,480',
  [int]$MaxAttempts = 5,
  [int]$SettleMs = 1000
)
$ErrorActionPreference = 'Continue'
$log = "$Out\run.log"
$acceptedHashes = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$retryDelaysMs = @(1200, 1800, 2400, 3000)
$hadFailure = $false
if ((Test-Path $Out) -and (Get-ChildItem -Force $Out | Select-Object -First 1)) { Write-Error "$Out is not empty; pass a new -Out folder"; exit 2 }
New-Item -ItemType Directory -Force $Out | Out-Null
if (-not ('PngShotValidator' -as [type])) {
Add-Type @'
using System; using System.Collections.Generic; using System.IO; using System.IO.Compression; using System.Runtime.InteropServices; using System.Security.Cryptography;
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
public sealed class ShotCheckResult {
  public bool Ok;
  public string Reason;
  public int Width;
  public int Height;
  public string Sha256;
}
public static class PngShotValidator {
  private static readonly byte[] Sig = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
  private static int ReadBE32(byte[] b, int o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }
  private static int Paeth(int a, int b, int c) {
    int p = a + b - c; int pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  }
  private static int Dist(byte[] px, int w, int bpp, int x1, int y1, int x2, int y2) {
    int o1 = (y1 * w + x1) * bpp, o2 = (y2 * w + x2) * bpp;
    return Math.Abs(px[o1] - px[o2]) + Math.Abs(px[o1 + 1] - px[o2 + 1]) + Math.Abs(px[o1 + 2] - px[o2 + 2]);
  }
  public static ShotCheckResult Validate(string path, string theme, int expectedWidth) {
    var res = new ShotCheckResult { Ok = false, Reason = "file_unreadable", Sha256 = "" };
    byte[] buf;
    try { buf = File.ReadAllBytes(path); } catch { return res; }
    using (var sha = SHA256.Create()) { res.Sha256 = BitConverter.ToString(sha.ComputeHash(buf)).Replace("-", "").ToLowerInvariant(); }
    if (buf.Length < 33) { res.Reason = "invalid_png_signature"; return res; }
    for (int i = 0; i < 8; i++) { if (buf[i] != Sig[i]) { res.Reason = "invalid_png_signature"; return res; } }
    int w = ReadBE32(buf, 16), h = ReadBE32(buf, 20), depth = buf[24], ct = buf[25];
    res.Width = w; res.Height = h;
    if (w < 8 || h < 8) { res.Reason = "too_small(" + w + "x" + h + ")"; return res; }
    if (depth != 8 || (ct != 2 && ct != 6)) { res.Reason = "unsupported_png_format(depth=" + depth + ",colorType=" + ct + ")"; return res; }
    if (expectedWidth > 0 && w != expectedWidth) { res.Reason = "width_mismatch(" + w + "!=" + expectedWidth + ")"; return res; }
    int bpp = (ct == 6) ? 4 : 3;
    var idat = new MemoryStream();
    int pos = 8;
    while (pos + 12 <= buf.Length) {
      int len = ReadBE32(buf, pos);
      if (len < 0 || pos + 12 + len > buf.Length) { res.Reason = "truncated_png_chunk"; return res; }
      if (buf[pos + 4] == 73 && buf[pos + 5] == 68 && buf[pos + 6] == 65 && buf[pos + 7] == 84) idat.Write(buf, pos + 8, len);
      bool isEnd = (buf[pos + 4] == 73 && buf[pos + 5] == 69 && buf[pos + 6] == 78 && buf[pos + 7] == 68);
      pos += 12 + len;
      if (isEnd) break;
    }
    byte[] zbytes = idat.ToArray();
    if (zbytes.Length < 6) { res.Reason = "missing_idat"; return res; }
    byte[] raw;
    try {
      using (var ms = new MemoryStream(zbytes, 2, zbytes.Length - 2))
      using (var ds = new DeflateStream(ms, CompressionMode.Decompress))
      using (var outMs = new MemoryStream()) { ds.CopyTo(outMs); raw = outMs.ToArray(); }
    } catch { res.Reason = "idat_inflate_failed"; return res; }
    int stride = w * bpp;
    if (raw.Length < h * (stride + 1)) { res.Reason = "truncated_scanlines"; return res; }
    byte[] px = new byte[h * stride];
    for (int y = 0; y < h; y++) {
      int f = raw[y * (stride + 1)], rowOff = y * (stride + 1) + 1, dstOff = y * stride, prevOff = (y - 1) * stride;
      for (int i = 0; i < stride; i++) {
        int a = (i >= bpp) ? px[dstOff + i - bpp] : 0;
        int b = (y > 0) ? px[prevOff + i] : 0;
        int c = (y > 0 && i >= bpp) ? px[prevOff + i - bpp] : 0;
        int v = raw[rowOff + i];
        if (f == 1) v = (v + a) & 255;
        else if (f == 2) v = (v + b) & 255;
        else if (f == 3) v = (v + ((a + b) >> 1)) & 255;
        else if (f == 4) v = (v + Paeth(a, b, c)) & 255;
        else if (f != 0) { res.Reason = "unsupported_filter(" + f + ")"; return res; }
        px[dstOff + i] = (byte)v;
      }
    }
    if (Dist(px, w, bpp, 2, 2, w - 3, 2) > 12 || Dist(px, w, bpp, 2, 2, 2, h - 3) > 12 || Dist(px, w, bpp, 2, 2, w - 3, h - 3) > 12) {
      int o1 = (2 * w + 2) * bpp, o2 = (2 * w + (w - 3)) * bpp, o3 = ((h - 3) * w + 2) * bpp, o4 = ((h - 3) * w + (w - 3)) * bpp;
      res.Reason = string.Format("corner_mismatch(tl={0},{1},{2},tr={3},{4},{5},bl={6},{7},{8},br={9},{10},{11})",
        px[o1], px[o1+1], px[o1+2], px[o2], px[o2+1], px[o2+2], px[o3], px[o3+1], px[o3+2], px[o4], px[o4+1], px[o4+2]);
      return res;
    }
    int topVar = 0; for (int x = 2; x < w - 2; x++) { if (Dist(px, w, bpp, x, 2, 2, 2) > 12) topVar++; }
    if (topVar > 0) { res.Reason = "top_edge_nonuniform(" + topVar + ")"; return res; }
    int rightVar = 0; for (int y = 2; y < h - 2; y++) { if (Dist(px, w, bpp, w - 3, y, w - 3, 2) > 12) rightVar++; }
    if (rightVar > 0) { res.Reason = "right_edge_nonuniform(" + rightVar + ")"; return res; }
    int tlo = (2 * w + 2) * bpp;
    double lum = (px[tlo] + px[tlo + 1] + px[tlo + 2]) / 3.0;
    if (theme == "dark" && lum > 60.0) { res.Reason = "dark_canvas_too_bright(" + lum.ToString("F1") + ")"; return res; }
    if (theme == "light" && lum < 220.0) { res.Reason = "light_canvas_too_dark(" + lum.ToString("F1") + ")"; return res; }
    res.Ok = true; res.Reason = "ok"; return res;
  }
}
'@
}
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
      } elseif ($Mode -eq 'scenario') {
        $vRes = [PngShotValidator]::Validate($f, $t, [int]$w)
        if ($null -eq $vRes -or -not $vRes.Ok) {
          $reason = if ($vRes -and $vRes.Reason) { [string]$vRes.Reason } else { 'validator_failed' }
        } elseif (-not $vRes.Sha256) {
          $reason = 'missing_sha256'
        } elseif ($acceptedHashes.Contains([string]$vRes.Sha256)) {
          $reason = 'duplicate_frame_hash'
        } else {
          [void]$acceptedHashes.Add([string]$vRes.Sha256)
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
      if ($SettleMs -gt 0) { Start-Sleep -Milliseconds $SettleMs }
    }
    foreach ($v in $viewList) { foreach ($w in $widthList) {
      $key = "$v|$t|$w"
      $res = & $runOneShot $v $t $w $firstPassMax
      $shotResults[$key] = $res
      if (-not $res.passed -and $secondPassMax -gt 0) {
        [void]$deferred.Add(@($v, $t, $w, $key, $res.attempts))
      }
      if ($Mode -eq 'scenario' -and $SettleMs -gt 0) { Start-Sleep -Milliseconds $SettleMs }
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

  $passedCount = 0
  $firstAttemptCount = 0
  $retriedCount = 0
  $failedCount = 0
  foreach ($key in $shotResults.Keys) {
    $parts = $key.Split('|')
    $v = $parts[0]; $t = $parts[1]; $w = $parts[2]
    $res = $shotResults[$key]
    if ($res.passed) {
      $passedCount += 1
      if ([int]$res.attempts -eq 1) { $firstAttemptCount += 1 } else { $retriedCount += 1 }
      "$v $t $w -> ok (attempt $($res.attempts)) $($res.json)" | Out-File $log -Append
    } elseif (-not (Test-Path -LiteralPath $res.file)) {
      $hadFailure = $true
      $failedCount += 1
      "$v $t $w -> missing ($($res.reason)) $($res.json)" | Out-File $log -Append
    } else {
      $hadFailure = $true
      $failedCount += 1
      "$v $t $w -> invalid ($($res.reason); attempts $($res.attempts)) $($res.json)" | Out-File $log -Append
    }
  }
  $totalShots = $shotResults.Count
  $flakePct = if ($totalShots -gt 0) { [Math]::Round((($retriedCount + $failedCount) * 100.0) / $totalShots, 1) } else { 0 }
  "summary: passed=$passedCount/$totalShots first_attempt=$firstAttemptCount retried=$retriedCount failed=$failedCount flake_rate=$flakePct%" | Out-File $log -Append
} finally {
  foreach ($h in $wins) { $p = $saved[$h]; [void][W]::SetWindowPlacement($h, [ref]$p) }
  "restored" | Out-File $log -Append
}
if ($hadFailure) { exit 42 }
