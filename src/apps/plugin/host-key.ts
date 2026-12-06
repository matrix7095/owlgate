import { PAIRED_ENV_PREFIX } from "./orca-env.js";
import { DIRECT_SSH_PREFIX } from "./transport.js";

export type HostKey = string & { readonly __brand: "HostKey" };

export type ParsedHostKey =
  | { readonly kind: "local"; readonly raw: HostKey; readonly target: "local" }
  | { readonly kind: "paired"; readonly raw: HostKey; readonly envName: string }
  | { readonly kind: "direct_ssh"; readonly raw: HostKey; readonly sshTarget: string }
  | { readonly kind: "ssh"; readonly raw: HostKey; readonly sshTarget: string }
  | { readonly kind: "runtime"; readonly raw: HostKey; readonly runtimeId: string };

export function toHostKey(raw: string): HostKey {
  const trimmed = raw.trim();
  return (trimmed.length > 0 ? trimmed : "local") as HostKey;
}

export function parseHostKey(raw: string): ParsedHostKey {
  const key = toHostKey(raw);
  if (key === "local") return { kind: "local", raw: key, target: "local" };
  if (key.startsWith(PAIRED_ENV_PREFIX)) {
    return { kind: "paired", raw: key, envName: key.slice(PAIRED_ENV_PREFIX.length) };
  }
  if (key.startsWith(DIRECT_SSH_PREFIX)) {
    return { kind: "direct_ssh", raw: key, sshTarget: key.slice(DIRECT_SSH_PREFIX.length) };
  }
  if (key.startsWith("ssh:")) {
    return { kind: "ssh", raw: key, sshTarget: key.slice(4) };
  }
  return { kind: "runtime", raw: key, runtimeId: key };
}

export function hostKeyLabel(raw: string): string {
  const parsed = parseHostKey(raw);
  switch (parsed.kind) {
    case "local":
      return "本地";
    case "paired":
      return parsed.envName;
    case "direct_ssh":
    case "ssh":
      return parsed.sshTarget;
    case "runtime":
      return parsed.runtimeId;
  }
}

export function hostKeyMatchesEffectiveHost(hostId: string, effectiveHostId: string | null): boolean {
  if (!effectiveHostId) return false;
  const host = parseHostKey(hostId);
  if (host.kind === "local") return effectiveHostId === "local";
  if (host.kind === "direct_ssh") {
    return effectiveHostId === host.raw || effectiveHostId === `ssh:${host.sshTarget}`;
  }
  return effectiveHostId === host.raw;
}
