/**
 * What the owner can paste to install the CLI by hand. An old bundled copy of the CLI can hide the new one,
 * so the command also points the launcher of the plugin at the new one. It never touches a launcher that somebody else made.
 */
export function buildManualUpgradeCmd(isLocal: boolean, platform: string | null, version: string): string {
  const cmd = `npm install -g owlgate@${version}`;
  if (isLocal) return cmd;
  if (platform === "win32") {
    return [
      `${cmd}; if ($LASTEXITCODE -eq 0) {`,
      `$p = (npm prefix -g); if ($LASTEXITCODE -eq 0 -and $p) {`,
      `$g = Join-Path $p 'owlgate.cmd';`,
      `$n = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source;`,
      `$nd = if ($n) { Split-Path -Parent $n } elseif (Test-Path -LiteralPath (Join-Path $p 'node.exe')) { $p } else { '' };`,
      `if ((Test-Path -LiteralPath $g -PathType Leaf) -and $nd) {`,
      `& $g version *> $null; if ($LASTEXITCODE -eq 0) {`,
      `$s = "$env:LOCALAPPDATA\\owlgate\\owlgate.cmd";`,
      `$b = "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs";`,
      `$i = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue;`,
      `$owned = ($null -eq $i) -or ((-not $i.PSIsContainer) -and -not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)`,
      `-and (@(Get-Content -LiteralPath $s) | Where-Object { $_ -eq 'rem owlgate-plugin-shim' }));`,
      `if ($owned) {`,
      `New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\\owlgate" *> $null;`,
      `$t = "$env:LOCALAPPDATA\\owlgate\\owlgate.new.cmd";`,
      `[IO.File]::WriteAllLines($t, [string[]]@('@echo off', 'rem owlgate-plugin-shim', 'setlocal', 'set "NODE_USE_ENV_PROXY=1"',`,
      `"set \`"PATH=$nd;%PATH%\`"", "call \`"$g\`" %*"), (New-Object Text.UTF8Encoding $false));`,
      `$ok = $false; if ($?) { $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32"; & $t version *> $null; $ok = ($LASTEXITCODE -eq 0)`,
      `} finally { $env:PATH = $sp } };`,
      `if ($ok) { Move-Item -Force -LiteralPath $t -Destination $s;`,
      `if ($?) { Remove-Item -Force -ErrorAction SilentlyContinue $b } }`,
      `else { Remove-Item -Force -ErrorAction SilentlyContinue $t } }`,
      `elseif ((Test-Path -LiteralPath $s -PathType Leaf) -and (Test-Path -LiteralPath $b -PathType Leaf)) {`,
      `$bk = "$b.bak.$PID"; Move-Item -Force -LiteralPath $b -Destination $bk -ErrorAction SilentlyContinue;`,
      `if (Test-Path -LiteralPath $bk -PathType Leaf) { $ok = $false; $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:PATH"; $global:LASTEXITCODE = 1; & $s version *> $null; $ok = ($global:LASTEXITCODE -eq 0)`,
      `} catch { $ok = $false } finally { $env:PATH = $sp };`,
      `if ($ok) { Remove-Item -Force -ErrorAction SilentlyContinue $bk }`,
      `else { Move-Item -Force -LiteralPath $bk -Destination $b -ErrorAction SilentlyContinue } } } } } } }`,
    ].join(" ");
  }
  return [
    `${cmd} && { _g="$(npm prefix -g)/bin/owlgate";`,
    `_s="$HOME/.local/bin/owlgate";`,
    `_b="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs";`,
    `if [ -x "$_g" ] && "$_g" version >/dev/null 2>&1; then _r=0;`,
    `if [ ! -e "$_s" ] && [ ! -L "$_s" ]; then mkdir -p "$HOME/.local/bin" && ln -sf "$_g" "$_s" && _r=1;`,
    `elif [ -f "$_s" ] && [ ! -L "$_s" ] && grep -Fq '# owlgate-plugin-shim' "$_s" 2>/dev/null; then ln -sf "$_g" "$_s" && _r=1; fi;`,
    `if [ -f "$_b" ]; then if [ "$_r" = 1 ]; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_b"; fi;`,
    `else _bk="$_b.bak.$$"; if mv "$_b" "$_bk" 2>/dev/null; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_bk";`,
    `else mv "$_bk" "$_b" 2>/dev/null || true; fi; fi; fi; fi; fi; }`,
  ].join(" ");
}
