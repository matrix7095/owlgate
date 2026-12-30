import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type * as CommandSpecModule from "../src/apps/cli/command-spec.js";

const ROOT = resolve(import.meta.dirname, "..");

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const WATERMARK_RE = /<!--\s*owlgate:showcase-synced\s+([^\s]+)\s*-->/;
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXPECTED_COVER_WIDTH = 1600;
const EXPECTED_COVER_HEIGHT = 1000;
const MAX_COVER_BYTES = 1_048_576;
const SYNC_PR_BRANCH_PREFIX = "chore/sync-showcase";
const BUILTIN_CLI_TOKENS = new Set(["help", "--help", "-h", "--version", "-v"]);

export interface Semver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | null;
}

export interface ShowcasePrecheckInput {
  readonly syncedVersion: string | null;
  readonly latestVersion: string;
  readonly dayOfWeek: number;
  readonly weeklyDay: number;
  readonly hasOpenSyncPr: boolean;
  readonly prCheckFailed?: boolean;
  readonly minorAgeDays?: number | null;
}

export interface ShowcasePrecheckDecision {
  readonly shouldRun: boolean;
  readonly reason:
    | "pr_check_failed"
    | "open_sync_pr_exists"
    | "invalid_latest_version"
    | "uninitialized"
    | "invalid_synced_version"
    | "major_bump"
    | "minor_bump_weekly"
    | "minor_waiting_weekly_day"
    | "up_to_date";
  readonly syncedVersion: string | null;
  readonly latestVersion: string;
}

export interface DocsConsistencyInput {
  readonly guides?: {
    readonly architecture: string;
    readonly gettingStarted: string;
    readonly files: ReadonlySet<string>;
  };
  readonly cliCommands: readonly string[];
  readonly commandSpecs?: Readonly<
    Record<string, { readonly subcommands?: readonly { readonly name: string; readonly aliases?: readonly string[] }[] }>
  >;
  readonly getCommandKnownFlags?: (command: string, subcommand?: string) => readonly string[];
  readonly readmeEn: string;
  readonly readmeZh?: string;
  readonly sitePages?: Readonly<Record<string, string>>;
  /** docs/guide/usage.md: the README is a short landing page and links here for the rest. */
  readonly usageEn?: string;
  readonly workflow?: string;
  readonly legacyLinks?: Readonly<Record<string, string>>;
  readonly skillDoc?: string;
  readonly skillTopics?: Readonly<Record<string, string>>;
  readonly manifest: {
    readonly description?: unknown;
    readonly icon?: unknown;
    readonly cover?: {
      readonly path?: unknown;
      readonly alt?: unknown;
    };
  };
  readonly iconPng?: Buffer | null;
  readonly coverPng?: Buffer | null;
}

export interface DocsConsistencyResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly syncedVersion: string | null;
  readonly checkedCommands: number;
}

export function parseSemver(raw: string | null | undefined): Semver | null {
  if (typeof raw !== "string") return null;
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
    prerelease: match[4] ?? null,
  };
}

export function extractSyncedVersion(readmeContent: string): string | null {
  const match = WATERMARK_RE.exec(readmeContent);
  return match?.[1]?.trim() ?? null;
}

export function readPngDimensions(buffer: Buffer): { readonly width: number; readonly height: number } | null {
  if (buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

export function evaluateShowcasePrecheck(input: ShowcasePrecheckInput): ShowcasePrecheckDecision {
  if (input.prCheckFailed) {
    return {
      shouldRun: false,
      reason: "pr_check_failed",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  if (input.hasOpenSyncPr) {
    return {
      shouldRun: false,
      reason: "open_sync_pr_exists",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  const latest = parseSemver(input.latestVersion);
  if (!latest) {
    return {
      shouldRun: false,
      reason: "invalid_latest_version",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  if (!input.syncedVersion) {
    return {
      shouldRun: true,
      reason: "uninitialized",
      syncedVersion: null,
      latestVersion: input.latestVersion,
    };
  }
  const synced = parseSemver(input.syncedVersion);
  if (!synced) {
    return {
      shouldRun: true,
      reason: "invalid_synced_version",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  if (latest.major > synced.major) {
    return {
      shouldRun: true,
      reason: "major_bump",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  if (latest.major === synced.major && latest.minor > synced.minor) {
    if (input.dayOfWeek === input.weeklyDay) {
      return {
        shouldRun: true,
        reason: "minor_bump_weekly",
        syncedVersion: input.syncedVersion,
        latestVersion: input.latestVersion,
      };
    }
    return {
      shouldRun: false,
      reason: "minor_waiting_weekly_day",
      syncedVersion: input.syncedVersion,
      latestVersion: input.latestVersion,
    };
  }
  return {
    shouldRun: false,
    reason: "up_to_date",
    syncedVersion: input.syncedVersion,
    latestVersion: input.latestVersion,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface DocumentedCliInvocation {
  readonly command: string;
  readonly rawSubcommand?: string;
  readonly flags: readonly string[];
}

const SHELL_FENCE_LANGS = new Set(["", "bash", "sh", "shell", "zsh", "console", "text", "powershell", "pwsh", "ps1"]);

function parseInvocationSegment(segment: string): DocumentedCliInvocation | null {
  const m = /\bowlgate\s+([A-Za-z0-9<>._-]+)(.*)$/.exec(segment);
  if (!m) return null;
  const command = m[1]!;
  if (command.startsWith("<") || command.startsWith("$") || command.startsWith(".") || BUILTIN_CLI_TOKENS.has(command)) {
    return null;
  }
  const rest = m[2] ?? "";
  const firstToken = /^\s+([^\s]+)/.exec(rest)?.[1];
  const rawSubcommand = firstToken && /^[a-z][a-z0-9-]*$/.test(firstToken) ? firstToken : undefined;
  const flags: string[] = [];
  for (const fm of rest.matchAll(/(?:^|[\s\[(|\\])--([a-z][a-z0-9-]*)(?=$|[\s\]|)=.,;:"'\\])/g)) {
    if (fm[1]) flags.push(fm[1]);
  }
  return { command, ...(rawSubcommand ? { rawSubcommand } : {}), flags };
}

function splitCommandSegments(line: string): readonly string[] {
  return line.split(/\s*(?:&&|\|\||;)\s*|\s+\|\s+(?=(?:owlgate|jq|cat|grep|head|tail|tee|sed|awk|wc)\b)/);
}

export function extractDocumentedCliInvocations(markdown: string): DocumentedCliInvocation[] {
  const found: DocumentedCliInvocation[] = [];
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(fenceRe)) {
    const lang = (match[1] ?? "").trim().toLowerCase();
    if (!SHELL_FENCE_LANGS.has(lang)) continue;
    for (const rawLine of (match[2] ?? "").split(/\r?\n/)) {
      const stripped = rawLine.trim().replace(/^(?:\$|PS(?:[^>]*)?>|>)\s+/, "");
      if (!stripped || stripped.startsWith("#")) continue;
      for (const seg of splitCommandSegments(stripped)) {
        // Plain-text prompts such as "Use the owlgate skill" are prose. Still check commands in text fences.
        if (lang === "text" && !/^owlgate\s/.test(seg)) continue;
        const parsed = parseInvocationSegment(seg);
        if (parsed) found.push(parsed);
      }
    }
  }
  const withoutFences = markdown.replace(fenceRe, "");
  for (const spanMatch of withoutFences.matchAll(/`([^`\r\n]+)`/g)) {
    const span = spanMatch[1] ?? "";
    if (!/\bowlgate\s+/.test(span)) continue;
    for (const seg of splitCommandSegments(span)) {
      const parsed = parseInvocationSegment(seg);
      if (parsed) found.push(parsed);
    }
  }
  return found;
}

function extractInvokedCliCommands(markdown: string): string[] {
  const found: string[] = [];
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(fenceRe)) {
    const lang = (match[1] ?? "").trim().toLowerCase();
    if (!SHELL_FENCE_LANGS.has(lang)) {
      continue;
    }
    const body = match[2] ?? "";
    for (const rawLine of body.split(/\r?\n/)) {
      const stripped = rawLine.trim().replace(/^(?:\$|PS(?:[^>]*)?>|>)\s+/, "");
      if (!stripped || stripped.startsWith("#")) continue;
      const cmdRe = /(?:^|[|;&]\s*)owlgate\s+([A-Za-z0-9<>_-]+)/g;
      for (const cmdMatch of stripped.matchAll(cmdRe)) {
        const token = cmdMatch[1];
        if (!token || token.startsWith("<") || token.startsWith("$") || BUILTIN_CLI_TOKENS.has(token)) {
          continue;
        }
        found.push(token);
      }
    }
  }
  return found;
}

export function checkDocsConsistency(input: DocsConsistencyInput): DocsConsistencyResult {
  const errors: string[] = [];
  const commandSet = new Set(input.cliCommands);
  if (commandSet.size === 0) {
    errors.push("CLI_COMMANDS registry is empty.");
  }

  const label = input.usageEn === undefined ? "README.md" : "README.md + docs/guide/usage.md";
  const content = input.readmeEn + "\n" + (input.usageEn ?? "");
  for (const cmd of input.cliCommands) {
    const documentedRe = new RegExp("`owlgate\\s+" + escapeRegExp(cmd) + "(?:\\s|`)", "m");
    if (!documentedRe.test(content)) {
      errors.push(`${label} does not document CLI command \`owlgate ${cmd}\`.`);
    }
  }

  for (const invoked of extractInvokedCliCommands(content)) {
    if (!commandSet.has(invoked)) {
      errors.push(`${label} code block invokes unknown command \`owlgate ${invoked}\`.`);
    }
  }

  if (input.getCommandKnownFlags) {
    const flagDocs: Array<readonly [string, string, boolean]> = [
      ["README.md", input.readmeEn, false],
      ...(input.readmeZh !== undefined ? [["README.zh-CN.md", input.readmeZh, false] as const] : []),
      ...Object.entries(input.sitePages ?? {}).map(([name, text]) => [name, text, true] as const),
      ...(input.usageEn !== undefined ? [["docs/guide/usage.md", input.usageEn, false] as const] : []),
      ...(input.skillDoc !== undefined ? [["skills/owlgate/SKILL.md", input.skillDoc, true] as const] : []),
      ...Object.entries(input.skillTopics ?? {}).map(([name, text]) => [`skills/owlgate/references/${name}`, text, true] as const),
    ];
    for (const [label, content, checkUnknownCmd] of flagDocs) {
      for (const inv of extractDocumentedCliInvocations(content)) {
        if (!commandSet.has(inv.command)) {
          if (checkUnknownCmd) {
            errors.push(`${label} references unknown command \`owlgate ${inv.command}\`.`);
          }
          continue;
        }
        const subs = input.commandSpecs?.[inv.command]?.subcommands;
        const matchedSub = inv.rawSubcommand
          ? subs?.find((s) => s.name === inv.rawSubcommand || s.aliases?.includes(inv.rawSubcommand!))?.name
          : undefined;
        const known = new Set(input.getCommandKnownFlags(inv.command, matchedSub));
        for (const flag of inv.flags) {
          if (!known.has(flag)) {
            errors.push(
              `${label} documents unknown flag \`--${flag}\` for \`owlgate ${inv.command}${matchedSub ? ` ${matchedSub}` : ""}\`.`,
            );
          }
        }
      }
    }
  }

  if (input.guides) {
    // Both READMEs show the three outcomes. Other walkthroughs and views live in the usage guide.
    // Guide links (../media/, ../../skills/) are read as repository paths.
    const fromGuide = (text: string) => text.replaceAll("](../media/", "](./docs/media/").replaceAll("](../../", "](./");
    const name = "README.md", text = input.readmeEn, guide = input.usageEn;
    const proseOf = (t: string) => t.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*\r?$/gm, "");
    const imagesIn = (t: string) => new Set(Array.from(proseOf(t).matchAll(/^!\[([^\]\r\n]+)\]\(\.\/(docs\/media\/[^)\r\n]+)\)/gm))
      .filter((match) => match[1]?.trim()).map((match) => match[2]));
    const readmeImages = imagesIn(text);
    const anyImages = new Set([...readmeImages, ...(guide !== undefined ? imagesIn(fromGuide(guide)) : [])]);
    const either = guide === undefined ? name : `${name} or its usage guide`;
    const demos = [["improve.gif", readmeImages, name],
      ...(input.readmeZh === undefined ? [] : [["improve-zh.gif", imagesIn(input.readmeZh), "README.zh-CN.md"] as const]),
      ...["review.gif", "delegation.gif", "host.png", "model-routing.png"]
        .map((demo) => [demo, anyImages, either] as const)] as const;
    for (const [demo, images, where] of demos) {
      const path = `docs/media/${demo}`;
      if (!images.has(path)) errors.push(`${where} needs a demo with alt text: ${path}`);
      if (!input.guides.files.has(path)) errors.push(`Missing or untracked demo: ${path}`);
    }
    for (const [label, readme] of [["README.md", text], ["README.zh-CN.md", input.readmeZh]] as const) {
      for (const [, path] of (readme ?? "").matchAll(/(?:src|srcset)="\.\/(docs\/media\/[^"]+)"/g)) {
        if (!input.guides.files.has(path!)) errors.push(`${label} links to missing artwork: ${path}`);
      }
    }
    for (const [label, t] of [[name, text], ...(guide !== undefined ? [[name.replace("README", "usage guide of README"), fromGuide(guide)]] : [])] as const) {
      for (const match of proseOf(t).matchAll(/\]\(\.\/((?:docs\/media|skills\/owlgate\/examples)\/[^)#\r\n]+)\)/g)) {
        if (!input.guides.files.has(match[1]!)) errors.push(`${label} links to a missing example: ${match[1]}`);
      }
    }
    for (const [label, content] of [
      ["ARCHITECTURE.md", input.guides.architecture],
      ["docs/guide/getting-started.md", input.guides.gettingStarted],
    ] as const) {
      const invoked = new Set(extractInvokedCliCommands(content));
      for (const match of content.matchAll(/`owlgate[ \t]+([\w-]+)(?=[ \t`])/g)) {
        const name = match[1]!;
        if (!BUILTIN_CLI_TOKENS.has(name)) invoked.add(name);
      }
      for (const name of invoked) {
        if (!commandSet.has(name)) errors.push(`${label} references unknown command \`owlgate ${name}\`.`);
      }
    }
    const projectRoot = /^(?:src|tests|tools|bin|contracts|policy)$/;
    for (const match of input.guides.architecture.matchAll(/`([^`\r\n]+)`/g)) {
      const path = match[1]!;
      const parts = path.replaceAll("\\", "/").split("/");
      if (parts.length < 2 || !parts.slice(0, -1).some((part, i) =>
        projectRoot.test(part) && (part !== "bin" || i === 0 || path.endsWith(".mjs"))
      )) continue;
      if (!projectRoot.test(parts[0]!) && !/^(?:[./~]|[A-Za-z]:|\\)/.test(path)) continue;
      if (!input.guides.files.has(path)) errors.push(`ARCHITECTURE.md references missing project file \`${path}\`.`);
    }
  }

  const syncedVersion = extractSyncedVersion(input.readmeEn);
  if (!syncedVersion) {
    errors.push("README.md is missing showcase watermark `<!-- owlgate:showcase-synced X.Y.Z -->`.");
  } else if (!parseSemver(syncedVersion)) {
    errors.push(`README.md showcase watermark "${syncedVersion}" is not valid SemVer.`);
  }

  const chineseLink = "[简体中文](./README.zh-CN.md)";
  // GitHub repository searches can read just README.md. Allow one visible translation from the site.
  let englishBody = input.readmeEn.replaceAll("\r\n", "\n").trimEnd();
  const chineseHome = input.sitePages?.["docs/site/pages/index-zh.md"];
  if (chineseHome !== undefined) {
    // Load the site's parser only for the document check. The scheduled precheck needs no packages.
    const { marked } = createRequire(import.meta.url)("marked") as typeof import("marked");
    const description = /^<!-- ([^<>\r\n]+) -->\r?\n/.exec(chineseHome)?.[1];
    const intro = `**${chineseLink}** · ${description}`;
    const footer = `\n\n${intro}\n\n<!-- owlgate:showcase-synced ${syncedVersion} -->`;
    const lastParagraph = marked.lexer(englishBody).findLast((t) => t.type === "paragraph");
    if (description && CJK_RE.test(description) && englishBody.endsWith(footer) && lastParagraph?.raw === intro) {
      englishBody = englishBody.slice(0, -footer.length);
    } else {
      errors.push("README.md must show the linked Chinese homepage description in a paragraph above the watermark.");
    }
  }
  if (input.readmeZh !== undefined) {
    if (!englishBody.includes(chineseLink)) errors.push("README.md must link to README.zh-CN.md.");
    if (!input.readmeZh.includes("](./README.md)")) errors.push("README.zh-CN.md must link to README.md.");
    if (!/^## 快速开始\s*$/m.test(input.readmeZh)) {
      errors.push("README.zh-CN.md must include the Chinese quick start.");
    }
    const examples = (md: string) => md.replaceAll("\r\n", "\n").match(/```[^\n]*\n[\s\S]*?```/g)?.join("\n");
    if (examples(input.readmeEn) !== examples(input.readmeZh)) {
      errors.push("Both READMEs must use the same commands and agent prompts.");
    }
  }

  const documents = {
    "README.md": englishBody.replace(chineseLink, ""),
    "docs/guide/usage.md": input.usageEn,
    "docs/guide/agent-workflow.md": input.workflow,
    "skills/owlgate/SKILL.md": input.skillDoc,
    ...input.skillTopics, ...input.legacyLinks,
  };
  for (const [name, text] of Object.entries(documents)) {
    if (text === undefined) continue;
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (CJK_RE.test(line)) errors.push(`${name}:${index + 1} contains unexpected CJK text.`);
    }
  }
  for (const [name, text] of Object.entries(input.legacyLinks ?? {})) {
    const target = name.split("/").at(-1)!.replace(".zh-CN.md", ".md");
    if (!text.includes(`](./${target})`)) errors.push(`${name} must link to ${target}.`);
  }

  if (typeof input.manifest.description !== "string" || input.manifest.description.trim().length === 0) {
    errors.push("orca-plugin.json `description` must be a non-empty string.");
  }
  if (typeof input.manifest.icon !== "string" || input.manifest.icon.trim().length === 0) {
    errors.push("orca-plugin.json `icon` must be a non-empty path.");
  } else if (!input.iconPng) {
    errors.push(`orca-plugin.json icon file "${input.manifest.icon}" is missing.`);
  } else if (!readPngDimensions(input.iconPng)) {
    errors.push(`orca-plugin.json icon file "${input.manifest.icon}" is not a valid PNG.`);
  }

  const coverPath = input.manifest.cover?.path;
  const coverAlt = input.manifest.cover?.alt;
  if (typeof coverAlt !== "string" || coverAlt.trim().length === 0) {
    errors.push("orca-plugin.json `cover.alt` must be a non-empty string.");
  }
  if (typeof coverPath !== "string" || coverPath.trim().length === 0) {
    errors.push("orca-plugin.json `cover.path` must be a non-empty path.");
  } else if (!input.coverPng) {
    errors.push(`orca-plugin.json cover file "${coverPath}" is missing.`);
  } else {
    const dims = readPngDimensions(input.coverPng);
    if (!dims) {
      errors.push(`orca-plugin.json cover file "${coverPath}" is not a valid PNG.`);
    } else if (dims.width !== EXPECTED_COVER_WIDTH || dims.height !== EXPECTED_COVER_HEIGHT) {
      errors.push(
        `orca-plugin.json cover file "${coverPath}" must be ${EXPECTED_COVER_WIDTH}x${EXPECTED_COVER_HEIGHT} PNG (found ${dims.width}x${dims.height}).`,
      );
    }
    if (input.coverPng.length > MAX_COVER_BYTES) {
      errors.push(
        `orca-plugin.json cover file "${coverPath}" exceeds Orca's ${MAX_COVER_BYTES}-byte artifact limit (found ${input.coverPng.length} bytes).`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    syncedVersion,
    checkedCommands: input.cliCommands.length,
  };
}

export function getDayOfWeekInTimezone(date: Date, timeZone: string): number {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(date);
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[weekday] ?? date.getUTCDay();
}

function runGit(repoDir: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd: repoDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function tryRunGit(repoDir: string, args: readonly string[]): string | null {
  try {
    return runGit(repoDir, args);
  } catch {
    return null;
  }
}

function checkOpenShowcasePr(repoDir: string): { readonly hasOpenSyncPr: boolean; readonly prCheckFailed: boolean } {
  try {
    const raw = execFileSync(
      "gh",
      ["pr", "list", "--state", "open", "--limit", "50", "--json", "headRefName,title"],
      {
        cwd: repoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const parsed = JSON.parse(raw) as Array<{ readonly headRefName?: string }>;
    const hasOpenSyncPr = parsed.some(
      (pr) => typeof pr.headRefName === "string" && pr.headRefName.startsWith(SYNC_PR_BRANCH_PREFIX),
    );
    return { hasOpenSyncPr, prCheckFailed: false };
  } catch {
    return { hasOpenSyncPr: false, prCheckFailed: true };
  }
}

async function loadCliCommandSpecModule(repoDir: string): Promise<typeof CommandSpecModule> {
  return (await import(pathToFileURL(join(repoDir, "src/apps/cli/command-spec.ts")).href)) as typeof CommandSpecModule;
}

async function readLocalRepoDocsCheck(repoDir: string): Promise<DocsConsistencyResult> {
  const specMod = await loadCliCommandSpecModule(repoDir);
  const cliCommands = Object.keys(specMod.CLI_COMMAND_SPECS);
  const readmeEn = readFileSync(join(repoDir, "README.md"), "utf8");
  const usagePath = (name: string) => join(repoDir, "docs/guide", name);
  const usageEn = existsSync(usagePath("usage.md")) ? readFileSync(usagePath("usage.md"), "utf8") : undefined;
  const topics = join(repoDir, "skills/owlgate/references");
  const skillPath = join(repoDir, "skills/owlgate/SKILL.md");
  const skillDoc = existsSync(skillPath) ? readFileSync(skillPath, "utf8") : undefined;
  const manifest = JSON.parse(readFileSync(join(repoDir, "orca-plugin.json"), "utf8")) as {
    readonly description?: unknown;
    readonly icon?: unknown;
    readonly cover?: { readonly path?: unknown; readonly alt?: unknown };
  };
  const iconRel = typeof manifest.icon === "string" ? manifest.icon : "";
  const coverRel = typeof manifest.cover?.path === "string" ? manifest.cover.path : "";
  const iconPng = iconRel && existsSync(join(repoDir, iconRel)) ? readFileSync(join(repoDir, iconRel)) : null;
  const coverPng = coverRel && existsSync(join(repoDir, coverRel)) ? readFileSync(join(repoDir, coverRel)) : null;
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: repoDir, encoding: "utf8" }).split("\0");
  const guides = {
    architecture: readFileSync(join(repoDir, "ARCHITECTURE.md"), "utf8"),
    gettingStarted: readFileSync(join(repoDir, "docs/guide/getting-started.md"), "utf8"),
    files: new Set(files.filter((file) => file && existsSync(join(repoDir, file)))),
  };
  return checkDocsConsistency({
    cliCommands,
    commandSpecs: specMod.CLI_COMMAND_SPECS, getCommandKnownFlags: specMod.getCommandKnownFlags,
    readmeEn,
    sitePages: Object.fromEntries(files.filter((file) => /^docs\/site\/pages\/[\w-]+\.md$/.test(file))
      .map((file) => [file, readFileSync(join(repoDir, file), "utf8")])),
    ...(existsSync(usagePath("agent-workflow.md")) ? { workflow: readFileSync(usagePath("agent-workflow.md"), "utf8") } : {}),
    readmeZh: existsSync(join(repoDir, "README.zh-CN.md")) ? readFileSync(join(repoDir, "README.zh-CN.md"), "utf8") : "",
    legacyLinks: Object.fromEntries(["docs/guide/usage.zh-CN.md", "docs/guide/agent-workflow.zh-CN.md"].map((name) => {
      const path = join(repoDir, name);
      return [name, existsSync(path) ? readFileSync(path, "utf8") : ""];
    })),
    ...(usageEn !== undefined ? { usageEn } : {}),
    ...(skillDoc !== undefined ? { skillDoc } : {}),
    skillTopics: Object.fromEntries((existsSync(topics) ? readdirSync(topics) : []).filter((name) => name.endsWith(".md")).map((name) => [name, readFileSync(join(topics, name), "utf8")])),
    manifest,
    iconPng,
    coverPng,
    guides,
  });
}

function computeMinorAgeDays(repoDir: string, syncedVersion: string | null, ref: string): number | null {
  const baseRef = syncedVersion && tryRunGit(repoDir, ["rev-parse", "--verify", `v${syncedVersion}`])
    ? `v${syncedVersion}`
    : null;
  if (!baseRef) return null;
  const oldestIso = tryRunGit(repoDir, [
    "log",
    "--reverse",
    "--format=%cI",
    "-n",
    "1",
    `${baseRef}..${ref}`,
    "--",
    "package.json",
  ]);
  if (!oldestIso) return null;
  const ts = Date.parse(oldestIso);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
}

async function buildBrief(repoDir: string): Promise<Record<string, unknown>> {
  const pkg = JSON.parse(readFileSync(join(repoDir, "package.json"), "utf8")) as { readonly version?: string };
  const currentVersion = pkg.version ?? "0.0.0";
  const check = await readLocalRepoDocsCheck(repoDir);
  const syncedTag = check.syncedVersion ? `v${check.syncedVersion}` : null;
  const baseRef =
    (syncedTag && tryRunGit(repoDir, ["rev-parse", "--verify", syncedTag]) ? syncedTag : null) ??
    tryRunGit(repoDir, ["log", "-n", "1", "--format=%H", "--", "README.md"]);
  const commitRange = baseRef ? `${baseRef}..HEAD` : null;
  const commits = commitRange
    ? (tryRunGit(repoDir, ["log", "--oneline", commitRange]) ?? "").split(/\r?\n/).filter(Boolean)
    : [];
  const changedFiles = commitRange
    ? (tryRunGit(repoDir, ["diff", "--name-only", commitRange]) ?? "").split(/\r?\n/).filter(Boolean)
    : [];
  const panelChanged = changedFiles.some(
    (f) => f.startsWith("src/apps/plugin/panel") || f.startsWith("messages/") || f === "orca-plugin.json",
  );
  const cliChanged = changedFiles.some((f) => f.startsWith("src/apps/cli/"));
  return {
    currentVersion,
    syncedVersion: check.syncedVersion,
    baseRef,
    commitsCount: commits.length,
    featCommits: commits.filter((c) => /^[0-9a-f]+\s+feat(?:\(|:|!)/.test(c)),
    panelChanged,
    cliChanged,
    docsCheck: check,
  };
}

function parseArgs(argv: readonly string[]): {
  readonly mode: "check" | "precheck" | "brief";
  readonly repoDir: string;
  readonly weeklyDay: number;
  readonly timeZone: string;
  readonly json: boolean;
  readonly noFetch: boolean;
  readonly skipPrCheck: boolean;
} {
  let mode: "check" | "precheck" | "brief" = "check";
  let repoDir = ROOT;
  let weeklyDay = 1;
  let timeZone = "Asia/Shanghai";
  let json = false;
  let noFetch = false;
  let skipPrCheck = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--precheck") mode = "precheck";
    else if (arg === "--check") mode = "check";
    else if (arg === "--brief") mode = "brief";
    else if (arg === "--json") json = true;
    else if (arg === "--no-fetch") noFetch = true;
    else if (arg === "--skip-pr-check") skipPrCheck = true;
    else if (arg === "--repo" && argv[i + 1]) {
      repoDir = resolve(argv[i + 1]!);
      i += 1;
    } else if (arg === "--weekly-day" && argv[i + 1]) {
      weeklyDay = Number.parseInt(argv[i + 1]!, 10);
      i += 1;
    } else if (arg === "--tz" && argv[i + 1]) {
      timeZone = argv[i + 1]!;
      i += 1;
    }
  }
  return { mode, repoDir, weeklyDay, timeZone, json, noFetch, skipPrCheck };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.mode === "check") {
    const res = await readLocalRepoDocsCheck(args.repoDir);
    if (args.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (!res.ok) {
      console.error("ERROR: Showcase docs check failed:");
      for (const err of res.errors) console.error(`  - ${err}`);
    } else {
      console.log(
        `OK: Showcase docs check passed (${res.checkedCommands} CLI commands verified, synced=${res.syncedVersion}).`,
      );
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (args.mode === "brief") {
    const brief = await buildBrief(args.repoDir);
    console.log(JSON.stringify(brief, null, 2));
    return;
  }

  if (!args.noFetch) {
    try {
      runGit(args.repoDir, ["fetch", "--quiet", "origin", "main"]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (args.json) {
        console.log(JSON.stringify({ shouldRun: false, reason: "git_fetch_failed", detail: msg }));
      } else {
        console.error(`SKIP: git fetch origin main failed: ${msg}`);
      }
      process.exit(1);
    }
  }

  const ref = args.noFetch ? "HEAD" : "origin/main";
  const pkgRaw = tryRunGit(args.repoDir, ["show", `${ref}:package.json`]);
  const readmeRaw = tryRunGit(args.repoDir, ["show", `${ref}:README.md`]);
  if (!pkgRaw || !readmeRaw) {
    if (args.json) {
      console.log(JSON.stringify({ shouldRun: false, reason: "ref_read_failed", ref }));
    } else {
      console.error(`SKIP: unable to read package.json or README.md from ${ref}.`);
    }
    process.exit(1);
  }

  const latestVersion = (JSON.parse(pkgRaw) as { readonly version?: string }).version ?? "";
  const syncedVersion = extractSyncedVersion(readmeRaw);
  const prState = args.skipPrCheck
    ? { hasOpenSyncPr: false, prCheckFailed: false }
    : checkOpenShowcasePr(args.repoDir);
  const dayOfWeek = getDayOfWeekInTimezone(new Date(), args.timeZone);
  const minorAgeDays = computeMinorAgeDays(args.repoDir, syncedVersion, ref);

  const decision = evaluateShowcasePrecheck({
    syncedVersion,
    latestVersion,
    dayOfWeek,
    weeklyDay: args.weeklyDay,
    hasOpenSyncPr: prState.hasOpenSyncPr,
    prCheckFailed: prState.prCheckFailed,
    minorAgeDays,
  });

  if (args.json) {
    console.log(JSON.stringify({ ...decision, dayOfWeek, weeklyDay: args.weeklyDay, timeZone: args.timeZone, minorAgeDays }));
  } else {
    console.log(
      `${decision.shouldRun ? "TRIGGER" : "SKIP"}: ${decision.reason} (synced=${decision.syncedVersion ?? "none"}, latest=${decision.latestVersion})`,
    );
  }
  process.exit(decision.shouldRun ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
