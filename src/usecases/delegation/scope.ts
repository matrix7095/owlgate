import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { readProjectSource } from "../../adapters/git/index.js";

export interface DelegationScope { readonly repo: string | null; readonly slug: string | null }

/** The slug is still the script input and may carry an old online restriction. It cannot prove a local grant. */
export function delegationScope(root: string | null | undefined, slug: string | null): DelegationScope {
  if (!slug?.startsWith("local/")) return { repo: slug, slug };
  try {
    if (root) {
      const { origin, common_dir: dir } = readProjectSource(root);
      const identity = origin ? ["origin", origin] : directoryIdentity(dir);
      if (identity) {
        const digest = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
        return { repo: `local//v1/${digest}`, slug };
      }
    }
  } catch {}
  return { repo: null, slug };
}

function directoryIdentity(dir: string) {
  const stat = statSync(dir, { bigint: true });
  return stat.isDirectory() ? [dir, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)] : null;
}
