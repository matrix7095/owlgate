import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import { cleanTerminalLine } from "../terminal-frames.js";
import { extractExecErrorDetail, isExecTimeoutError, runOrcaJsonAsync } from "./local-cli.js";
import {
  closeSyncTerminalForEnv, enqueueEnvCommand, envState, envWorktreeCache, getRuntimePluginVersion,
  inFlightSyncTerminals, isSyncAborted, resolvePluginRoot, subTermArgs, trackClose, trimOpt,
} from "./state.js";
import { createTrackedSubprocessTerminal, pollSubprocessTerminal } from "./terminal-helpers.js";
import {
  BUNDLED_CLI_OPTIONAL_FILES, BUNDLED_CLI_REQUIRED_FILES, INSTALL_ERR_RE, INSTALL_OK_RE,
  INSTALL_READY_MARKER, INSTALL_TITLE, PAYLOAD_BEGIN_MARKER, PAYLOAD_END_MARKER, SAFE_RESUME_SESSION_ID_RE,
  SHA256_HEX_RE, type BundledCliPayload, type RunOrcaJsonFn,
} from "./types.js";
import { resolvePairedEnvWorktreeAsync } from "./worktrees.js";

export const resolveInstallChunkSize = (orcaBin: string, explicitChunkSize?: number, platform: NodeJS.Platform = process.platform): number =>
  explicitChunkSize !== undefined ? Math.max(256, explicitChunkSize) : platform === "win32" ? (/\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? 6_000 : 24_000) : 32_000;

const REMOTE_BUNDLED_INSTALLER_JS = [
  String.raw`const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),payloadFile=process.argv[2],nodeBin=process.execPath,isWin=process.platform==="win32";`,
  String.raw`const installRoot=isWin?path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),"AppData","Local"),"owlgate"):path.join(os.homedir(),".local","share","owlgate");`,
  String.raw`const suffix=process.pid+"-"+Math.random().toString(36).slice(2,10),staging=path.join(installRoot,".staging-"+suffix),backup=path.join(installRoot,".backup-"+suffix),lockFile=path.join(installRoot,".install.lock");`,
  String.raw`const allowed=new Set(["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml",` +
    String.raw`"prompts/reviewer.md","prompts/oracle-plan.md","prompts/oracle-decide.md","prompts/oracle-arbitrate.md",` +
    String.raw`"policy/rubrics/reviewer-lean-diff.md","policy/rubrics/reviewer-new-comments.md","policy/rubrics/oracle-plan-sharpen.md","policy/rubrics/oracle-decide-premortem.md","policy/rubrics/responsibility-ledger.md"]),` +
    String.raw`required=["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml"];`,
  String.raw`const rm=(p,rec)=>{try{fs.rmSync(p,rec?{recursive:true,force:true}:{force:true})}catch{}},hasMarkerLine=(t,m,ci)=>t.split(/\r?\n/).some(l=>(ci?l.trim().toLowerCase():l.trim())===(ci?m.toLowerCase():m));`,
  String.raw`const assertNotSymlink=(target,kind,msg)=>{try{const st=fs.lstatSync(target);if(st.isSymbolicLink()||(kind==="dir"?!st.isDirectory():!st.isFile()))throw new Error(msg)}catch(e){if(!e||e.code!=="ENOENT")throw e}};`,
  String.raw`const swapped=[];let committed=false,restoreFailed=false,lockAcquired=false,shimTmp=null,shimBakPath=null,shimPreserved=false;`,
  String.raw`const cleanup=k=>{if(shimTmp)rm(shimTmp,false);if(!k){rm(backup,true);if(shimBakPath)rm(shimBakPath,false)}rm(staging,true);if(lockAcquired){lockAcquired=false;rm(lockFile,false)}};`,
  String.raw`const swapIn=(src,dst,bak,isShim)=>{let hadPrev=false;if(fs.existsSync(dst)){if(!isShim)fs.mkdirSync(path.dirname(bak),{recursive:true});` +
    String.raw`fs.renameSync(dst,bak);hadPrev=true;if(isShim)shimBakPath=bak}try{fs.renameSync(src,dst);if(isShim)shimTmp=null;` +
    String.raw`swapped.push({dst,bak,hadPrev})}catch(err){if(hadPrev){try{fs.renameSync(bak,dst);if(isShim)shimBakPath=null}catch{restoreFailed=true}}throw err}};`,
  String.raw`try{`,
  String.raw`const parsed=JSON.parse(fs.readFileSync(payloadFile,"utf8"));if(!parsed||typeof parsed!=="object"||!parsed.files||typeof parsed.files!=="object")throw new Error("Invalid bundle payload");`,
  String.raw`for(const req of required)if(typeof parsed.files[req]!=="string")throw new Error("Missing "+req);`,
  String.raw`const entries=Object.entries(parsed.files);for(const[rel,content]of entries)if(!allowed.has(rel)||typeof content!=="string")throw new Error("Unexpected file "+rel);`,
  String.raw`assertNotSymlink(installRoot,"dir","Install root is not a directory");fs.mkdirSync(installRoot,{recursive:true});`,
  String.raw`if(fs.existsSync(lockFile)){let stale=false;try{const rawPid=fs.readFileSync(lockFile,"utf8").trim(),lp=Number.parseInt(rawPid,10);` +
    String.raw`if(!rawPid||!Number.isFinite(lp)||lp<=0)stale=true;else{try{process.kill(lp,0)}catch(ke){if(ke&&ke.code==="ESRCH")stale=true}}` +
    String.raw`if(!stale){const lst=fs.lstatSync(lockFile);if(lst&&typeof lst.mtimeMs==="number"&&Date.now()-lst.mtimeMs>600000)stale=true}}` +
    String.raw`catch{stale=true}if(stale)rm(lockFile,false);else throw new Error("Another OwlGate install is already in progress")}`,
  String.raw`try{fs.writeFileSync(lockFile,String(process.pid),{encoding:"utf8",flag:"wx"});lockAcquired=true}catch(le){if(!le||le.code!=="EEXIST")rm(lockFile,false);throw le}`,
  String.raw`for(const sub of new Set(entries.map(([rel])=>rel.split("/")[0])))assertNotSymlink(path.join(installRoot,sub),"dir","Target path is not a directory: "+sub);`,
  String.raw`for(const[rel]of entries)assertNotSymlink(path.join(installRoot,...rel.split("/")),"file","Target file is not a regular file: "+rel);`,
  String.raw`fs.mkdirSync(staging,{recursive:true});for(const[rel,content]of entries){const stg=path.join(staging,...rel.split("/"));fs.mkdirSync(path.dirname(stg),{recursive:true});fs.writeFileSync(stg,content,"utf8")}`,
  String.raw`if(!isWin)fs.chmodSync(path.join(staging,"bin","owlgate.mjs"),0o755);`,
  String.raw`fs.mkdirSync(backup,{recursive:true});for(const[rel]of entries){const parts=rel.split("/"),dst=path.join(installRoot,...parts);fs.mkdirSync(path.dirname(dst),{recursive:true});swapIn(path.join(staging,...parts),dst,path.join(backup,...parts),false)}`,
  String.raw`const bundle=path.join(installRoot,"bin","owlgate.bundle.mjs"),shimDir=isWin?installRoot:path.join(os.homedir(),".local","bin"),shim=path.join(shimDir,isWin?"owlgate.cmd":"owlgate"),marker=isWin?"rem owlgate-plugin-shim":"# owlgate-plugin-shim";`,
  String.raw`if(!isWin)fs.mkdirSync(shimDir,{recursive:true});`,
  String.raw`let exists=false,managed=true;try{const st=fs.lstatSync(shim);exists=true;managed=!st.isSymbolicLink()&&st.isFile()&&hasMarkerLine(fs.readFileSync(shim,"utf8"),marker,isWin)}catch(e){if(!e||e.code!=="ENOENT"){exists=true;managed=false}}`,
  String.raw`if(exists&&!managed)shimPreserved=true;else{const q=s=>"'"+s.replace(/'/g,"'\\''")+"'",` +
    String.raw`desired=isWin?"@echo off\r\n"+marker+"\r\nsetlocal\r\nset \"NODE_USE_ENV_PROXY=1\"\r\n\""+nodeBin+"\" \""+bundle+"\" %*\r\n":` +
    String.raw`"#!/bin/sh\n"+marker+"\nNODE_USE_ENV_PROXY=1 exec "+q(nodeBin)+" "+q(bundle)+" \"$@\"\n";` +
    String.raw`shimTmp=path.join(shimDir,".owlgate-shim-"+suffix);if(!isWin){fs.writeFileSync(shimTmp,desired,{encoding:"utf8",mode:0o755});` +
    String.raw`fs.chmodSync(shimTmp,0o755)}else fs.writeFileSync(shimTmp,desired,"utf8");swapIn(shimTmp,shim,path.join(shimDir,".owlgate-shim-bak-"+suffix),true)}`,
  String.raw`committed=true;}catch(err){if(!committed)for(let i=swapped.length-1;i>=0;i-=1){const s=swapped[i];` +
    String.raw`if(s.hadPrev){try{fs.renameSync(s.bak,s.dst)}catch{try{fs.rmSync(s.dst,{force:true});fs.renameSync(s.bak,s.dst)}catch{restoreFailed=true}}}else rm(s.dst,false)}` +
    String.raw`cleanup(restoreFailed);const msg=(err&&err.message?err.message:String(err))+(restoreFailed?" (backup retained at "+backup+")":"");` +
    String.raw`process.stdout.write("\n@@OG"+"-INSTALL-ERR "+msg.replace(/[\r\n]+/g," ")+"\n");process.exit(1)}`,
  String.raw`cleanup(false);process.stdout.write("\n@@OG"+"-INSTALL-OK"+(shimPreserved?" SHIM-PRESERVED":"")+"\n");process.exit(0);`,
].join("\n");

const REMOTE_BOOTSTRAP_LINES = [
  'const R=require,f=R("fs"),H=process.argv.at(-1),B="@@OG"+"-PAYLOAD-BEGIN",E="@@OG"+"-PAYLOAD-END";',
  'let b="",d=0,F=e=>{if(!d){d=1;process.stdout.write("\\n@@OG"+"-INSTALL-ERR "+String(e&&e.message||e).replace(/\\s+/g," ")+"\\n");process.exit(1)}};',
  "try{if(process.stdin.isTTY&&process.stdin.setRawMode)process.stdin.setRawMode(true)}catch{}",
  'process.stdin.setEncoding("utf8").on("data",k=>{if(d)return;b+=k;if(b.length>1e7)return F("limit");const j=b.indexOf(E);if(j<0)return;d=1;let t="",r=1;',
  'try{const i=b.indexOf(B);if(i<0||i>j)throw"delims";const g=Buffer.from(b.slice(i+B.length,j).replace(/\\x1b\\[[0-9;?]*[ -/]*[@-~]/g,"").replace(/[^A-Za-z0-9+/=]/g,""),"base64");',
  'if(R("crypto").createHash("sha256").update(g).digest("hex")!==H)throw"Payload SHA-256 mismatch";',
  'const u=R("zlib").gunzipSync(g);t=f.mkdtempSync(R("os").tmpdir()+"/og-");f.writeFileSync(t+"/i.cjs",JSON.parse(u).installer);f.writeFileSync(t+"/p.json",u);',
  'r=R("child_process").spawnSync(process.execPath,[t+"/i.cjs",t+"/p.json"],{stdio:"inherit"}).status??1}catch(e){d=0;return F(e)}finally{if(t)f.rmSync(t,{recursive:true,force:true})}process.exit(r)}).on("end",()=>F("eof"));',
  'process.stdout.write("\\n@@OG"+"-INSTALL-READY\\n");',
] as const;

export function packBundledCliPayload(pluginRoot = resolvePluginRoot()): { readonly ok: true; readonly payload: BundledCliPayload } | { readonly ok: false; readonly error: string } {
  const [files, fileNames] = [{} as Record<string, string>, [] as string[]];
  for (const [list, req] of [[BUNDLED_CLI_REQUIRED_FILES, true], [BUNDLED_CLI_OPTIONAL_FILES, false]] as const) {
    for (const rel of list) {
      const abs = join(pluginRoot, ...rel.split("/"));
      if (!existsSync(abs)) { if (req) return { ok: false, error: `Bundled CLI file not found in plugin: ${rel}` }; continue; }
      files[rel] = readFileSync(abs, "utf8"); fileNames.push(rel);
    }
  }
  const gz = gzipSync(Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"), { level: 9 });
  return { ok: true, payload: { version: getRuntimePluginVersion(), sha256: createHash("sha256").update(gz).digest("hex"), base64: gz.toString("base64"), fileNames } };
}

export function buildCliInstallCommand(isWindows: boolean, expectedSha256: string): string {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  if (isWindows) {
    return [
      `try { $ErrorActionPreference = "Stop";`,
      `$nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source;`,
      `$nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]");`,
      `if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" };`,
      `$r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)";`,
      `New-Item -ItemType Directory -Force -Path $boot | Out-Null;`,
      `try { $code = '${REMOTE_BOOTSTRAP_LINES.join(" ")}';`,
      `Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii;`,
      `& $nodeBin "$boot\\boot.cjs" "${sha}";`,
      `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`,
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot }`,
      `} catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`,
    ].join(" ");
  }
  return [
    `N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { N="$c"; break; }; done`,
    `if [ -z "$N" ]; then printf '\\n%s%s Node >= 24 required\\n' '@@OG' '-INSTALL-ERR'; else`,
    `stty -echo -icanon 2>/dev/null || true`, `"$N" -e '${REMOTE_BOOTSTRAP_LINES.join("\n")}' "${sha}"`, `fi`,
  ].join("\n");
}

export async function installCliOnPairedEnv(
  envName: string, opts: { readonly orcaBin?: string; readonly timeoutMs?: number; readonly pluginRoot?: string; readonly chunkSize?: number; readonly locale?: SupportedLocale } = {},
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const o = { locale: opts.locale ?? DEFAULT_LOCALE };
  const packed = packBundledCliPayload(opts.pluginRoot);
  if (!packed.ok) return { ok: false, message: packed.error };
  const [{ payload }, deadline, startEpoch, abortMsg] = [packed, Date.now() + (opts.timeoutMs ?? 90_000), envState.syncTerminalEpoch, `Plugin unloaded; cancelled CLI installation on ${envName}.`];
  if (envState.syncTransportDeactivated) return { ok: false, message: abortMsg };
  return enqueueEnvCommand(envName, async () => {
    const assertActive = () => { if (isSyncAborted(startEpoch)) throw new Error(abortMsg); };
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    closeSyncTerminalForEnv(envName);
    const [orcaBin, wt] = [opts.orcaBin ?? resolveOrcaCliBin(), await resolvePairedEnvWorktreeAsync(opts.orcaBin ?? resolveOrcaCliBin(), envName)];
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    if (!wt) return { ok: false, message: m.worker_remote_cli_no_workspace({ envName }, o) };

    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) return { ok: false, message: m.worker_remote_cli_install_timeout({ envName }, o) };
      handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title: INSTALL_TITLE, command: buildCliInstallCommand(wt.isWindows, payload.sha256), timeoutMs: Math.min(12_000, createBudget), runJson: runOrcaJsonAsync });
    } catch (err) { envWorktreeCache.delete(envName); return { ok: false, message: m.worker_remote_cli_open_term_failed({ envName, detail: extractExecErrorDetail(err) }, o) }; }
    if (!handle) { envWorktreeCache.delete(envName); return { ok: false, message: m.worker_remote_cli_no_handle({ envName }, o) }; }

    const accumulated: string[] = [];
    const pollState: { cursor: number | null; rewound: boolean } = { cursor: null, rewound: false };
    const pollFor = (pred: (line: string) => boolean, pollDeadline: number) =>
      pollSubprocessTerminal({
        orcaBin,
        envName,
        handle,
        runJson: runOrcaJsonAsync,
        accumulated,
        state: pollState,
        rewindInitialCursor: null,
        isDone: (lines) => lines.some((raw) => pred(cleanTerminalLine(raw).trim())),
        deadline: pollDeadline,
        pollIntervalMs: 350,
        sleepStep: (a) => (a === 0 ? 100 : a === 1 ? 200 : 350),
        checkAborted: assertActive,
      });

    try {
      assertActive();
      const { done: ready } = await pollFor((t) => t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t), Math.min(deadline, Date.now() + 20_000));
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) return { ok: false, message: m.worker_remote_cli_install_failed({ envName, detail: earlyErr.trim() }, o) };
      if (!ready) return { ok: false, message: m.worker_remote_cli_installer_timeout({ envName }, o) };

      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);
      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        assertActive();
        const [remainingMs, timeoutErr] = [deadline - Date.now(), m.worker_remote_cli_transfer_timeout({ envName, chunk: String(chunkIdx), total: String(totalChunks) }, o)];
        if (remainingMs <= 0) return { ok: false, message: timeoutErr };
        let sent: Record<string, unknown>;
        try { sent = await runOrcaJsonAsync(orcaBin, subTermArgs("send", envName, handle, "--text", framedPayload.slice(i, i + chunkSize)), Math.min(25_000, remainingMs)); }
        catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) return { ok: false, message: timeoutErr };
          return { ok: false, message: m.worker_remote_cli_transfer_failed({ envName, chunk: String(chunkIdx), total: String(totalChunks), detail: extractExecErrorDetail(err) }, o) };
        }
        if (sent?.["ok"] === false) return { ok: false, message: m.worker_remote_cli_transfer_failed({ envName, chunk: String(chunkIdx), total: String(totalChunks), detail: extractExecErrorDetail(sent["error"] ?? "terminal send failed") }, o) };
        if (Date.now() >= deadline) return { ok: false, message: m.worker_remote_cli_install_timeout({ envName }, o) };
      }

      await pollFor((t) => INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t), deadline);
      const okLine = accumulated.map((l) => cleanTerminalLine(l).trim()).find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        return { ok: true, message: okLine.includes("SHIM-PRESERVED") ? m.worker_remote_cli_synced_preserved({ envName, version: payload.version }, o) : m.worker_remote_cli_synced({ envName, version: payload.version }, o) };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return { ok: false, message: errLine ? m.worker_remote_cli_install_failed({ envName, detail: errLine.trim() }, o) : m.worker_remote_cli_install_timeout({ envName }, o) };
    } catch (err) { return { ok: false, message: extractExecErrorDetail(err) }; }
    finally { if (inFlightSyncTerminals.delete(handle)) await trackClose(runOrcaJsonAsync(orcaBin, subTermArgs("close", envName, handle), 6_000)); }
  });
}

const buildRemoteAgentResumeCommand = (agent: string, sessionId: string): string | null => {
  const [cleanId, a] = [sessionId.trim(), agent.trim().toLowerCase()];
  if (!SAFE_RESUME_SESSION_ID_RE.test(cleanId)) return null;
  if (a === "claude") return `claude --resume ${cleanId}`;
  if (a === "codex") return `codex resume ${cleanId}`;
  if (a === "antigravity" || a === "agy") return `agy --resume ${cleanId}`;
  if (a === "opencode") return `opencode --session ${cleanId}`;
  if (a === "pi") return `pi --session ${cleanId}`;
  return null;
};

function normJumpPath(p: string | null | undefined): string {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0]!.toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  return /^[A-Za-z]:(\/|$)/.test(s) ? s.toLowerCase() : s;
}

export async function jumpPairedEnvViaCli(
  envName: string,
  req: { readonly sessionId?: string | null; readonly terminalHandle?: string | null; readonly worktreePath: string; readonly agent?: string | null; readonly running?: boolean; readonly allowResume?: boolean },
  opts: { readonly orcaBin?: string; readonly runJson?: RunOrcaJsonFn; readonly locale?: SupportedLocale } = {},
): Promise<{ readonly ok: boolean; readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error"; readonly message?: string }> {
  const o = { locale: opts.locale ?? DEFAULT_LOCALE };
  const [orcaBin, runJson, wtPath] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync, req.worktreePath.trim()];
  const [targetNorm, targetAgent, targetSession, isOpenOnly] = [normJumpPath(wtPath), (req.agent ?? "").trim().toLowerCase(), (req.sessionId ?? "").trim(), req.allowResume === false || req.running === true];
  const isExplicitResume = req.running === false && req.allowResume === true;
  const resumeCmd = !isOpenOnly && wtPath && targetAgent && targetSession ? buildRemoteAgentResumeCommand(targetAgent, targetSession) : null;
  const trySwitchTerminal = async (handle: string): Promise<boolean> => {
    try {
      const res = await runJson(orcaBin, subTermArgs("switch", envName, handle), 8_000);
      const resObj = isPlainObject(res["result"]) ? res["result"] : null;
      const focusObj = resObj && isPlainObject(resObj["focus"]) ? resObj["focus"] : null;
      return res["ok"] === true && focusObj?.["navigated"] !== false;
    } catch { return false; }
  };
  const directHandle = req.terminalHandle?.trim() || "";
  if (!(isExplicitResume && resumeCmd)) {
    if (directHandle && (await trySwitchTerminal(directHandle))) return { ok: true, mode: "focused" };

    const liveTerms: { readonly handle: string; readonly sessionId: string }[] = [];
    if (wtPath) {
      try {
        const listRes = await runJson(orcaBin, ["terminal", "list", "--environment", envName, "--worktree", `path:${wtPath}`], 8_000);
        const listResult = isPlainObject(listRes["result"]) ? listRes["result"] : null;
        const rawList = listResult && Array.isArray(listResult["terminals"]) ? listResult["terminals"] : [];
        for (const item of rawList) {
          if (!isPlainObject(item)) continue;
          const [handle, title] = [trimOpt(item["handle"]) ?? "", trimOpt(item["title"]) ?? ""];
          if (!handle || /^\[owlgate\b/i.test(title)) continue;
          const itemPath = typeof item["worktreePath"] === "string" ? normJumpPath(item["worktreePath"]) : "";
          if (targetNorm && itemPath && itemPath !== targetNorm) continue;
          liveTerms.push({ handle, sessionId: trimOpt(item["sessionId"]) ?? trimOpt(item["agentSessionId"]) ?? trimOpt(item["externalSessionId"]) ?? "" });
        }
      } catch {}
    }
    if (targetSession && liveTerms.length > 0) {
      const bySession = liveTerms.filter((t) => t.sessionId === targetSession);
      if (bySession.length === 1 && (await trySwitchTerminal(bySession[0]!.handle))) return { ok: true, mode: "focused" };
    }
  }

  let resumeError: string | null = null;
  if (resumeCmd) {
    try {
      const created = await runJson(orcaBin, ["terminal", "create", "--environment", envName, "--worktree", `path:${wtPath}`, "--title", `OwlGate · ${targetAgent}`, "--command", resumeCmd, "--focus"], 12_000);
      if (created?.["ok"] === true) {
        const r = isPlainObject(created["result"]) ? created["result"] : null;
        const term = r && isPlainObject(r["terminal"]) ? r["terminal"] : null;
        const focus = r && isPlainObject(r["focus"]) ? r["focus"] : null;
        const createdHandle = (typeof term?.["handle"] === "string" ? term["handle"] : typeof r?.["handle"] === "string" ? r["handle"] : "").trim();
        if (createdHandle && focus?.["navigated"] !== true) await trySwitchTerminal(createdHandle);
        return { ok: true, mode: "resumed" };
      }
      resumeError = extractExecErrorDetail(created?.["error"] ?? "terminal create failed");
    } catch (err) { resumeError = extractExecErrorDetail(err); }
  }
  if (wtPath) {
    try {
      const act = await runJson(orcaBin, ["worktree", "activate", "--environment", envName, "--worktree", `path:${wtPath}`], 8_000);
      const actRes = isPlainObject(act["result"]) ? act["result"] : null;
      const hw = typeof actRes?.["hostWindow"] === "string" ? actRes["hostWindow"] : undefined;
      if (act?.["ok"] === true && hw && hw !== "none") {
        return {
          ok: true,
          mode: "workspace_focused",
          message: isOpenOnly
            ? m.worker_remote_jump_running_focused({ envName }, o)
            : resumeError
              ? m.worker_remote_jump_focused_resume_err({ envName, detail: resumeError }, o)
              : m.worker_remote_jump_focused({ envName }, o),
        };
      }
    } catch {}
  }
  return {
    ok: false, mode: "workspace_fallback",
    message: resumeError
      ? m.worker_remote_jump_fallback_err({ envName, detail: resumeError }, o)
      : m.worker_remote_jump_fallback({ envName }, o),
  };
}
