import { STATUS_FRAME_LIMIT } from "../../../../kernel/panel-status.js";

/** PowerShell text that runs the CLI on a Windows host. The CLI runs in Orca's own program there, which must be told to act as Node.js. */
const SETUP = '$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};';
const FIND_NODE = 'if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};';
const RUN = "if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};";
const compress = (variable: string): string =>
  `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes(${variable});$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`;
const linesOf = (variable: string): string => `(${variable} -split "(.{100})") -ne ""`;
/** These may answer with more than a terminal can hold. */
const LARGE_ANSWERS: ReadonlySet<string | undefined> = new Set(["status", "report"]);
const MAX_COMMAND_CHARS = 3_500;

/** Starts a script as one command, for a terminal that does not run PowerShell. Null when it is too long for Windows. */
export function wrapWindowsHostApiCommand(script: string): string | null {
  const command = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
  return command.length <= MAX_COMMAND_CHARS ? command : null;
}

/** Backslashes before a quote are doubled, because the program's own parser reads them after PowerShell. */
const quoteArg = (text: string): string => `'${text.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`;
const print = (tag: string, variable: string, code: string): string => `"@@OG"+"-BEGIN-GZB64${tag}";${linesOf(variable)};"@@OG"+"-END${tag} ${code}"`;

export function windowsCommand(args: readonly string[], tag: string): string {
  const answer = print(tag, "$z", "$rc"), toFile = `$k=[Guid]::NewGuid().ToString("N");[IO.File]::WriteAllText("$env:TEMP\\og-c-$k.b64",$z);"@@OG"+"-CHUNKED${tag} $($z.Length) $rc gzb64 $k";"@@OG"+"-END${tag} $rc"`;
  return [
    SETUP, `$a=@(${args.map(quoteArg).join(",")});$x=Test-Path $b;$r=$null;$rc=127;`, FIND_NODE, RUN,
    `if($null -eq $r){"@@OG"+"-ERR${tag} 127";return};`, compress("$r"),
    LARGE_ANSWERS.has(args[0]) ? `if($z.Length -le ${STATUS_FRAME_LIMIT}){${answer}}else{${toFile}}` : answer,
  ].join("");
}

export function windowsSlice(token: string, offset: number, length: number, tag: string, isLast: boolean): string {
  const clean = ';Remove-Item $f -Force -EA 0;Get-ChildItem "$env:TEMP\\og-c-*.b64" -EA 0|Where-Object{$_.LastWriteTime -lt (Get-Date).AddMinutes(-10)}|Remove-Item -Force -EA 0';
  return [
    `$f="$env:TEMP\\og-c-${token}.b64";if(!(Test-Path $f)){"@@OG"+"-ERR${tag} 404";return};`,
    `$s=[IO.File]::ReadAllText($f);$c=$s.Substring(${offset},[Math]::Min(${length},[Math]::Max(0,$s.Length-${offset})));`,
    `"@@OG"+"-SLICE${tag}";${linesOf("$c")};"@@OG"+"-END${tag} 0"${isLast ? clean : ""}`,
  ].join("");
}
export const windowsCleanup = (token: string, tag: string): string => `Remove-Item "$env:TEMP\\og-c-${token}.b64" -Force -EA 0;"@@OG"+"-END${tag} 0"`;

export function windowsBatch(paths: readonly string[], tag: string): string {
  return [
    SETUP, "$x=Test-Path $b;", FIND_NODE,
    `$ps=@(${paths.map((path) => `'${path.replace(/'/g, "''")}'`).join(",")});$o=@();for($i=0;$i -lt $ps.Count;$i++){$a=@('config','path','--scope','repo','--repo-root',$ps[$i],'--json');$r=$null;$rc=127;`,
    RUN, "$o+=@{i=$i;rc=$rc;raw=if($null -eq $r){''}else{$r}}};",
    "$j=@{schema_version=1;ok=$true;command='config';protocol_version=1;data=@{results=@($o)}}|ConvertTo-Json -Compress -Depth 6;",
    compress("$j"), print(tag, "$z", "0"),
  ].join("");
}
