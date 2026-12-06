import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

export interface TlaCheckResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly tlcExecuted: boolean;
  readonly modelsChecked: readonly string[];
}

function hasJava(): boolean {
  const r = spawnSync("java", ["-version"], { stdio: "ignore" });
  return r.status === 0;
}

function findTlaJar(): string | null {
  const envPath = process.env["TLA2TOOLS_JAR"];
  if (envPath) {
    const abs = resolve(ROOT, envPath);
    if (existsSync(abs)) return abs;
    if (existsSync(envPath)) return resolve(envPath);
  }
  const candidates = [
    join(ROOT, ".tools", "tla2tools.jar"),
    "/usr/local/share/tla2tools.jar",
    "/opt/tla2tools.jar",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export function checkTlaModels(
  specDir: string = join(ROOT, "spec"),
  repoRoot: string = ROOT,
  runTlcIfAvailable = true,
): TlaCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const modelsChecked: string[] = [];

  if (!existsSync(specDir)) {
    return {
      ok: false,
      errors: [`Missing spec directory: ${specDir}`],
      warnings,
      tlcExecuted: false,
      modelsChecked,
    };
  }

  const tlaFiles = readdirSync(specDir)
    .filter((f) => f.endsWith(".tla") && !f.endsWith("_Broken.tla"))
    .sort();

  if (tlaFiles.length === 0) {
    errors.push("No TLA+ model files found in spec/.");
  }

  const jarPath = runTlcIfAvailable && hasJava() ? findTlaJar() : null;
  let tlcExecuted = false;

  for (const file of tlaFiles) {
    const modelName = basename(file, ".tla");
    modelsChecked.push(modelName);
    const modelPath = join(specDir, file);
    const cfgPath = join(specDir, `${modelName}.cfg`);
    const brokenPath = join(specDir, `${modelName}_Broken.tla`);
    const brokenCfgPath = join(specDir, `${modelName}_Broken.cfg`);

    if (!existsSync(cfgPath)) {
      errors.push(`${file}: missing companion config ${modelName}.cfg`);
    }
    if (!existsSync(brokenPath)) {
      errors.push(
        `${file}: missing intentionally broken negative variant ${modelName}_Broken.tla (required by P14 / 6.5).`,
      );
    }

    const content = readFileSync(modelPath, "utf8");
    const coversMatch = /\\\*\s*@covers:\s*(.+)/.exec(content);
    const commitMatch = /\\\*\s*@verified-commit:\s*(\S+)/.exec(content);

    if (!coversMatch?.[1]) {
      errors.push(`${file}: missing "\\* @covers: <paths>" metadata header.`);
    } else {
      const coveredFiles = coversMatch[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const rel of coveredFiles) {
        if (!existsSync(join(repoRoot, rel))) {
          errors.push(`${file}: @covers path does not exist: ${rel}`);
        }
      }
      if (commitMatch?.[1] && /^[0-9a-f]{7,40}$/.test(commitMatch[1])) {
        try {
          const diff = execFileSync(
            "git",
            ["diff", "--name-only", `${commitMatch[1]}..HEAD`, "--", ...coveredFiles],
            { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
          ).trim();
          if (diff.length > 0) {
            warnings.push(
              `${file}: covered file(s) changed since @verified-commit ${commitMatch[1]}: ${diff.replace(/\n/g, ", ")}`,
            );
          }
        } catch {
        }
      }
    }

    if (!commitMatch?.[1]) {
      errors.push(`${file}: missing "\\* @verified-commit: <sha|initial>" metadata header.`);
    }

    if (jarPath && existsSync(cfgPath)) {
      tlcExecuted = true;
      const okRun = spawnSync(
        "java",
        ["-XX:+UseParallelGC", "-cp", jarPath, "tlc2.TLC", "-deadlock", "-config", cfgPath, modelPath],
        { cwd: specDir, encoding: "utf8" },
      );
      if (okRun.status !== 0) {
        errors.push(`TLC failed on valid model ${file}:\n${okRun.stdout}\n${okRun.stderr}`);
      }

      if (existsSync(brokenPath)) {
        const bCfg = existsSync(brokenCfgPath) ? brokenCfgPath : cfgPath;
        const brokenRun = spawnSync(
          "java",
          ["-XX:+UseParallelGC", "-cp", jarPath, "tlc2.TLC", "-deadlock", "-config", bCfg, brokenPath],
          { cwd: specDir, encoding: "utf8" },
        );
        if (brokenRun.status === 0) {
          errors.push(
            `TLC unexpectedly PASSED on broken variant ${modelName}_Broken.tla; negative variant must produce a counterexample!`,
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    tlcExecuted,
    modelsChecked,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const requireTlc = process.argv.includes("--require-tlc");
  const res = checkTlaModels();
  for (const w of res.warnings) {
    console.warn(`WARN: ${w}`);
  }
  if (!res.ok) {
    console.error("ERROR: TLA+ verification failed:");
    for (const e of res.errors) {
      console.error(`  - ${e}`);
    }
    process.exit(1);
  }
  if (requireTlc && !res.tlcExecuted) {
    console.error("ERROR: --require-tlc was passed, but java/tla2tools.jar was not available.");
    process.exit(1);
  }
  const tlcNote = res.tlcExecuted
    ? "TLC executed and verified valid models + broken counterexamples"
    : "TLC not executed locally (java or TLA2TOOLS_JAR not installed); metadata & variant pairs checked";
  console.log(`OK: ${res.modelsChecked.length} TLA+ model(s) checked (${tlcNote}).`);
}
