/** `file` is a shipped bundle, or the path of a panel source. `find` is text of the reference build and must occur there exactly once. */
export interface Defect {
  readonly name: string; readonly scenario: string;
  /** Where the judge must see it. A difference elsewhere can be chance. */
  readonly at: RegExp;
  readonly file: "cli" | "worker" | (string & {}); readonly find: string; readonly replace: string;
}

/** One mistake for each kind of defect that OwlGate had and fixed before. */
export const DEFECTS: readonly Defect[] = [
  { name: "late-result-overwrites", scenario: "review-overtaken-by-skip", at: /^steps\[0\]\.exit$/, file: "cli", find: "let s=this.getCase(n.caseId);if(!Gi(s,t))return Gi(s,n);", replace: "" },
  { name: "approval-of-other-text", scenario: "plan-edited-during-review", at: /^steps\[0\]\.exit$/, file: "cli", find: "(uo(b,Dr,He,M)===null||!uH(P,E))", replace: "!1" },
  { name: "pass-reused-for-other-base", scenario: "review-other-base", at: /^steps\[1\]\.orca/, file: "cli", find: "D.lastReviewedSha===C&&D.baseSha===B&&(N.kind", replace: "D.lastReviewedSha===C&&(N.kind" },
  { name: "unreadable-policy-ignored", scenario: "policy-unreadable", at: /^steps\[2\]\.out\.error\.code$/, file: "cli", find: 'if(N.kind==="unknown")return z("review","PLAN_POLICY_UNAVAILABLE"', replace: 'if(!1)return z("review","PLAN_POLICY_UNAVAILABLE"' },
  { name: "old-status-refused", scenario: "paired-old-status", at: /^steps\[1\]\.value\./, file: "worker", find: 'if (version === void 0) return { kind: "unversioned" };', replace: "" },
  { name: "git-paths-split-by-line", scenario: "review-skip-and-docs", at: /^steps\[0\]\.(exit|out|orca)/, file: "cli", find: 'Fn(Se(e,["--no-optional-locks","diff","-z","--numstat",t,n]))', replace: 'Fn(Se(e,["--no-optional-locks","diff","--numstat",t,n]).replaceAll("\\n","\\0"))' },
  { name: "script-without-deadline", scenario: "presence-script-hangs", at: /^steps\[0\]\.out\.data\.durationMs$/, file: "cli", find: "Math.max(200,Math.min(5e3,e.timeoutMs", replace: "Math.max(6e4,Math.min(5e3,e.timeoutMs" },
  { name: "remote-write-sent-twice", scenario: "paired-lost-reply", at: /^steps\[1\]\.remoteWrites\[1\]/, file: "worker", find: "extracted.reinitRequired || isReadOnly && !chunkTimedOut", replace: "extracted.reinitRequired || !chunkTimedOut" },
  { name: "reviewer-tab-left-open", scenario: "review-pass-and-reuse", at: /^steps\[0\]\.orca/, file: "cli", find: '"worker-release","--environment"', replace: '"worker-show","--environment"' },
  { name: "mail-of-others-collected", scenario: "review-foreign-mail", at: /^steps\[0\]\.mail/, file: "cli", find: "o=i=>!!(i.dispatchId&&t.ownedDispatchIds.has(i.dispatchId))&&i.type", replace: "o=i=>i.type" },
  { name: "own-hook-replaced", scenario: "init-doctor-guidance", at: /^steps\[0\]\.exit$/, file: "cli", find: 'if(to(n,"utf8")!==BR)throw', replace: "if(!1)throw" },
  { name: "temporary-file-left", scenario: "init-doctor-guidance", at: /owlgate-tmp/, file: "cli", find: "FB(s,n)}catch(i)", replace: 'BB(n,t,"utf8")}catch(i)' },
  { name: "models-of-other-host", scenario: "paired-two-hosts", at: /^steps\[6\]\.value\./, file: "worker", find: "force = !!req?.force, cached = ctx.modelCacheByHost.get(targetHost);", replace: "force = !!req?.force, cached = [...ctx.modelCacheByHost.values()][0];" },
  { name: "history-not-trimmed", scenario: "paired-large-status", at: /pipelines\[0\]\.steps/, file: "cli", find: "RL=18e4,SL=16,", replace: "RL=18e6,SL=16," },
  { name: "lease-of-other-repository", scenario: "presence-scope", at: /^steps\[3\]\.out\.data\.activeLease/, file: "cli", find: 'r.find(o=>o.scopeType==="global"', replace: "r.find(o=>!0" },
  { name: "paused-decision-recorded", scenario: "decide-lost-authority-paused", at: /^steps\[1\]\.exit$/, file: "cli", find: 'if(t.getSetting("paused")==="1")return"owlgate dispatches', replace: 'if(!1)return"owlgate dispatches' },
  { name: "online-owner-ignored", scenario: "decide-lost-authority-online-without-lease", at: /^steps\[2\]\.exit$/, file: "cli", find: "if(!r)return[...s.repo?[s.repo]:[],null].some(", replace: "if(!r)return[].some(" },
  { name: "last-budget-used-twice", scenario: "decide-race-for-last-budget", at: /^steps\[1\]\.exit$/, file: "cli", find: "AND expires_at > ? AND used_decisions < max_decisions", replace: "AND expires_at > ?" },
  { name: "release-cannot-read-round", scenario: "back-to-release", at: /^steps\[12\]\.exit$/, file: "cli", find: "attempts:Tt.attempts,base_sha:B,", replace: "attempts:Tt.attempts,base:B," },
  { name: "wrong-attention-count", scenario: "review-pass-and-reuse", at: /attentionCount$/, file: "cli", find: "attentionCount:f.length", replace: "attentionCount:h.length" },
  { name: "panel-card-without-border", scenario: "panel-views", at: /^steps\[0\]\.panel\./, file: "src/apps/plugin/panel/primitives.tsx", find: 'CARD_BASE = { direction: "column", gap: "xs", border: true,', replace: 'CARD_BASE = { direction: "column", gap: "xs",' },
  { name: "panel-asks-wrong-host", scenario: "panel-views", at: /hostId$/, file: "src/apps/plugin/panel/panel-actions.ts", find: "(opts.method, { hostId: actionHost, ...opts.payload,", replace: '(opts.method, { hostId: "local", ...opts.payload,' },
  { name: "remote-path-not-quoted", scenario: "paired-odd-path", at: /^steps\[1\]\.remoteWrites/, file: "worker", find: "`-REINIT${suffix}`], shArgs = fullArgs.map((a) => `'${a.replace(/'/g, \"'\\\\''\")}'`)", replace: "`-REINIT${suffix}`], shArgs = fullArgs.map((a) => `\\\"${a}\\\"`)" },
];
