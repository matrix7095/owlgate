import { createHash } from "node:crypto";
import { validateCliOutput } from "../../../contracts/index.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { CHUNK_TOKEN_RE } from "../terminal-frames.js";
import {
  CHUNK_INLINE_MAX_B64_CHARS, LARGE_OUTPUT_COMMANDS, MAX_WIN_ENCODED_CMD_CHARS,
  POSIX_SEND_B64_CHUNK_CHARS, POSIX_SEND_MAX_INLINE_BYTES, type RemoteCliResult,
} from "./types.js";

const MAX_POSIX_BATCH_ROOT_PATHS = 8;

export const wrapWindowsHostApiCommand = (psScript: string): string | null => {
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(psScript, "utf16le").toString("base64")}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
};

const POSIX_SYNC_RUNNER_LINES = [
  'case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac',
  '_OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"',
  '_OG_B64="$1"; _OG_END="$2"; _OG_SFX="${2#-END}"',
  '_OG_GZB64="-BEGIN-GZB64$_OG_SFX"; _OG_CHK="-CHUNKED$_OG_SFX"; _OG_ERR="-ERR$_OG_SFX"; _OG_REINIT="-REINIT$_OG_SFX"',
  'if [ -f "$_OG_B" ] && { [ -z "${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""',
  '  for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do',
  '    [ -x "$c" ] && "$c" -e "process.exit(parseInt(process.versions.node)<24?1:0)" </dev/null 2>/dev/null && { _OG_N="$c"; break; }',
  '  done',
  'fi',
  'if [ "${3:-}" = "--og-eval-b64" ]; then',
  '  _OG_AF="${4:-}"; _OG_ALEN_EXP="${5:-}"; _OG_ASHA_EXP="${6:-}"; _OG_AOK=0; _OG_AS=""',
  '  if [ -n "$_OG_AF" ] && [ -f "$_OG_AF" ] && [ ! -L "$_OG_AF" ] && [ -n "$_OG_ALEN_EXP" ] && [ -n "$_OG_ASHA_EXP" ]; then',
  '    _OG_ALEN=$(wc -c <"$_OG_AF" 2>/dev/null | tr -d " \\t\\r\\n")',
  '    if [ "$_OG_ALEN" = "$_OG_ALEN_EXP" ]; then',
  `      if command -v sha256sum >/dev/null 2>&1; then _OG_ACS=$(sha256sum <"$_OG_AF" 2>/dev/null | awk '{print $1}')`,
  `      elif command -v shasum >/dev/null 2>&1; then _OG_ACS=$(shasum -a 256 <"$_OG_AF" 2>/dev/null | awk '{print $1}')`,
  `      elif [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_ACS=$("$_OG_N" -e 'const fs=require("fs"),c=require("crypto");process.stdout.write(c.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"))' "$_OG_AF" 2>/dev/null)`,
  '      else _OG_ACS=""; fi',
  '      [ "$_OG_ACS" = "$_OG_ASHA_EXP" ] && _OG_AS=$(base64 -d <"$_OG_AF" 2>/dev/null || base64 -D <"$_OG_AF" 2>/dev/null) && [ -n "$_OG_AS" ] && _OG_AOK=1',
  '    fi',
  '  fi',
  '  [ -n "$_OG_AF" ] && [ ! -L "$_OG_AF" ] && rm -f "$_OG_AF" 2>/dev/null || true',
  '  if [ "$_OG_AOK" -ne 1 ]; then printf "\\n%s%s\\n%s%s 97\\n" "@@OG" "$_OG_REINIT" "@@OG" "$_OG_END"; exit 0; fi',
  '  eval "$_OG_AS"',
  'else',
  '  shift 2',
  'fi',
  'if [ -f "$_OG_B" ] && [ -n "${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi',
  'if [ "$_OG_H" -gt 0 ]; then',
  '  _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); _OG_F=$(mktemp 2>/dev/null || echo "/tmp/owlgate-b64-$$")',
  '  if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?',
  '  else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi',
  '  if command -v gzip >/dev/null 2>&1; then gzip -c <"$_OG_T" | base64 | tr -d "\\r\\n" >"$_OG_F"; _OG_ENC=gzb64; _OG_BG="$_OG_GZB64"',
  '  else base64 <"$_OG_T" | tr -d "\\r\\n" >"$_OG_F"; _OG_ENC=b64; _OG_BG="$_OG_B64"; fi; rm -f "$_OG_T"',
  '  _OG_LEN=$(wc -c <"$_OG_F" | tr -d " \\t\\r\\n")',
  `  if [ "\${_OG_LEN:-0}" -le ${CHUNK_INLINE_MAX_B64_CHARS} ]; then`,
  '    printf "\\n%s%s\\n" "@@OG" "$_OG_BG"; fold -w 100 <"$_OG_F"; rm -f "$_OG_F"; printf "\\n%s%s %s\\n" "@@OG" "$_OG_END" "$_OG_RC"',
  '  else',
  '    _OG_D="${TMPDIR:-/tmp}"; find "$_OG_D" -maxdepth 1 -name "og-c-*.b64" -mmin +10 -delete 2>/dev/null || true',
  '    _OG_K=$(od -An -tx1 -N8 /dev/urandom 2>/dev/null | tr -d " \\n")',
  '    [ -n "$_OG_K" ] || _OG_K=$(printf "%08x%08x" "$$" "$(date +%s 2>/dev/null || echo 1)")',
  '    if mv -f "$_OG_F" "$_OG_D/og-c-$_OG_K.b64"; then',
  '      printf "\\n%s%s %s %s %s %s\\n%s%s %s\\n" "@@OG" "$_OG_CHK" "$_OG_LEN" "$_OG_RC" "$_OG_ENC" "$_OG_K" "@@OG" "$_OG_END" "$_OG_RC"',
  '    else rm -f "$_OG_F"; printf "\\n%s%s %s\\n" "@@OG" "$_OG_END" "$_OG_RC"; fi',
  '  fi',
  'else printf "\\n%s%s 127\\n" "@@OG" "$_OG_ERR"; fi',
];

export function buildPairedEnvCommand(args: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, beginGzSuffix, chunkedSuffix, endSuffix, errSuffix] = [
    `-BEGIN-B64${suffix}`, `-BEGIN-GZB64${suffix}`, `-CHUNKED${suffix}`, `-END${suffix}`, `-ERR${suffix}`,
  ];
  if (isWindows) {
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(",");
    const allowChunk = LARGE_OUTPUT_COMMANDS.has(args[0] ?? "");
    const emitBlock = allowChunk
      ? [
          `if($z.Length -le ${CHUNK_INLINE_MAX_B64_CHARS}){`,
          `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"`,
          `}else{$k=[Guid]::NewGuid().ToString("N");`,
          `[IO.File]::WriteAllText("$env:TEMP\\og-c-$k.b64",$z);`,
          `"@@OG"+"${chunkedSuffix} $($z.Length) $rc gzb64 $k";"@@OG"+"${endSuffix} $rc"}`,
        ].join("")
      : `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"`;
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$a=@(${psArgs});$x=Test-Path $b;$r=$null;$rc=127;`,
      `if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `if($null -eq $r){"@@OG"+"${errSuffix} 127";return};`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes($r);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      emitBlock,
    ].join("");
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    [
      `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N="";`,
      `for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null);`,
      `do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    ].join(" "),
    [
      `if [ -z "\${_OG_S:-}" ] || [ ! -f "$_OG_S" ] || [ -L "$_OG_S" ]; then _OG_SD="$HOME/.local/state/owlgate"; _OG_ST=""; _OG_DEST="";`,
      `if [ ! -L "$_OG_SD" ] && mkdir -p "$_OG_SD" 2>/dev/null && [ ! -L "$_OG_SD/.og-sync-runner-v1.sh" ]; then`,
      `_OG_ST=$(umask 077; mktemp "$_OG_SD/.og-sync.XXXXXX" 2>/dev/null || true);`,
      `[ -n "$_OG_ST" ] && _OG_DEST="$_OG_SD/.og-sync-runner-v1.sh"; fi;`,
      `[ -n "$_OG_ST" ] || _OG_ST=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-sync.XXXXXXXX" 2>/dev/null || true);`,
      `if [ -n "$_OG_ST" ] && [ ! -L "$_OG_ST" ]; then cat <<'__OG_SYNC_EOF__' >"$_OG_ST"`,
    ].join(" "),
    ...POSIX_SYNC_RUNNER_LINES,
    `__OG_SYNC_EOF__`,
    [
      `chmod 600 "$_OG_ST" 2>/dev/null || true;`,
      `if [ -n "$_OG_DEST" ] && [ ! -L "$_OG_DEST" ] && mv -f "$_OG_ST" "$_OG_DEST" 2>/dev/null; then _OG_S="$_OG_DEST"; else _OG_S="$_OG_ST"; fi;`,
      `else _OG_S=""; fi; fi`,
    ].join(" "),
    [
      `export _OG_S _OG_N;`,
      `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then sh "$_OG_S" '${beginSuffix}' '${endSuffix}' ${shArgs};`,
      `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
    ].join(" "),
  ].join("\n");
}

export function buildPairedEnvSendCommands(
  args: readonly string[],
  isWindows: boolean,
  opts: { readonly nonce?: string } = {},
): readonly string[] {
  if (isWindows) return [buildPairedEnvCommand(args, true, opts)];
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, endSuffix, reinitSuffix] = [`-BEGIN-B64${suffix}`, `-END${suffix}`, `-REINIT${suffix}`];
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const inlineCmd = [
    `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then`,
    `sh "$_OG_S" '${beginSuffix}' '${endSuffix}' ${shArgs};`,
    `else printf '\\n%s%s\\n%s%s 97\\n' '@@OG' '${reinitSuffix}' '@@OG' '${endSuffix}'; fi`,
  ].join(" ");
  if (
    !inlineCmd.includes("\n") &&
    !inlineCmd.includes("\r") &&
    Buffer.byteLength(inlineCmd, "utf8") <= POSIX_SEND_MAX_INLINE_BYTES
  ) {
    return [inlineCmd];
  }

  const evalB64 = Buffer.from(`set -- ${shArgs}\n`, "utf8").toString("base64");
  const evalB64Len = evalB64.length;
  const evalB64Sha = createHash("sha256").update(evalB64, "utf8").digest("hex");
  const lines: string[] = [];
  for (let off = 0; off < evalB64.length; off += POSIX_SEND_B64_CHUNK_CHARS) {
    const slice = evalB64.slice(off, off + POSIX_SEND_B64_CHUNK_CHARS);
    if (off === 0) {
      lines.push(
        `_OG_A=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-a.XXXXXXXX" 2>/dev/null || true); [ -n "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${slice}' >>"$_OG_A"`,
      );
    } else {
      lines.push(`[ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${slice}' >>"$_OG_A"`);
    }
  }
  lines.push(
    [
      `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ] && [ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ]; then`,
      `sh "$_OG_S" '${beginSuffix}' '${endSuffix}' --og-eval-b64 "$_OG_A" ${evalB64Len} ${evalB64Sha};`,
      `else rm -f "\${_OG_A:-}" 2>/dev/null || true;`,
      `printf '\\n%s%s\\n%s%s 97\\n' '@@OG' '${reinitSuffix}' '@@OG' '${endSuffix}'; fi`,
    ].join(" "),
  );
  return lines;
}

export function buildChunkSliceCommand(
  token: string, offset: number, length: number, isWindows: boolean,
  opts: { readonly nonce?: string; readonly cleanup?: boolean } = {},
): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const [safeOff, safeLen] = [Math.max(0, Math.floor(offset)), Math.max(1, Math.floor(length))];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [sliceSuffix, endSuffix, errSuffix] = [`-SLICE${suffix}`, `-END${suffix}`, `-ERR${suffix}`];
  if (isWindows) {
    const clean = opts.cleanup
      ? `;Remove-Item $f -Force -EA 0;Get-ChildItem "$env:TEMP\\og-c-*.b64" -EA 0|Where-Object{$_.LastWriteTime -lt (Get-Date).AddMinutes(-10)}|Remove-Item -Force -EA 0`
      : "";
    return [
      `$f="$env:TEMP\\og-c-${token}.b64";if(!(Test-Path $f)){"@@OG"+"${errSuffix} 404";return};`,
      `$s=[IO.File]::ReadAllText($f);$c=$s.Substring(${safeOff},[Math]::Min(${safeLen},[Math]::Max(0,$s.Length-${safeOff})));`,
      `"@@OG"+"${sliceSuffix}";($c -split "(.{100})") -ne "";"@@OG"+"${endSuffix} 0"${clean}`,
    ].join("");
  }
  const clean = opts.cleanup ? 'rm -f "$_OG_F"; ' : "";
  return [
    `_OG_F="\${TMPDIR:-/tmp}/og-c-${token}.b64"`,
    `if [ ! -f "$_OG_F" ]; then printf '\\n%s%s 404\\n' '@@OG' '${errSuffix}'; else printf '\\n%s%s\\n' '@@OG' '${sliceSuffix}'; tail -c +${safeOff + 1} "$_OG_F" | head -c ${safeLen} | fold -w 100; ${clean}printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'; fi`,
  ].join("; ");
}

export function buildChunkCleanupCommand(token: string, isWindows: boolean, opts: { readonly nonce?: string } = {}): string {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const endSuffix = `-END${opts.nonce ? `:${opts.nonce}` : ""}`;
  return isWindows
    ? `Remove-Item "$env:TEMP\\og-c-${token}.b64" -Force -EA 0;"@@OG"+"${endSuffix} 0"`
    : `rm -f "\${TMPDIR:-/tmp}/og-c-${token}.b64"; printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'`;
}

export function buildPairedBatchConfigPathCommand(
  paths: readonly string[], isWindows: boolean, opts: { readonly nonce?: string } = {},
): string {
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, beginGzSuffix, endSuffix, errSuffix] = [`-BEGIN-B64${suffix}`, `-BEGIN-GZB64${suffix}`, `-END${suffix}`, `-ERR${suffix}`];
  if (isWindows) {
    const psPaths = paths.map((p) => `'${p.replace(/'/g, "''")}'`).join(",");
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$x=Test-Path $b;if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `$ps=@(${psPaths});$o=@();for($i=0;$i -lt $ps.Count;$i++){$a=@('config','path','--scope','repo','--repo-root',$ps[$i],'--json');$r=$null;$rc=127;`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `$o+=@{i=$i;rc=$rc;raw=if($null -eq $r){''}else{$r}}};`,
      `$j=@{schema_version=1;ok=$true;command='config';protocol_version=1;data=@{results=@($o)}}|ConvertTo-Json -Compress -Depth 6;`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes($j);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} 0"`,
    ].join("");
  }
  const pathsB64 = Buffer.from(JSON.stringify(paths), "utf8").toString("base64");
  const nodeScript = [
    `const fs=require('fs'),cp=require('child_process');`,
    `const b=process.env._OG_B||'',useB=process.env._OG_USE_B==='1'&&Boolean(b&&fs.existsSync(b));`,
    `const ps=JSON.parse(Buffer.from(process.argv[1],'base64').toString('utf8'));`,
    `const res=ps.map((p,i)=>{const a=[...(useB?[b]:[]),'config','path','--scope','repo','--repo-root',p,'--json'];const r=cp.spawnSync(useB?process.execPath:'owlgate',a,{encoding:'utf8',env:{...process.env,NODE_USE_ENV_PROXY:'1'},timeout:8000});return{i,rc:r.status===null?1:r.status,raw:r.stdout||''};});`,
    `const out=Buffer.from(JSON.stringify({schema_version:1,ok:true,command:'config',protocol_version:1,data:{results:res}})).toString('base64');`,
    `process.stdout.write('\\n@@OG${beginSuffix}\\n'+out.replace(/(.{100})/g,'$1\\n')+'\\n@@OG${endSuffix} 0\\n');`,
  ].join("");
  const escapedJs = nodeScript.replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"; export _OG_B;`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi;`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_USE_B=1 "$_OG_N" -e '${escapedJs}' '${pathsB64}';`,
    `elif command -v owlgate >/dev/null 2>&1; then _OG_BN="\${_OG_N:-}"; if [ -z "$_OG_BN" ] || [ ! -x "$_OG_BN" ]; then _OG_BN=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && { _OG_BN="$c"; break; }; done; fi;`,
    `if [ -n "$_OG_BN" ] && [ -x "$_OG_BN" ]; then _OG_USE_B=0 "$_OG_BN" -e '${escapedJs}' '${pathsB64}'; else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi;`,
    `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`,
  ].join(" ");
}

export function chunkBatchConfigPathPaths(paths: readonly string[], isWindows: boolean): readonly (readonly string[])[] {
  if (paths.length === 0) return [];
  if (!isWindows) {
    const out: string[][] = [];
    for (let i = 0; i < paths.length; i += MAX_POSIX_BATCH_ROOT_PATHS) out.push(paths.slice(i, i + MAX_POSIX_BATCH_ROOT_PATHS));
    return out;
  }
  const out: string[][] = [];
  let cur: string[] = [];
  for (const p of paths) {
    const cand = [...cur, p];
    if (cur.length > 0 && (cand.length > MAX_POSIX_BATCH_ROOT_PATHS || !wrapWindowsHostApiCommand(buildPairedBatchConfigPathCommand(cand, true, { nonce: "00000000" })))) {
      out.push(cur);
      cur = [p];
    } else cur = cand;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

export function parseBatchConfigPathResults(paths: readonly string[], payload: unknown): Map<string, RemoteCliResult> | null {
  if (!isPlainObject(payload) || !isPlainObject(payload["data"])) return null;
  const rawResults = payload["data"]["results"];
  const rows = Array.isArray(rawResults) ? rawResults : isPlainObject(rawResults) ? [rawResults] : null;
  if (!rows) return null;
  const out = new Map<string, RemoteCliResult>();
  for (const row of rows) {
    if (!isPlainObject(row)) continue;
    const idx = typeof row["i"] === "number" && Number.isInteger(row["i"]) ? row["i"] : -1;
    const path = idx >= 0 && idx < paths.length ? paths[idx] : undefined;
    if (!path) continue;
    let parsed: unknown = row["output"] ?? null;
    if (parsed === null && typeof row["raw"] === "string" && row["raw"].trim()) {
      try { parsed = JSON.parse(row["raw"].trim()); } catch { parsed = null; }
    }
    if (parsed === null) { out.set(path, { ok: false, output: null }); continue; }
    const checked = validateCliOutput(parsed);
    if (!checked.ok) { out.set(path, { ok: false, output: null }); continue; }
    const rc = typeof row["rc"] === "number" ? row["rc"] : (checked.value.ok ? 0 : 1);
    const ok = rc === 0 && checked.value.ok;
    out.set(path, { ok, output: checked.value, ...(ok ? {} : { error: checked.value.error?.message ?? "Remote command failed." }) });
  }
  return out;
}
