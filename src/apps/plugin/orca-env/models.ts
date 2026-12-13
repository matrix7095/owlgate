import { randomBytes } from "node:crypto";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { inferModelFamily, isSupportedGateAgent } from "../../../kernel/model-family.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { escapeRegExp, extractMarkedCliJson, isMarkedCommandDone } from "../terminal-frames.js";
import { extractExecErrorDetail, runOrcaJsonAsync } from "./local-cli.js";
import { enqueueEnvCommand, envState, isSyncAborted } from "./state.js";
import { runPairedTerminalOnce } from "./terminal-driver.js";
import { runMarkedHostApiCommand } from "./transport.js";
import {
  FALLBACK_GATE_AGENTS, GATE_EFFORTS, type HostApiRemoteContext, type ModelOptionView,
  type OrcaModelListRaw, type RunOrcaJsonFn,
} from "./types.js";
import { resolvePairedEnvViaHostApi, resolvePairedEnvWorktreeAsync } from "./worktrees.js";

export function parseOrcaModelList(agent: string, res: OrcaModelListRaw): ModelOptionView[] {
  if (!res.ok) return [];
  const [out, seen] = [[] as ModelOptionView[], new Set<string>()];
  for (const m of res.result?.models ?? []) {
    const model = (typeof m["id"] === "string" ? m["id"].trim() : "") || (typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "");
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
    seen.add(model);
    const efforts = Array.isArray(m["efforts"])
      ? Array.from(new Set(m["efforts"].map((e) => (isPlainObject(e) ? e["value"] : undefined)).filter((v): v is "low" | "medium" | "high" | "xhigh" => typeof v === "string" && GATE_EFFORTS.has(v))))
      : undefined;
    out.push({ id: `${agent}/${model}`, agent, model, family: inferModelFamily(model), ...(typeof m["label"] === "string" ? { label: m["label"] } : {}), ...(efforts !== undefined ? { efforts } : {}) });
  }
  return out;
}

export function formatModelCatalogWarning(agent: string, rawMessage: string): string {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) { const dupRe = new RegExp(`^${escapeRegExp(prefix)}\\s*[:：]\\s*`, "i"); while (dupRe.test(cleaned)) cleaned = cleaned.replace(dupRe, "").trim(); }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}

const rawModelErrorText = (err: unknown): string =>
  typeof err === "string" ? err : isPlainObject(err) && typeof err["message"] === "string" ? err["message"] : "orca agent models failed";

function buildRemoteModelsProbeCommand(isWindows: boolean, nonce: string): string {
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
  const qJs = [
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
  ].join("").replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac`,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    [
      `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N";`,
      `elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M="";`,
      `for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null);`,
      `do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    ].join(" "),
    [
      `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}';`,
      `else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$");`,
      `"$_OG_M" -e '${qJs}' >"$_OG_T"; _OG_RC=$?;`,
      `printf '\\n%s%s\\n' '@@OG' '${beginTag}';`,
      `base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T";`,
      `printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`,
    ].join(" "),
  ].join("\n");
}

function parseRemoteModelsProbeJson(jsonText: string): { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string } | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!isPlainObject(parsed)) return null;
    const instErr = typeof parsed["instErr"] === "string" && parsed["instErr"] ? parsed["instErr"] : null;
    const agents = Array.isArray(parsed["agents"]) ? parsed["agents"].filter((a): a is string => typeof a === "string") : [];
    const modelsByAgent = isPlainObject(parsed["modelsByAgent"]) ? parsed["modelsByAgent"] : {};
    const [warnings, models] = [instErr ? [formatModelCatalogWarning("orca", instErr)] : ([] as string[]), [] as ModelOptionView[]];
    for (const agent of agents) {
      const rawVal = modelsByAgent[agent];
      const raw = isPlainObject(rawVal) ? (rawVal as OrcaModelListRaw) : undefined;
      if (!raw?.ok) warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(raw?.error)));
      else models.push(...parseOrcaModelList(agent, raw));
    }
    return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
  } catch { return null; }
}

export async function listModelsViaOrca(
  environment: string | null, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJsonFn = runOrcaJsonAsync, hostCtx: HostApiRemoteContext = {},
): Promise<{ readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string }> {
  const startEpoch = envState.syncTerminalEpoch;
  if (environment && hostCtx.hostApi) {
    if (envState.syncTransportDeactivated) return { models: [] };
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 10_000, { runtimeId: hostCtx.runtimeId ?? null });
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (viaHost.ok) {
      const probed = await runMarkedHostApiCommand({
        hostApi: hostCtx.hostApi,
        envName: environment,
        wt: viaHost.wt,
        buildCmd: (nonce) => buildRemoteModelsProbeCommand(viaHost.wt.isWindows, nonce),
        timeoutMs: 60_000,
        pollIntervalMs: 200,
        startEpoch,
        isReadOnly: true,
        enqueue: true,
        abortMsg: "Plugin unloaded; model discovery cancelled.",
      });
      if (probed) {
        if (!probed.hostRun.ok && !probed.hostRun.fallback && isSyncAborted(startEpoch)) return { models: [] };
        if (probed.hostRun.ok && probed.extracted?.ok) { const parsedRes = parseRemoteModelsProbeJson(probed.extracted.jsonText); if (parsedRes) return parsedRes; }
      }
    }
  }
  if (isSyncAborted(startEpoch)) return { models: [] };
  if (environment) {
    const probedSub = await enqueueEnvCommand(
      `${environment}\0models`,
      async () => {
        if (isSyncAborted(startEpoch)) return null;
        const wt = await resolvePairedEnvWorktreeAsync(orcaBin, environment, runJson);
        if (!wt || isSyncAborted(startEpoch)) return null;
        const nonce = randomBytes(4).toString("hex");
        const probeCmd = buildRemoteModelsProbeCommand(wt.isWindows, nonce);
        const run = await runPairedTerminalOnce(orcaBin, environment, wt, "[owlgate · models]", probeCmd, {
          timeoutMs: 60_000,
          pollIntervalMs: 250,
          reuse: false,
          runJson,
          startEpoch,
          isDone: (lines) => isMarkedCommandDone(lines, nonce),
        });
        if (!run.ok) return null;
        const extracted = extractMarkedCliJson(run.lines, { nonce });
        if (!extracted.ok) return null;
        return parseRemoteModelsProbeJson(extracted.jsonText);
      },
      "low",
    ).catch(() => null);
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (probedSub) return probedSub;
  }
  if (isSyncAborted(startEpoch)) return { models: [] };

  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents: readonly string[] = FALLBACK_GATE_AGENTS;
  const warnings: string[] = [];
  try {
    const installed = await runJson(orcaBin, ["agent", "installed", ...envArgs], environment ? 25_000 : 15_000);
    const resObj = isPlainObject(installed["result"]) ? installed["result"] : null;
    if (installed["ok"] && resObj && Array.isArray(resObj["agents"])) {
      targetAgents = Array.from(new Set(resObj["agents"].map((a) => (isPlainObject(a) && typeof a["id"] === "string" ? a["id"].trim() : "")).filter(isSupportedGateAgent)));
    } else if (installed["ok"] === false) {
      warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(installed["error"] ?? "agent installed failed")));
    }
  } catch (err) { warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(err))); }
  if (targetAgents.length === 0) return warnings.length === 0 ? { models: [] } : { models: [], warnings, error: warnings.join("; ") };

  const models = (await Promise.all(targetAgents.map(async (agent) => {
    try {
      const res = (await runJson(orcaBin, ["agent", "models", "--agent", agent, ...envArgs], environment ? 60_000 : 45_000)) as OrcaModelListRaw;
      if (!res.ok) { warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(res.error))); return []; }
      return parseOrcaModelList(agent, res);
    } catch (err) { warnings.push(formatModelCatalogWarning(agent, extractExecErrorDetail(err))); return []; }
  }))).flat();
  return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
}
