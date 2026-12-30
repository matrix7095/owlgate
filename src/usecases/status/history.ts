import { existsSync } from "node:fs";
import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { findGitDirs, remoteIdentity, resolveEffectivePrimaryRoot, resolveOriginUrl, resolveRepoRoot } from "../../adapters/git/index.js";
import type { HistoryScope } from "../../adapters/sqlite/case-queries.js";
import { projectScope, type LocatedProject } from "./locate.js";
import { oncePerFolder } from "./snapshot.js";

function isCheckoutRoot(path: string): boolean {
  try { return canonicalProjectPathKey(resolveRepoRoot(path)) === canonicalProjectPathKey(path); }
  catch { return false; }
}

/** Only for inspecting history. A local verdict does not establish review eligibility for an origin. */
export function historyScope(project: LocatedProject): HistoryScope {
  const { repo, localRepo, repoRoot, origin } = project;
  const primary = resolveEffectivePrimaryRoot(repoRoot), scope = projectScope(project, primary ?? repoRoot);
  const common = canonicalProjectPathKey(findGitDirs(repoRoot)?.commonDir);
  const ownCheckout = oncePerFolder((path) => {
    const key = canonicalProjectPathKey(path);
    if (key === scope.repoRoot || key === scope.primaryRoot) return true;
    // Bare and separate Git directories have no primary checkout with a .git directory.
    if (!primary) return !!common && canonicalProjectPathKey(findGitDirs(path)?.commonDir) === common && isCheckoutRoot(path);
    // A linked path can be occupied by a different repository before Git prunes its registration.
    return scope.registeredWorktreeKeys?.has(key) === true && canonicalProjectPathKey(resolveEffectivePrimaryRoot(path)) === scope.primaryRoot;
  });
  const compatibleOrigin = oncePerFolder((path) => {
    if (canonicalProjectPathKey(path) === scope.repoRoot || !existsSync(path)) return true;
    if (!isCheckoutRoot(path)) return false;
    const url = resolveOriginUrl(path);
    return url === null || remoteIdentity(url) === origin;
  });
  return {
    repo, localRepo,
    includes(label, path, source) {
      if (source?.origin) return label === repo && source.origin === origin;
      if (label === localRepo) return ownCheckout(path) && (!source || canonicalProjectPathKey(source.common_dir) === common);
      return label === repo && (!origin || compatibleOrigin(path));
    },
  };
}
