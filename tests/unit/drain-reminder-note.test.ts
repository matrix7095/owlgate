import { afterEach, describe, expect, it, vi } from "vitest";
import { drainOwnedRunInbox } from "../../src/apps/cli/commands/review-helpers.js";
import type { OrcaCheckMessagesRequest, OrcaPort } from "../../src/ports/orca.js";

const NOTE = "Orca already sent this terminal a reminder";
const mail = (id: string) => ({ id, type: "worker_done", body: "done", dispatchId: "d" });

// Each batch is one owned message; `afterConsume` decides what the post-consume history read does.
function fakeOrca(batches: string[], afterConsume: (id: string) => Promise<unknown[]>): OrcaPort {
  let consumedIds: string[] = [], justConsumed = false;
  const pending = () => batches.filter((id) => !consumedIds.includes(id)).slice(0, 1);
  return {
    checkMessages: async (req: OrcaCheckMessagesRequest) => {
      const messages = pending().map(mail);
      if (!req.peek) { consumedIds = [...consumedIds, ...messages.map((m) => m.id)]; justConsumed = true; }
      return { ok: true, messages };
    },
    readInbox: async () => {
      // Right after a consume: ask the scenario. Otherwise the next message looks undelivered.
      if (justConsumed) { justConsumed = false; return afterConsume(consumedIds.at(-1)!); }
      return pending().map((id) => ({ ...mail(id), deliveredAt: null }));
    },
  } as unknown as OrcaPort;
}

describe("drainOwnedRunInbox reminder note", () => {
  afterEach(() => vi.restoreAllMocks());
  const input = { runId: "r", fromTerminal: "t", ownedDispatchIds: new Set(["d"]) };

  it("explains an Orca reminder that raced the consume", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const n = await drainOwnedRunInbox(fakeOrca(["m1"], async (id) => [{ ...mail(id), deliveredAt: "2026-12-18T14:29:22Z" }]), input);
    expect(n).toBe(1);
    const notes = stderr.mock.calls.map((c) => String(c[0])).filter((s) => s.includes(NOTE));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("m1");
  });

  it("stays quiet when no reminder was sent", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await drainOwnedRunInbox(fakeOrca(["m1"], async (id) => [{ ...mail(id), deliveredAt: null }]), input);
    expect(stderr.mock.calls.some((c) => String(c[0]).includes(NOTE))).toBe(false);
  });

  it("keeps draining when the post-consume history read fails", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const n = await drainOwnedRunInbox(fakeOrca(["m1", "m2"], async () => { throw new Error("inbox down"); }), input);
    expect(n).toBe(2);
  });
});
