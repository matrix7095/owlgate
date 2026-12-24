import { describe, expect, it } from "vitest";
import { canonicalizer, differences } from "../parity/compare.js";

const run = { startedAt: Date.parse("2026-01-01T00:00:00Z"), endedAt: Date.parse("2026-01-01T00:00:10Z") };
const later = { startedAt: run.startedAt + 90_000, endedAt: run.endedAt + 90_000 };
const paths = (a: unknown, b: unknown) => differences(a, b, run, later).map((d) => d.path);

describe("parity judge", () => {
  it("accepts what differs between two runs of the same build", () => {
    const [a, b] = ["rev-11111111", "rev-22222222"].map((id) => canonicalizer(["a".repeat(40)])({ id, text: `why ${id}`, sha: "a".repeat(40), log: "queueMs=12 done in 3.4s" }));
    expect(a).toEqual(b);
    expect(paths({ at: "2026-01-01T00:00:05Z", atMs: run.startedAt + 5000, durationMs: 100 }, { at: "2026-01-01T00:01:36Z", atMs: later.startedAt + 6000, durationMs: 900 })).toEqual([]);
  });

  it("keeps the length and the end of a hash that covers a random ID", () => {
    const see = (hash: string, shown = hash) => canonicalizer([hash])({ out: { headSha: shown }, http: [{ url: `/repos/acme/app/statuses/${shown}` }], files: { [shown]: 1 } });
    const [a, b] = [`abcd123${"4".repeat(33)}`, `9876fed${"5".repeat(33)}`];
    expect(paths(see(a), see(b))).toEqual([]);
    expect(paths(see(a, a.slice(0, 7)), see(b, b.slice(0, 7)))).toEqual([]);
    expect(paths(see(a), see(b, b.slice(0, 7)))).toContain("out.headSha");
    expect(paths(see(a), see(b, b.slice(0, 7)))).toContain("http[0].url");
    expect(paths(see(a), see(b, `9876fed${"6".repeat(33)}`))).toContain("out.headSha");
  });

  it("reports what a user could notice", () => {
    expect(paths({ exit: 0 }, { exit: 1 })).toEqual(["exit"]);
    expect(paths({ out: { a: 1 } }, { out: {} })).toEqual(["out.a"]);
    expect(paths(["x"], ["x", "x"])).toEqual(["[1]"]);
    expect(paths({ expiresAt: "2026-01-01T02:00:00Z" }, { expiresAt: "2026-01-01T03:01:30Z" })).toEqual(["expiresAt"]);
    expect(paths({ durationMs: 2000 }, { durationMs: 60_000 })).toEqual(["durationMs"]);
    expect(paths({ round: 1 }, { round: 2 })).toEqual(["round"]);
  });

  it("notices when two records swap their IDs", () => {
    const [a, b] = [["rev-11111111", "rev-22222222", "rev-11111111"], ["rev-11111111", "rev-22222222", "rev-22222222"]].map((ids) => canonicalizer()(ids));
    expect(paths(a, b)).toEqual(["[2]"]);
  });
});
