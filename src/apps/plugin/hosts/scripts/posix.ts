import { createHash } from "node:crypto";
import { STATUS_FRAME_LIMIT } from "../../../../kernel/panel-status.js";

/**
 * Shell text that runs the CLI on a Linux or macOS host and prints its answer between markers. The markers are put together
 * from two parts, so that the echo of the command never looks like the answer.
 */
export const ADD_TO_PATH = 'case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac';
const FIND_BUNDLE = '_OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"';
/** Node.js on the path, or else the one that Orca brought with it. */
export const NODES = '"$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null)';
export const IS_NODE_24 = `"$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null`;
/** Remembered in the terminal, because looking for Node.js takes long. */
const FIND_NODE = `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in ${NODES}; do [ -x "$c" ] && ${IS_NODE_24} && { _OG_N="$c"; break; }; done; fi`;

/** A line that is longer than this is cut off by some shells when it is typed into a terminal. */
export const MAX_LINE_BYTES = 768;
const ARGS_PART_CHARS = 384;

export const quote = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
const printMarker = (suffix: string, code: string): string => `printf '\\n%s%s ${code}\\n' '@@OG' '${suffix}'`;
const askForRunner = (reinit: string, end: string): string => `printf '\\n%s%s\\n%s%s 97\\n' '@@OG' '${reinit}' '@@OG' '${end}'`;

/** Kept in a file on the host, so that later commands are short. Its text is fixed: hosts already hold it under this name. */
const RUNNER = [
  ADD_TO_PATH,
  FIND_BUNDLE,
  '_OG_B64="$1"; _OG_END="$2"; _OG_SFX="${2#-END}"',
  '_OG_GZB64="-BEGIN-GZB64$_OG_SFX"; _OG_CHK="-CHUNKED$_OG_SFX"; _OG_ERR="-ERR$_OG_SFX"; _OG_REINIT="-REINIT$_OG_SFX"',
  'if [ -f "$_OG_B" ] && { [ -z "${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""',
  `  for c in ${NODES}; do`,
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
  `  if [ "\${_OG_LEN:-0}" -le ${STATUS_FRAME_LIMIT} ]; then`,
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

const OPEN_RUNNER = [
  `if [ -z "\${_OG_S:-}" ] || [ ! -f "$_OG_S" ] || [ -L "$_OG_S" ]; then _OG_SD="$HOME/.local/state/owlgate"; _OG_ST=""; _OG_DEST="";`,
  `if [ ! -L "$_OG_SD" ] && mkdir -p "$_OG_SD" 2>/dev/null && [ ! -L "$_OG_SD/.og-sync-runner-v1.sh" ]; then`,
  `_OG_ST=$(umask 077; mktemp "$_OG_SD/.og-sync.XXXXXX" 2>/dev/null || true);`,
  `[ -n "$_OG_ST" ] && _OG_DEST="$_OG_SD/.og-sync-runner-v1.sh"; fi;`,
  `[ -n "$_OG_ST" ] || _OG_ST=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-sync.XXXXXXXX" 2>/dev/null || true);`,
  `if [ -n "$_OG_ST" ] && [ ! -L "$_OG_ST" ]; then cat <<'__OG_SYNC_EOF__' >"$_OG_ST"`,
].join(" ");
const CLOSE_RUNNER = [
  `chmod 600 "$_OG_ST" 2>/dev/null || true;`,
  `if [ -n "$_OG_DEST" ] && [ ! -L "$_OG_DEST" ] && mv -f "$_OG_ST" "$_OG_DEST" 2>/dev/null; then _OG_S="$_OG_DEST"; else _OG_S="$_OG_ST"; fi;`,
  `else _OG_S=""; fi; fi`,
].join(" ");

/** For a new terminal: writes the runner and starts it. */
export function posixCommand(args: readonly string[], tag: string): string {
  return [
    `${ADD_TO_PATH}; ${FIND_BUNDLE}`, FIND_NODE, OPEN_RUNNER, ...RUNNER, "__OG_SYNC_EOF__", CLOSE_RUNNER,
    `export _OG_S _OG_N; if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then sh "$_OG_S" '-BEGIN-B64${tag}' '-END${tag}' ${args.map(quote).join(" ")}; else ${printMarker(`-ERR${tag}`, "127")}; fi`,
  ].join("\n");
}

/** For a terminal in which the runner is already known. Long arguments go through a file, in short lines that the runner checks by their hash. */
export function posixSendLines(args: readonly string[], tag: string): readonly string[] {
  const [begin, end, reinit] = [`-BEGIN-B64${tag}`, `-END${tag}`, `-REINIT${tag}`], words = args.map(quote).join(" ");
  const line = `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ]; then sh "$_OG_S" '${begin}' '${end}' ${words}; else ${askForRunner(reinit, end)}; fi`;
  if (!/[\r\n]/.test(line) && Buffer.byteLength(line, "utf8") <= MAX_LINE_BYTES) return [line];
  const encoded = Buffer.from(`set -- ${words}\n`, "utf8").toString("base64"), hash = createHash("sha256").update(encoded, "utf8").digest("hex");
  const parts = encoded.match(new RegExp(`.{1,${ARGS_PART_CHARS}}`, "g"))!.map((part, i) => i === 0
    ? `_OG_A=$(umask 077; mktemp "\${TMPDIR:-/tmp}/og-a.XXXXXXXX" 2>/dev/null || true); [ -n "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${part}' >>"$_OG_A"`
    : `[ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ] && printf '%s' '${part}' >>"$_OG_A"`);
  return [...parts, [
    `if [ -n "\${_OG_S:-}" ] && [ -f "$_OG_S" ] && [ ! -L "$_OG_S" ] && [ -n "\${_OG_A:-}" ] && [ -f "$_OG_A" ] && [ ! -L "$_OG_A" ]; then`,
    `sh "$_OG_S" '${begin}' '${end}' --og-eval-b64 "$_OG_A" ${encoded.length} ${hash};`,
    `else rm -f "\${_OG_A:-}" 2>/dev/null || true; ${askForRunner(reinit, end)}; fi`,
  ].join(" ")];
}

/** Prints a part of an answer that was too large for the terminal. */
export function posixSlice(token: string, offset: number, length: number, tag: string, isLast: boolean): string {
  return [
    `_OG_F="\${TMPDIR:-/tmp}/og-c-${token}.b64"; if [ ! -f "$_OG_F" ]; then ${printMarker(`-ERR${tag}`, "404")}; else printf '\\n%s%s\\n' '@@OG' '-SLICE${tag}';`,
    `tail -c +${offset + 1} "$_OG_F" | head -c ${length} | fold -w 100; ${isLast ? 'rm -f "$_OG_F"; ' : ""}${printMarker(`-END${tag}`, "0")}; fi`,
  ].join(" ");
}
export const posixCleanup = (token: string, tag: string): string => `rm -f "\${TMPDIR:-/tmp}/og-c-${token}.b64"; ${printMarker(`-END${tag}`, "0")}`;

/** Asks for the config path of many projects in one process. */
export function posixBatch(paths: readonly string[], tag: string): string {
  const script = quote([
    `const fs=require('fs'),cp=require('child_process');`,
    `const b=process.env._OG_B||'',useB=process.env._OG_USE_B==='1'&&Boolean(b&&fs.existsSync(b));`,
    `const ps=JSON.parse(Buffer.from(process.argv[1],'base64').toString('utf8'));`,
    `const res=ps.map((p,i)=>{const a=[...(useB?[b]:[]),'config','path','--scope','repo','--repo-root',p,'--json'];const r=cp.spawnSync(useB?process.execPath:'owlgate',a,{encoding:'utf8',env:{...process.env,NODE_USE_ENV_PROXY:'1'},timeout:8000});return{i,rc:r.status===null?1:r.status,raw:r.stdout||''};});`,
    `const out=Buffer.from(JSON.stringify({schema_version:1,ok:true,command:'config',protocol_version:1,data:{results:res}})).toString('base64');`,
    `process.stdout.write('\\n@@OG-BEGIN-B64${tag}\\n'+out.replace(/(.{100})/g,'$1\\n')+'\\n@@OG-END${tag} 0\\n');`,
  ].join("")), start = `-e ${script} '${Buffer.from(JSON.stringify(paths), "utf8").toString("base64")}'`, missing = printMarker(`-ERR${tag}`, "127");
  return [
    `${ADD_TO_PATH}; ${FIND_BUNDLE}; export _OG_B; ${FIND_NODE};`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_USE_B=1 "$_OG_N" ${start};`,
    `elif command -v owlgate >/dev/null 2>&1; then _OG_BN="\${_OG_N:-}"; if [ -z "$_OG_BN" ] || [ ! -x "$_OG_BN" ]; then _OG_BN=""; for c in ${NODES}; do [ -x "$c" ] && { _OG_BN="$c"; break; }; done; fi;`,
    `if [ -n "$_OG_BN" ] && [ -x "$_OG_BN" ]; then _OG_USE_B=0 "$_OG_BN" ${start}; else ${missing}; fi; else ${missing}; fi`,
  ].join(" ");
}
