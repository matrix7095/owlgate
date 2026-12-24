import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { resolvePluginRoot } from "../../../../adapters/fs/cli-shim.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import { IS_NODE_24, NODES } from "./posix.js";

/**
 * Installs the CLI of this plugin on another host. Nothing is downloaded there: the files are typed into a terminal as one
 * packed text, and the host checks its hash. So both sides always have the same version.
 */
const REQUIRED_FILES = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"] as const;
const OPTIONAL_FILES = [
  "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md",
  "policy/rubrics/reviewer-lean-diff.md", "policy/rubrics/reviewer-new-comments.md",
  "policy/rubrics/oracle-plan-sharpen.md", "policy/rubrics/oracle-decide-premortem.md",
  "policy/rubrics/responsibility-ledger.md",
] as const;

/**
 * Runs on the other host with the unpacked files. It puts every file in place or none: a file that was there is moved aside
 * first and comes back when something fails. A command named `owlgate` that is not ours stays as it is.
 */
const INSTALLER = [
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

/** Waits in the terminal for the payload, checks its hash and starts the installer in it. */
const BOOTSTRAP = [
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

export interface BundledCliPayload { readonly version: string; readonly sha256: string; readonly base64: string; readonly fileNames: readonly string[] }
export function packBundledCliPayload(pluginRoot = resolvePluginRoot()): { readonly ok: true; readonly payload: BundledCliPayload } | { readonly ok: false; readonly error: string } {
  const pathOf = (name: string) => join(pluginRoot, ...name.split("/")), missing = REQUIRED_FILES.find((name) => !existsSync(pathOf(name)));
  if (missing) return { ok: false, error: `Bundled CLI file not found in plugin: ${missing}` };
  const fileNames = [...REQUIRED_FILES, ...OPTIONAL_FILES.filter((name) => existsSync(pathOf(name)))], files = Object.fromEntries(fileNames.map((name) => [name, readFileSync(pathOf(name), "utf8")]));
  const packed = gzipSync(Buffer.from(JSON.stringify({ installer: INSTALLER, files }), "utf8"), { level: 9 });
  return { ok: true, payload: { version: PLUGIN_VERSION, sha256: createHash("sha256").update(packed).digest("hex"), base64: packed.toString("base64"), fileNames } };
}

export function buildCliInstallCommand(isWindows: boolean, expectedSha256: string): string {
  const sha = expectedSha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  if (isWindows) {
    return [
      `try { $ErrorActionPreference = "Stop";`,
      `$nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source;`,
      `$nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]");`,
      `if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" };`,
      `$r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)";`,
      `New-Item -ItemType Directory -Force -Path $boot | Out-Null;`,
      `try { $code = '${BOOTSTRAP.join(" ")}';`,
      `Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii;`,
      `& $nodeBin "$boot\\boot.cjs" "${sha}";`,
      `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`,
      `} finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot }`,
      `} catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`,
    ].join(" ");
  }
  return [
    `N=""; for c in ${NODES}; do [ -x "$c" ] && ${IS_NODE_24} && { N="$c"; break; }; done`,
    `if [ -z "$N" ]; then printf '\\n%s%s Node >= 24 required\\n' '@@OG' '-INSTALL-ERR'; else`,
    `stty -echo -icanon 2>/dev/null || true`, `"$N" -e '${BOOTSTRAP.join("\n")}' "${sha}"`, `fi`,
  ].join("\n");
}
