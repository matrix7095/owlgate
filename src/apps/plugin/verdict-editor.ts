export interface OwlGateDocumentData {
  readonly run?: {
    readonly run_id?: string;
    readonly repo?: string;
    readonly gate?: string;
    readonly decision?: string;
    readonly head_sha?: string;
  } | null;
  readonly events?: ReadonlyArray<{
    readonly seq?: number;
    readonly at?: string;
    readonly decision?: string;
    readonly reason?: string;
    readonly evidence_ref?: string;
    readonly rollback_plan?: string;
  }>;
}

export interface VerdictEditorViewModel {
  readonly title: string;
  readonly decision: string;
  readonly headSha: string;
  readonly evidenceItems: ReadonlyArray<{
    readonly id: string;
    readonly summary: string;
    readonly locationRef: string;
    readonly rollbackPlan: string;
  }>;
  readonly sharePayload: string;
}

export function buildVerdictEditorViewModel(rawJson: string): VerdictEditorViewModel {
  const doc = JSON.parse(rawJson) as OwlGateDocumentData;
  const run = doc.run ?? {};
  const events = doc.events ?? [];
  return {
    title: `${run.repo ?? "repo"} · ${run.gate ?? "gate"} (${run.run_id ?? "unknown"})`,
    decision: run.decision ?? events[events.length - 1]?.decision ?? "UNKNOWN",
    headSha: run.head_sha ?? "",
    evidenceItems: events.map((ev, idx) => ({
      id: `F${idx + 1}`,
      summary: ev.reason ?? "",
      locationRef: ev.evidence_ref ?? "",
      rollbackPlan: ev.rollback_plan ?? "",
    })),
    sharePayload: JSON.stringify(doc, null, 2),
  };
}

export function renderVerdictEditorHtml(model: VerdictEditorViewModel): string {
  const esc = (s: string): string =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const rows = model.evidenceItems
    .map(
      (item) =>
        `<li><strong>${esc(item.id)}</strong> [${esc(item.locationRef)}]: ${esc(item.summary)}` +
        (item.rollbackPlan ? `<div class="rollback">Rollback: ${esc(item.rollbackPlan)}</div>` : "") +
        `</li>`,
    )
    .join("");
  return [
    `<section class="owlgate-verdict">`,
    `<header><h2>${esc(model.title)}</h2><span class="decision">${esc(model.decision)}</span></header>`,
    `<div class="split"><ul class="findings">${rows}</ul></div>`,
    `</section>`,
  ].join("");
}

interface IsolatedFrameDocumentSession {
  readonly value: string;
  onReplace(cb: (value: string) => void): void;
}

interface IsolatedFrameOrcaGlobal {
  readonly document?: {
    session(opts?: { merge?: (base: string, outside: string, mine: string) => string }): Promise<IsolatedFrameDocumentSession>;
  };
}

interface MinimalDomDocument {
  body: { style: { cssText: string }; innerHTML: string };
}

async function mountInIsolatedFrame(): Promise<void> {
  const g = globalThis as { document?: MinimalDomDocument; orca?: IsolatedFrameOrcaGlobal };
  if (!g.document || !g.orca?.document) return;
  const docApi = g.orca.document;
  const body = g.document.body;
  body.style.cssText =
    "margin:0;padding:16px;font-family:var(--orca-font-sans,sans-serif);" +
    "color:var(--orca-foreground);background:var(--orca-background);line-height:1.5;";

  const renderRaw = (raw: string): void => {
    try {
      body.innerHTML = renderVerdictEditorHtml(buildVerdictEditorViewModel(raw));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      body.innerHTML = `<pre style="font-family:var(--orca-font-mono,monospace)">Invalid .owlgate JSON: ${msg.replace(/</g, "&lt;")}</pre>`;
    }
  };

  const session = await docApi.session({
    merge: (_base, outside) => outside,
  });
  renderRaw(session.value);
  session.onReplace(renderRaw);
}

void mountInIsolatedFrame();
