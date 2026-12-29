import type { OrcaWorkerApi } from "orca/worker";
import { isPlainObject } from "../../../kernel/utils.js";
import { type HostKey, toHostKey } from "../host-key.js";
import { detectRuntimeLocale, isLocalePreference, isSupportedLocale, type LocalePreference, resolveLocale, type SupportedLocale } from "../i18n/index.js";
import { STORAGE } from "./storage-keys.js";

/** What the owner looks at: the host, the repository on each host, and the language. It also knows whether the plugin was unloaded. */
export class WorkerSession {
  private host = "local";
  private wasHostSet = false;
  private language = detectRuntimeLocale();
  private wasLocaleSet = false;
  private readonly hostListeners: Array<(previous: string) => void> = [];
  /** The repository that was chosen in the panel, and the one of the workspace that has the focus. */
  private readonly chosen = new Map<string, string>();
  private readonly focused = new Map<string, string>();
  /** Counts focus changes. Work that began before the last change must not show its result. */
  private focusChanges = 0;
  private follows = true;
  private followRevision = 0;
  private localFocusChanges = 0;
  focusedWorkspaceId: string | null = null;
  isDisposed = false;

  constructor(private readonly storage: OrcaWorkerApi["storage"]) {}

  get activeHost(): string { return this.host; }
  get locale(): SupportedLocale { return this.language; }
  hostOf(hostId?: string): HostKey { return toHostKey(hostId ?? this.host); }
  localeOf(request?: { readonly locale?: string | null }): SupportedLocale { return isSupportedLocale(request?.locale) ? request.locale : this.language; }

  onHostChange(listener: (previous: string) => void): void { this.hostListeners.push(listener); }
  setActiveHost(hostId?: string, repoRoot?: string | null): string {
    const next = this.hostOf(hostId), previous = this.host;
    if (hostId !== undefined) this.wasHostSet = true;
    if (next !== previous) {
      this.host = next;
      for (const listener of this.hostListeners) listener(previous);
      this.save(STORAGE.activeHost, next);
    }
    if (repoRoot) this.chooseRepo(next, repoRoot);
    return next;
  }

  chooseRepo(hostId: string, repoRoot: string): void { this.chosen.set(hostId, repoRoot); }
  focusRepo(hostId: string, repoRoot: string): void { this.focused.set(hostId, repoRoot); }
  chosenRepo(hostId: string): string | null { return this.chosen.get(hostId) ?? null; }
  focusedRepo(hostId: string): string | null { return this.focused.get(hostId) ?? null; }
  shownRepo(hostId: string): string | null {
    return this.isFollowing ? this.focusedRepo(hostId) ?? this.chosenRepo(hostId) : this.chosenRepo(hostId) ?? this.focusedRepo(hostId);
  }

  get isFollowing(): boolean { return this.follows; }
  setFollowing(follow: boolean): void {
    this.followRevision++;
    if (this.follows !== follow) this.nextFocus();
    this.follows = follow;
  }
  /** A panel choice made while reading storage always wins. */
  async readFollow(): Promise<void> {
    const revision = ++this.followRevision;
    const value = await this.storage.get(STORAGE.followWorkspace).catch(() => false);
    if (revision === this.followRevision) this.follows = value !== false;
  }

  get focusSeq(): number { return this.focusChanges; }
  get localFocusSeq(): number { return this.localFocusChanges; }
  nextFocus(): number { return ++this.focusChanges; }
  nextLocalFocus(): void { this.localFocusChanges += 1; }
  /** Without a number, the work does not depend on the focus. */
  isOutdated(focusSeq: number | undefined): boolean { return focusSeq !== undefined && focusSeq !== this.focusChanges; }

  setLocale(preference: LocalePreference, locale: string | null | undefined): SupportedLocale {
    this.wasLocaleSet = true;
    this.language = resolveLocale(preference, locale ?? detectRuntimeLocale());
    this.save(STORAGE.locale, { preference, locale: this.language });
    return this.language;
  }

  /** What the owner did since the start counts more than what was stored. */
  async readStored(): Promise<void> {
    const [host, locale] = await Promise.all([this.storage.get(STORAGE.activeHost).catch(() => null), this.storage.get(STORAGE.locale).catch(() => null), this.readFollow()]);
    if (!this.wasHostSet && typeof host === "string" && host.trim()) this.host = toHostKey(host);
    if (this.wasLocaleSet) return;
    if (isPlainObject(locale)) {
      const { preference, locale: saved } = locale;
      this.language = resolveLocale(isLocalePreference(preference) ? preference : "auto", typeof saved === "string" ? saved : detectRuntimeLocale());
    } else if (typeof locale === "string" && locale.trim()) this.language = resolveLocale(locale, detectRuntimeLocale());
  }

  private save(key: string, value: unknown): void { void this.storage.set(key, value).catch(() => {}); }
}
