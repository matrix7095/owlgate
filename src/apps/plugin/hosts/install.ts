import { extractExecErrorDetail, isExecTimeoutError } from "../../../adapters/orca-cli/failure.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import { CliOutputReader } from "./cli-output.js";
import { openCliTerminal } from "./cli-terminal.js";
import { cleanTerminalLine } from "./frames.js";
import { currentEpoch, isOver, isTransportOff, runOrcaJson } from "./lifetime.js";
import { type CliTerminal, closeTerminal, isInUse, terminalArgs } from "./open-terminals.js";
import { pairedHost } from "./paired-host.js";
import { buildCliInstallCommand, type BundledCliPayload, packBundledCliPayload } from "./scripts/install.js";
import { INSTALL_ERR_RE, INSTALL_OK_RE, INSTALL_TITLE } from "./sweep.js";
import { findWorkspace } from "./workspaces.js";

/** Installs the CLI of this plugin on another host, through a terminal there. */
const TOTAL_MS = 90_000, OPEN_MS = 12_000, READY_MS = 20_000, SEND_MS = 25_000, POLL_MS = 350;
const READY_LINE = "@@OG-INSTALL-READY", BEGIN = "@@OG-PAYLOAD-BEGIN", END = "@@OG-PAYLOAD-END";

/** How much text fits into one call of the `orca` command. Windows limits the length of a command line, and more so for a batch file. */
export function resolveInstallChunkSize(orcaBin: string, wanted?: number, platform: NodeJS.Platform = process.platform): number {
  if (wanted !== undefined) return Math.max(256, wanted);
  if (platform !== "win32") return 32_000;
  return /\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? 6_000 : 24_000;
}

export interface InstallOptions { readonly orcaBin?: string; readonly timeoutMs?: number; readonly pluginRoot?: string; readonly chunkSize?: number; readonly locale?: SupportedLocale }
export interface InstallResult { readonly ok: boolean; readonly message: string }
/** Its message is for the owner. */
class InstallError extends Error {}

/** Set by `node tools/build.ts --preview`. The owner tries such a build on one host, and it must not reach the others. */
declare const __OWLGATE_PREVIEW__: boolean | undefined;

export async function installCliOnPairedEnv(envName: string, { orcaBin = resolveOrcaCliBin(), timeoutMs = TOTAL_MS, pluginRoot, chunkSize, locale = DEFAULT_LOCALE }: InstallOptions = {}): Promise<InstallResult> {
  if (typeof __OWLGATE_PREVIEW__ !== "undefined" && __OWLGATE_PREVIEW__) return { ok: false, message: "OwlGate preview build: the CLI on other hosts stays as it is." };
  const packed = packBundledCliPayload(pluginRoot);
  if (!packed.ok) return { ok: false, message: packed.error };
  const installation = new Installation(envName, orcaBin, packed.payload, resolveInstallChunkSize(orcaBin, chunkSize), Date.now() + timeoutMs, { locale });
  try {
    if (isTransportOff()) installation.assertActive();
    return { ok: true, message: await pairedHost(envName).enqueue(() => installation.run(), "high", false) };
  } catch (err) { return { ok: false, message: err instanceof InstallError ? err.message : extractExecErrorDetail(err) }; }
}

class Installation {
  private readonly startEpoch = currentEpoch();
  constructor(
    private readonly envName: string, private readonly orcaBin: string, private readonly payload: BundledCliPayload, private readonly chunkSize: number, private readonly deadline: number,
    private readonly locale: { readonly locale: SupportedLocale },
  ) {}

  assertActive(): void { if (isOver(this.startEpoch)) throw new InstallError(`Plugin unloaded; cancelled CLI installation on ${this.envName}.`); }

  /** Returns the message for the owner. */
  async run(): Promise<string> {
    const { envName, payload: { version }, locale } = this, host = pairedHost(envName);
    this.assertActive();
    host.closeTerminals();
    const terminal = await this.open();
    try {
      this.assertActive();
      const ready = await this.waitFor(terminal, (line) => line === READY_LINE, Math.min(this.deadline, Date.now() + READY_MS));
      if (!ready) throw new InstallError(m.worker_remote_cli_installer_timeout({ envName }, locale));
      await this.send(terminal);
      const installed = await this.waitFor(terminal, (line) => INSTALL_OK_RE.test(line), this.deadline);
      if (!installed) throw this.tooLate();
      host.closeTerminals();
      return installed.includes("SHIM-PRESERVED") ? m.worker_remote_cli_synced_preserved({ envName, version }, locale) : m.worker_remote_cli_synced({ envName, version }, locale);
    } finally { if (isInUse(terminal.id)) await closeTerminal(terminal); }
  }

  private async open(): Promise<CliTerminal> {
    const { envName, orcaBin, payload, locale } = this, host = pairedHost(envName), { workspace } = await findWorkspace(envName, { orcaBin });
    this.assertActive();
    if (!workspace) throw new InstallError(m.worker_remote_cli_no_workspace({ envName }, locale));
    const remainingMs = this.deadline - Date.now();
    if (remainingMs <= 0) throw this.tooLate();
    const terminal = await openCliTerminal({ orcaBin, runJson: runOrcaJson }, envName, workspace, INSTALL_TITLE, buildCliInstallCommand(workspace.isWindows, payload.sha256), Math.min(OPEN_MS, remainingMs)).catch((err: unknown) => {
      host.forgetWorkspace();
      throw new InstallError(m.worker_remote_cli_open_term_failed({ envName, detail: extractExecErrorDetail(err) }, locale));
    });
    if (terminal) return terminal;
    host.forgetWorkspace();
    throw new InstallError(m.worker_remote_cli_no_handle({ envName }, locale));
  }

  /** Null when the line does not come in time. Throws when the host reports an error. */
  private async waitFor(terminal: CliTerminal, isWanted: (line: string) => boolean, deadline: number): Promise<string | null> {
    const { envName, orcaBin, locale } = this, textOf = (line: string) => cleanTerminalLine(line).trim();
    const reader = new CliOutputReader({
      orcaBin, envName, id: terminal.id, runJson: runOrcaJson, cursor: terminal.cursor, firstLine: null, deadline, pollIntervalMs: POLL_MS,
      isDone: (lines) => lines.some((line) => isWanted(textOf(line)) || INSTALL_ERR_RE.test(textOf(line))), pause: (attempt) => [100, 200][attempt] ?? POLL_MS, assertActive: () => this.assertActive(),
    });
    await reader.read();
    terminal.cursor = reader.cursor;
    const lines = reader.lines.map(textOf), wanted = lines.find(isWanted), error = lines.find((line) => INSTALL_ERR_RE.test(line));
    if (error && !(wanted && INSTALL_OK_RE.test(wanted))) throw new InstallError(m.worker_remote_cli_install_failed({ envName, detail: error }, locale));
    return wanted ?? null;
  }

  private async send(terminal: CliTerminal): Promise<void> {
    const { envName, orcaBin, chunkSize, deadline, locale } = this, text = `${BEGIN}${this.payload.base64}${END}`, total = String(Math.ceil(text.length / chunkSize));
    for (let i = 0; i < text.length; i += chunkSize) {
      this.assertActive();
      const chunk = String(i / chunkSize + 1), late = () => new InstallError(m.worker_remote_cli_transfer_timeout({ envName, chunk, total }, locale)), failed = (cause: unknown) => new InstallError(m.worker_remote_cli_transfer_failed({ envName, chunk, total, detail: extractExecErrorDetail(cause) }, locale));
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw late();
      const reply = await runOrcaJson(orcaBin, terminalArgs("send", envName, terminal.id, "--text", text.slice(i, i + chunkSize)), Math.min(SEND_MS, remainingMs)).catch((err: unknown) => {
        throw isExecTimeoutError(err) || Date.now() >= deadline ? late() : failed(err);
      });
      if (reply?.["ok"] === false) throw failed(reply["error"] ?? "terminal send failed");
      if (Date.now() >= deadline) throw this.tooLate();
    }
  }
  private tooLate(): InstallError { return new InstallError(m.worker_remote_cli_install_timeout({ envName: this.envName }, this.locale)); }
}
