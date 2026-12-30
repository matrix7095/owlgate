import { existsSync } from "node:fs";
import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { findGitDirs, remoteIdentity, resolveEffectivePrimaryRoot, resolveOriginUrl, resolveRepoRoot } from "../../adapters/git/index.js";
import type { HistoryScope } from "../../adapters/sqlite/case-queries.js";
import { projectScope, type LocatedProject } from "./locate.js";
import { oncePerFolder } from "./snapshot.js";

/** Only for inspecting history. A local verdict does not establish review eligibility for an origin. */
export function historyScope(project: LocatedProject): HistoryScope {
  const { repo, localRepo, repoRoot, origin } = project;
  const scope = projectScope(project, resolveEffectivePrimaryRoot(repoRoot) ?? repoRoot);
  const common = canonicalProjectPathKey(findGitDirs(repoRoot)?.commonDir);
  const ownCheckout = oncePerFolder((path) => {
    const key = canonicalProjectPathKey(path);
    if (key === scope.repoRoot || key === scope.primaryRoot) return true;
    // A linked path can be occupied by a different repository before Git prunes its registration.
    return scope.registeredWorktreeKeys?.has(key) === true && canonicalProjectPathKey(resolveEffectivePrimaryRoot(path)) === scope.primaryRoot;
  });
  const sameOrigin = oncePerFolder((path) => {
    if (canonicalProjectPathKey(path) === scope.repoRoot || !existsSync(path)) return true;
    try { return canonicalProjectPathKey(resolveRepoRoot(path)) === canonicalProjectPathKey(path) && remoteIdentity(resolveOriginUrl(path)) === origin; }
    catch { return false; }
  });
  return {
    repo, localRepo,
    includes(label, path, source) {
      if (source?.origin) return label === repo && source.origin === origin;
      if (label === localRepo) return ownCheckout(path) && (!source || canonicalProjectPathKey(source.common_dir) === common);
      return label === repo && (!origin || sameOrigin(path));
    },
  };
}
