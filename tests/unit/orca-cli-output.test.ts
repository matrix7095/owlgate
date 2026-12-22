import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OrcaCliPort, parseAgentModelsOutcome, parseInstalledAgents } from "../../src/adapters/orca-cli/index.js";

const tempDirs: string[] = [];
afterEach(() => { while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

function fakeOrca(js: string): string {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-orca-out-")); tempDirs.push(dir);
  const file = join(dir, "orca.mjs");
  writeFileSync(file, `#!${process.execPath}\n${js}\n`, "utf8"); chmodSync(file, 0o755);
  return file;
}

describe("Orca CLI output", () => {
  it("keeps the good entries when a list holds a malformed one", () => {
    const agents = JSON.stringify({ ok: true, result: { agents: [null, { id: "codex", name: "Codex" }, { id: 7, name: "x" }, "claude"] } });
    expect(parseInstalledAgents(agents)).toEqual([{ id: "codex", name: "Codex" }]);
    const models = JSON.stringify({ ok: true, result: { models: [null, { id: 42 }, { id: "gpt-6-codex", efforts: [null, { value: "high" }] }] } });
    const outcome = parseAgentModelsOutcome("codex", models);
    expect(outcome.ok).toBe(true);
    expect(outcome.models.map((m) => [m.model, m.efforts])).toEqual([["gpt-6-codex", ["high"]]]);
  });

  it.skipIf(process.platform === "win32")("joins a character that arrives in two chunks", async () => {
    const cliBin = fakeOrca(`
      const out = Buffer.from(JSON.stringify({ ok: false, error: { message: "终端已关闭" } }));
      const cut = out.indexOf(Buffer.from("端")) + 1;
      process.stdout.write(out.subarray(0, cut));
      setTimeout(() => process.stdout.write(out.subarray(cut)), 100);`);
    const res = await new OrcaCliPort({ cliBin }).sendMessage({ to: "t1", type: "message", body: "hi" });
    expect(res).toEqual({ ok: false, errorMessage: "终端已关闭" });
  });

  it.skipIf(process.platform === "win32")("applies the output limit to commands without a stdin body", async () => {
    const cliBin = fakeOrca(`process.stdout.write("1.4.316" + " ".repeat(4096));`);
    expect(await new OrcaCliPort({ cliBin }).version()).toBe("1.4.316");
    expect(await new OrcaCliPort({ cliBin, maxBufferBytes: 1024 }).version()).toBeNull();
  });
});
