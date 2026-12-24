import type { Difference } from "./compare.js";

/** Bugs of the release that the rewrite corrects on purpose. The judge names them and does not fail. Any other value at the same place still fails. */
export interface Intended extends Omit<Difference, "path"> { readonly scenario: string; readonly at: RegExp; readonly reason: string }
export const INTENDED: readonly Intended[] = [
  {
    scenario: "paired-no-cli-and-unreachable", at: /(^steps\[9\]\.value\.snapshot|v1\.snapshot\.updated)\.cliAutoUpdate\.status$/, old: "syncing", new: "idle",
    reason: "the answer to a finished install by hand no longer says that the install still runs",
  },
];
export const intentOf = (scenario: string, { path, old, new: now }: Difference): Intended | undefined =>
  INTENDED.find((i) => i.scenario === scenario && i.at.test(path) && i.old === old && i.new === now);
