import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPluginZeroNodeModulesDeps } from "../../tools/check-plugin-deps.js";

const PLUGIN_RUNTIME_PREFIXES = [
  "orca-plugin.json",
  "package.json",
  "bin/",
  "policy/",
  "prompts/",
  "messages/",
  "assets/",
  "src/",
];

function copyPluginRuntimeFilesWithoutNodeModules(repoRoot: string, destDir: string): void {
  const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);

  const extras = ["bin/owlgate-worker.bundle.mjs", "bin/owlgate.bundle.mjs"];
  const relFiles = new Set([...tracked, ...extras]);

  for (const rel of relFiles) {
    if (rel === "node_modules" || rel.startsWith("node_modules/")) continue;
    if (!PLUGIN_RUNTIME_PREFIXES.some((p) => (p.endsWith("/") ? rel.startsWith(p) : rel === p))) continue;
    const src = join(repoRoot, rel);
    if (!existsSync(src)) continue;
    const dst = join(destDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }
  const distWorker = join(repoRoot, "dist", "owlgate-worker.mjs");
  if (existsSync(distWorker)) {
    mkdirSync(join(destDir, "bin"), { recursive: true });
    cpSync(distWorker, join(destDir, "bin", "owlgate-worker.bundle.mjs"));
  }
  const distCli = join(repoRoot, "dist", "owlgate.mjs");
  if (existsSync(distCli)) {
    mkdirSync(join(destDir, "bin"), { recursive: true });
    cpSync(distCli, join(destDir, "bin", "owlgate.bundle.mjs"));
  }
}

describe("Orca plugin zero-node_modules install guard", () => {
  it("contains zero non-builtin/non-orca imports across all manifest entrypoints", () => {
    const res = checkPluginZeroNodeModulesDeps(process.cwd());
    expect(res.violations).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.scannedEntries).toEqual(
      expect.arrayContaining(["bin/owlgate-worker.bundle.mjs", "src/apps/plugin/panel.tsx"]),
    );
  });

  it("ships bin/owlgate-worker.bundle.mjs as a readable unminified zero-dep bundle", () => {
    const distWorker = join(process.cwd(), "dist", "owlgate-worker.mjs");
    const bundlePath = existsSync(distWorker) ? distWorker : join(process.cwd(), "bin", "owlgate-worker.bundle.mjs");
    const content = readFileSync(bundlePath, "utf8");
    const lines = content.split("\n");
    expect(lines.length).toBeGreaterThan(500);
    expect(content.length / lines.length).toBeLessThan(200);
  });

  it("loads and executes the worker entrypoint from an isolated temp directory with ZERO node_modules", () => {
    const isolatedPluginDir = mkdtempSync(join(tmpdir(), "owlgate-isolated-plugin-"));
    const sampleRepoDir = mkdtempSync(join(tmpdir(), "owlgate-isolated-repo-"));
    try {
      copyPluginRuntimeFilesWithoutNodeModules(process.cwd(), isolatedPluginDir);

      expect(existsSync(join(isolatedPluginDir, "node_modules"))).toBe(false);

      const staticRes = checkPluginZeroNodeModulesDeps(isolatedPluginDir);
      expect(staticRes.ok).toBe(true);

      execFileSync("git", ["init", "--template=", "-b", "main"], { cwd: sampleRepoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "OwlGate Test"], { cwd: sampleRepoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@owlgate.local"], { cwd: sampleRepoDir, stdio: "ignore" });
      writeFileSync(join(sampleRepoDir, "app.ts"), "export const ok = true;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: sampleRepoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: sampleRepoDir, stdio: "ignore" });

      const manifest = JSON.parse(readFileSync(join(isolatedPluginDir, "orca-plugin.json"), "utf8")) as {
        main: string;
      };
      const workerUrl = pathToFileURL(join(isolatedPluginDir, manifest.main)).href;
      const dbPath = join(sampleRepoDir, "isolated.v1.sqlite");

      const probeScript = `
        const mod = await import(${JSON.stringify(workerUrl)});
        if (typeof mod.default !== "function") {
          throw new Error("Worker bundle missing default export function");
        }
        if (typeof mod.createPluginWorker !== "function") {
          throw new Error("Worker bundle missing createPluginWorker export");
        }
        const handlers = new Map(), notices = [];
        const hooks = new Map();
        const fakeOrca = {
          log: () => {},
          host: {
            call: async (method, params) => {
              if (method === "notifications.show") notices.push(params.body);
              if (method === "workspace.list") return { workspaces: [{ id: "ws::repo", path: ${JSON.stringify(sampleRepoDir)} }] };
              if (method === "workspace.readContext") return { workspaceId: "ws::repo" };
              if (method === "agent.listSessions") return { sessions: [] };
              return { ok: true };
            },
          },
          panels: {
            handle: (method, fn) => handlers.set(method, fn),
            post: () => {},
          },
          hooks: {
            on: (event, fn) => hooks.set(event, fn),
          },
          events: {
            on: () => {},
          },
          storage: {
            get: async () => null,
            set: async () => {},
          },
        };
        mod.createPluginWorker({ v1DbPath: ${JSON.stringify(dbPath)} })(fakeOrca);
        await Promise.resolve();

        const hookFn = hooks.get("agent.tool.before");
        const hookRes = hookFn({
          tool: "Bash",
          workspaceId: "ws::repo",
          input: { command: "git push origin feat/test" },
        });
        const snap = await handlers.get("v1.snapshot")({ repoRoot: ${JSON.stringify(sampleRepoDir)} });

        console.log(JSON.stringify({
          hasDefault: typeof mod.default === "function",
          hookReminded: hookRes === undefined && notices.some((body) => body.includes("owlgate review")),
          policySource: snap?.policy?.source,
          policyPath: snap?.policy?.path,
          policyRulesCount: snap?.policy?.rules?.length ?? 0,
        }));
      `;

      const out = execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
        cwd: isolatedPluginDir,
        encoding: "utf8",
        env: { ...process.env, NODE_PATH: "" },
      }).trim();

      const parsed = JSON.parse(out) as {
        hasDefault: boolean;
        hookReminded: boolean;
        policySource: string;
        policyPath: string;
        policyRulesCount: number;
      };

      expect(parsed.hasDefault).toBe(true);
      expect(parsed.hookReminded).toBe(true);
      expect(parsed.policySource).toBe("default");
      expect(parsed.policyPath.replace(/\\/g, "/")).toContain("/policy/default.yaml");
      expect(parsed.policyRulesCount).toBeGreaterThan(0);
    } finally {
      rmSync(isolatedPluginDir, { recursive: true, force: true });
      rmSync(sampleRepoDir, { recursive: true, force: true });
    }
  });
});
