import { parseRawDiffZ } from "../../src/kernel/git-output.js";

export const parseRawAndNumstatZ = (raw: string) => {
  const { rows, binaryPaths } = parseRawDiffZ(raw);
  return { raw: rows, binaryPaths };
};
