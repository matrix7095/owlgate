import { normRepoPathKey } from "../../../kernel/path-key.js";

/** The projects of a host that the panel leaves out: the owner hid them in Orca, or they are not the root of a repository. */
export class HiddenPaths {
  readonly keys: Set<string>;
  readonly paths: string[];
  constructor(paths: readonly string[]) {
    this.paths = [...paths];
    this.keys = new Set(paths.map(normRepoPathKey).filter(Boolean));
  }
  has(path: string): boolean { return this.keys.has(normRepoPathKey(path)); }
  add(path: string | null): void {
    const key = normRepoPathKey(path ?? "");
    if (!path || this.keys.has(key)) return;
    this.keys.add(key);
    this.paths.push(path);
  }
  /** True for the policy file of a hidden project. */
  holdPolicy(policyPath: string | null): boolean {
    const key = normRepoPathKey(policyPath ?? "");
    return key !== "" && [...this.keys].some((hidden) => normRepoPathKey(`${hidden}/.owlgate/policy.yaml`) === key);
  }
}
