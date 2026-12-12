import { readFileSync } from "node:fs";
import { join } from "node:path";
import AjvModule from "ajv";
import { describe, expect, it } from "vitest";
import {
  validateCliOutput,
  validateOracleConclusion,
  validateOwlGatePolicy,
  validateOwlGatePolicyOverlay,
  validateReviewerConclusion,
} from "../../src/contracts/index.js";

type AjvError = { readonly instancePath: string; readonly keyword: string };
type AjvFn = ((data: unknown) => boolean) & { errors?: readonly AjvError[] | null };
type AjvCtor = new (opts: Record<string, unknown>) => { compile: (schema: Record<string, unknown>) => AjvFn };
const Ajv = ((AjvModule as unknown as { default?: AjvCtor }).default ?? (AjvModule as unknown as AjvCtor));

const SCHEMAS_DIR = join(process.cwd(), "contracts", "schemas");
function loadAjv(file: string): AjvFn {
  const ajv = new Ajv({ allErrors: true, strict: true });
  return ajv.compile(JSON.parse(readFileSync(join(SCHEMAS_DIR, file), "utf8")) as Record<string, unknown>);
}

describe("Generated contract validators match Ajv strict Draft-07 semantics", () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly schemaFile: string;
    readonly validate: (input: unknown) => { readonly ok: boolean; readonly issues?: readonly { readonly path: string; readonly keyword: string }[] };
    readonly samples: readonly unknown[];
  }> = [
    {
      name: "CliOutput",
      schemaFile: "cli-output.schema.json",
      validate: validateCliOutput,
      samples: [
        { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { x: 1 } },
        { schema_version: 1, ok: false, command: "review", protocol_version: 1, error: { code: "E", message: "m", details: { a: 1 } } },
        { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: undefined, warnings: undefined },
        { schema_version: 1, ok: true, command: undefined, protocol_version: 1 },
        { schema_version: 1, ok: true, command: "status", protocol_version: 1, extra: undefined },
        { schema_version: 1, ok: true, command: "status", protocol_version: Number.NaN },
        { schema_version: 1, ok: true, command: "status", protocol_version: Number.POSITIVE_INFINITY },
        { schema_version: 1, ok: true, command: "status", protocol_version: -0 },
        Object.assign(Object.create(null), { schema_version: 1, ok: true, command: "😀", protocol_version: 1 }),
        { schema_version: 2, ok: true, command: "status", protocol_version: 1 },
        { schema_version: 1, ok: true, command: "", protocol_version: 1 },
        { schema_version: 1, ok: true, command: "status", protocol_version: 1.5 },
        { schema_version: 1, ok: true, command: "status", protocol_version: 1, extra: true },
        null,
        [],
      ],
    },
    {
      name: "OwlGatePolicy",
      schemaFile: "policy.schema.json",
      validate: validateOwlGatePolicy,
      samples: [
        {
          version: 1,
          cross_family: { reviewer: "prefer_cross", oracle: "require_cross" },
          roles: {
            oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
            reviewer: [{ agent: "codex", model: "gpt-6.2-astra", enabled: false }],
          },
          review: { arbitrate_after: 2, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
          oracle: { plan_max_rounds: 2 },
          quota: { agents: { claude: { session: 0, weekly: 100 } } },
          delegation: { enabled: true, quiet_window: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" }, script: null, default_lease_ttl: "4h", max_decisions_per_lease: 5, allowed_paths: ["src/**"] },
          rubrics: { max_tokens_per_stage: 800, items: { "owlgate/lean-diff": { enforcement: "blocking", paths: ["src/**"] } } },
          rules: [{ when: { paths: ["src/**"], only: true, lines_changed: ">= 10", risk: "L1", event: "push" }, then: { action: "review", effort: "high" } }, { default: null, then: { action: "review" } }],
        },
        { version: 1, enforce: true, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, review: { reviewer_family: "any" }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ when: { only: true }, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ when: { only: true, paths: undefined }, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ when: { only: undefined, risk: "L0" }, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ when: {}, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ when: { risk: "L0" }, default: true, then: { action: "review" } }] },
        { version: 1, quota: { agents: { BadAgent: { session: 10 } } }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, quota: { agents: { "a~b/c": { session: 10 } } }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, "a~b/c": 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, rubrics: { items: { "bad/id": { enforcement: "off" } } }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, quota: { agents: { claude: { session: 101 } } }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, delegation: { quiet_window: { start: "25:00", end: "08:00", timezone: "UTC" } }, roles: { oracle: [], reviewer: [] }, rules: [{ default: true, then: { action: "review" } }] },
        { version: 1, roles: { oracle: [], reviewer: [] }, rules: [] },
      ],
    },
    {
      name: "OwlGatePolicyOverlay",
      schemaFile: "policy-overlay.schema.json",
      validate: validateOwlGatePolicyOverlay,
      samples: [
        {},
        { delegation: { quiet_window: null, script: "~/.config/owlgate/probe.mjs" } },
        { delegation: { quiet_window: undefined } },
        { review: { arbitrate_after: 0 } },
        { enforce: false },
      ],
    },
    {
      name: "ReviewerConclusion",
      schemaFile: "reviewer-conclusion.schema.json",
      validate: validateReviewerConclusion,
      samples: [
        {
          verdict: "PASS",
          head_sha: "abcdef1",
          summary: "ok",
          findings: [{ id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "c", evidence: "e", repro: null, prior_id: null, rubric_id: undefined }],
          resolved_prior_ids: [],
        },
        { verdict: "BLOCK", head_sha: "😀😀😀😀😀😀", summary: "6 emojis", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: "😀😀😀😀😀😀😀", summary: "7 emojis pass minLength 7", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: "😀".repeat(40), summary: "40 emojis pass maxLength 40", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: "😀".repeat(41), summary: "41 emojis fail maxLength 40", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: `${"😀".repeat(21)}${"a".repeat(19)}`, summary: "40 mixed code points (61 UTF-16 units)", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: `${"😀".repeat(21)}${"a".repeat(20)}`, summary: "41 mixed code points (62 UTF-16 units)", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: "abcdef", summary: "short sha", findings: [], resolved_prior_ids: [] },
        { verdict: "BLOCK", head_sha: "abcdef1234", summary: "bad line", findings: [{ id: "F1", severity: "major", file: null, line: 0, claim: "c", evidence: "e", repro: null, prior_id: null }], resolved_prior_ids: [] },
      ],
    },
    {
      name: "OracleConclusion",
      schemaFile: "oracle-conclusion.schema.json",
      validate: validateOracleConclusion,
      samples: [
        { kind: "plan", result: "APPROVE", summary: "Clean plan approval", findings: [], resolved_prior_ids: [] },
        { kind: "plan", result: "APPROVE", summary: null, findings: [], resolved_prior_ids: [] },
        { kind: "plan", result: "APPROVE", points: ["ok"], findings: [], resolved_prior_ids: [] },
        { kind: "decide", result: "DECIDE", option_id: "opt-a", confidence: "high", compensation: { kind: "git_revert", base_sha: "abc1234", command: null, summary: "revert" } },
        { kind: "decide", result: "DECIDE", compensation: null },
        { kind: "decide", result: "DECIDE", compensation: undefined },
        { kind: "decide", result: "DECIDE", compensation: { kind: "unknown", summary: "x" } },
        { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "upheld", reason: "valid" }] },
      ],
    },
  ];

  for (const tc of cases) {
    it(`matches Ajv for all ${tc.name} valid/invalid samples (result, keyword, and instancePath)`, () => {
      const ajvValidate = loadAjv(tc.schemaFile);
      for (const sample of tc.samples) {
        const ajvOk = ajvValidate(sample);
        const genRes = tc.validate(sample);
        expect(genRes.ok, `Mismatch on ${tc.name}: ${JSON.stringify(sample)}`).toBe(ajvOk);
        if (!ajvOk && !genRes.ok) {
          const ajvPairs = (ajvValidate.errors ?? []).map((e) => `${e.instancePath || "/"}:${e.keyword}`).sort();
          const genPairs = (genRes.issues ?? []).map((i) => `${i.path}:${i.keyword}`).sort();
          expect(genPairs, `Error keyword/path mismatch on ${tc.name}: ${JSON.stringify(sample)}`).toEqual(ajvPairs);
        }
      }
    });
  }

  it("keeps policy.schema.json and policy-overlay.schema.json definitions and top-level properties synchronized", () => {
    type SchemaDoc = { properties: Record<string, unknown>; definitions: Record<string, unknown> };
    const policy = JSON.parse(readFileSync(join(SCHEMAS_DIR, "policy.schema.json"), "utf8")) as SchemaDoc;
    const overlay = JSON.parse(readFileSync(join(SCHEMAS_DIR, "policy-overlay.schema.json"), "utf8")) as SchemaDoc;
    const norm = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(norm);
      if (!node || typeof node !== "object") return node;
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([k, v]) => [
          k,
          k === "$ref" && typeof v === "string" ? v.replace("#/definitions/Overlay", "#/definitions/") : norm(v),
        ]),
      );
    };
    expect(Object.keys(overlay.properties).sort()).toEqual(Object.keys(policy.properties).sort());
    const mapped = Object.fromEntries(Object.entries(overlay.definitions).map(([k, v]) => [k.replace(/^Overlay/, ""), norm(v)]));
    expect(mapped).toEqual(policy.definitions);
  });
});
