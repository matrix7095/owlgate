import { describe, expect, it } from "vitest";
import { decodeFrame } from "../../src/adapters/frame/codec.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import { validateCliOutput } from "../../src/contracts/index.js";

describe("CLI JSON Contract Golden Snapshots (6.3)", () => {
  it("version --json matches schema and golden structure", async () => {
    const res = await runCli(["version", "--json"]);
    expect(res.exitCode).toBe(0);
    expect(validateCliOutput(res.output).ok).toBe(true);
    const normalized = {
      ...res.output,
      data: {
        ...res.output.data,
        nodeVersion: "<node-version>",
      },
    };
    expect(normalized).toEqual({
      schema_version: 1,
      ok: true,
      command: "version",
      protocol_version: 1,
      data: {
        version: "0.4.1",
        protocolVersion: 1,
        protocolRange: ">=1 <2",
        nodeVersion: "<node-version>",
        features: ["serve"],
      },
    });
  });

  it("unknown command emits structured error matching cli-output.schema.json", async () => {
    const res = await runCli(["no-such-cmd", "--json"]);
    expect(res.exitCode).toBe(1);
    expect(validateCliOutput(res.output).ok).toBe(true);
    expect(res.output).toEqual({
      schema_version: 1,
      ok: false,
      command: "no-such-cmd",
      protocol_version: 1,
      error: {
        code: "UNKNOWN_COMMAND",
        message: 'Unknown command "no-such-cmd".',
        next_command: "owlgate help --json",
      },
    });
  });

  it("empty string command falls back to schema-valid unknown command error", async () => {
    const res = await runCli(["", "--json"]);
    expect(res.exitCode).toBe(1);
    expect(validateCliOutput(res.output).ok).toBe(true);
    expect(res.output.command).toBe("unknown");
    expect(res.output.error?.code).toBe("UNKNOWN_COMMAND");
  });

  it("version --json --frame encodes valid framed payload", async () => {
    const res = await runCli(["version", "--json", "--frame"]);
    const stdout = formatCliStdout(res);
    const decoded = decodeFrame(stdout);
    const parsed = JSON.parse(decoded.payload) as unknown;
    expect(validateCliOutput(parsed).ok).toBe(true);
  });
});
