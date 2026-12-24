import { ADD_TO_PATH, NODES, quote } from "./posix.js";

/** Asks Orca on another host for the models of every agent, all in one command: each call by itself would cross the network. */
export function buildModelsCommand(isWindows: boolean, nonce: string): string {
  const [beginTag, endTag, errTag] = [`-BEGIN-B64:${nonce}`, `-END:${nonce}`, `-ERR:${nonce}`];
  if (isWindows) {
    return [
      `$ErrorActionPreference="SilentlyContinue";`,
      `if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};`,
      `$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;`,
      `try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){`,
      `$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode','pi')}|select -u)`,
      `}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};`,
      `$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};`,
      `$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}`,
      `catch{$m[$a]=@{ok=$false;error='parse_failed'}}};`,
      `$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}`,
      `|ConvertTo-Json -Depth 10 -Compress)));`,
      `Write-Output("@@OG"+"${beginTag}");`,
      `for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};`,
      `Write-Output("@@OG"+"${endTag} 0")`,
    ].join("");
  }
  const script = [
    'const {execFile}=require("child_process"),S=new Set(["claude","codex","antigravity","opencode","pi"]),',
    'run=(a,t)=>new Promise(r=>execFile("orca",[...a,"--json"],{encoding:"utf8",timeout:t,maxBuffer:16*1024*1024},',
    '(e,o)=>{if(e)return r({ok:false,error:String(e.message||e)});',
    'try{r(JSON.parse(o))}catch(p){r({ok:false,error:String(p.message||p)})}}));',
    '(async()=>{const inst=await run(["agent","installed"],15000);let agents=[],instErr=null;',
    'if(inst&&inst.ok&&inst.result&&Array.isArray(inst.result.agents)){',
    'agents=[...new Set(inst.result.agents.map(x=>typeof x.id==="string"?x.id.trim():"").filter(x=>S.has(x)))]}',
    'else{instErr=inst&&inst.error?String(inst.error.message||inst.error):"agent_installed_failed";agents=["claude","codex"]}',
    'const entries=await Promise.all(agents.map(async a=>[a,await run(["agent","models","--agent",a],25000)]));',
    'process.stdout.write(JSON.stringify({ok:true,agents,instErr,modelsByAgent:Object.fromEntries(entries)}))})()',
  ].join("");
  return [
    ADD_TO_PATH,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    [
      `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N";`,
      `elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M="";`,
      `for c in ${NODES};`,
      `do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    ].join(" "),
    [
      `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}';`,
      `else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$");`,
      `"$_OG_M" -e ${quote(script)} >"$_OG_T"; _OG_RC=$?;`,
      `printf '\\n%s%s\\n' '@@OG' '${beginTag}';`,
      `base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T";`,
      `printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`,
    ].join(" "),
  ].join("\n");
}
