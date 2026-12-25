import { afterEach, describe, expect, it, vi } from "vitest";
import { drainOwnedRunInbox, watchCompletion } from "../../src/usecases/worker/mail.js";
import type { OrcaCheckMessagesRequest, OrcaInboxMessage, OrcaPort } from "../../src/ports/orca.js";

type Mail = OrcaInboxMessage;
const own = (over: Partial<Mail> = {}): Mail => ({ id: "m", type: "worker_done", body: "done", dispatchId: "d", ...over }) as Mail;
const input = { runId: "r", fromTerminal: "t", ownedDispatchIds: new Set(["d"]) };

/** Records the order of the Orca commands. Each command takes `ms` on a fake clock. */
function fakeOrca(batch: Mail[], history: Mail[] = [], ms = 0) {
  const calls: string[] = [];
  let pending = batch;
  const orca = {
    checkMessages: async (req: OrcaCheckMessagesRequest) => {
      calls.push(req.waitForDone ? "wait" : req.peek ? "peek" : "collect");
      vi.setSystemTime(Date.now() + ms);
      const messages = pending;
      if (!req.peek) pending = [];
      return { ok: true, messages };
    },
    readInbox: async () => { calls.push("inbox"); vi.setSystemTime(Date.now() + ms); return history; },
  } as unknown as OrcaPort;
  return { orca, calls };
}

describe("reviewer mail is collected before Orca sends its reminder", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("collects a batch of its own right after the wait, without a second look", async () => {
    const { orca, calls } = fakeOrca([own({ deliveredAt: null })], [own({ deliveredAt: null })]);
    await watchCompletion(orca, "r", "t", input.ownedDispatchIds, new AbortController().signal, 1000);
    expect(calls).toEqual(["wait", "collect", "inbox", "peek"]);
  });

  it("waits on for its own worker when other mail ends the first wait, and leaves that mail alone", async () => {
    const waits: unknown[] = [], batch = [own({ deliveredAt: null }), own({ id: "q", type: "question", deliveredAt: null })], { orca, calls } = fakeOrca(batch), check = orca.checkMessages!.bind(orca);
    orca.checkMessages = async (req) => { const res = await check(req); if (!req.waitForDone) return res; waits.push(req.waitForDone.anyType); return req.waitForDone.anyType ? res : { ...res, messages: [batch[0]!] }; };
    await watchCompletion(orca, "r", "t", input.ownedDispatchIds, new AbortController().signal, 1000);
    expect(waits).toEqual([true, undefined]);
    expect(calls).toEqual(["wait", "wait", "peek"]);
  });

  it.each<[string, Mail[]]>([
    ["a reminder was already sent", [own({ deliveredAt: "2026-12-23T05:21:10Z" })]],
    ["one of two was already announced", [own({ deliveredAt: null }), own({ id: "n", deliveredAt: "2026-12-23T05:21:10Z" })]],
    ["another worker wrote too", [own({ deliveredAt: null }), own({ id: "n", dispatchId: "other", deliveredAt: null })]],
    ["the worker asks a question", [own({ type: "question", deliveredAt: null })]],
  ])("leaves the mail alone when %s", async (_name, batch) => {
    const { orca, calls } = fakeOrca(batch);
    expect(await drainOwnedRunInbox(orca, input)).toBe(0);
    expect(calls).toEqual(["peek"]);
  });

  it.each<[string, string | null | undefined, number]>([["not sent", null, 1], ["sent", "2026-12-23T05:21:10Z", 0], ["unknown", undefined, 0]])(
    "asks the history when the peek has no time: %s", async (_name, deliveredAt, collected) => {
      const { orca, calls } = fakeOrca([own()], [own({ ...(deliveredAt === undefined ? {} : { deliveredAt }) })]);
      expect(await drainOwnedRunInbox(orca, input)).toBe(collected);
      expect(calls.slice(0, 2)).toEqual(["peek", "inbox"]);
      expect(calls.includes("collect")).toBe(collected === 1);
    });

  it.each<[string, Partial<Mail>]>([["another worker", { dispatchId: "other" }], ["no worker", { dispatchId: undefined }], ["a question", { type: "question" }]] as [string, Partial<Mail>][])(
    "leaves the mail alone when the history shows it as mail of %s", async (_name, over) => {
      const { orca, calls } = fakeOrca([own()], [own({ deliveredAt: null, ...over })]);
      expect(await drainOwnedRunInbox(orca, input)).toBe(0);
      expect(calls).toEqual(["peek", "inbox"]);
    });

  it.each([[1200, 1], [1300, 0]])("collects only while the check stays under the limit: %i ms", async (ms, collected) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { orca } = fakeOrca([own({ deliveredAt: null })], [own({ deliveredAt: null })], ms);
    expect(await drainOwnedRunInbox(orca, input)).toBe(collected);
  });
});
