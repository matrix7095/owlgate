/** Building blocks of the task text that a reviewer or Oracle gets. */
export const formatFindingLoc = (file: string | null, line: number | null): string => file ? (line ? `${file}:${line}` : file) : "general";

export const appendSpecMetaHeader = (template: string, heading: string, meta: readonly string[]): string[] => [template.trim(), "", "---", "", heading, ...meta];
export const appendRetryErrorsSection = (lines: string[], retryErrors: readonly string[] | undefined, heading = "## Previous Format Errors (Fix and Re-Write)"): void => {
  if (retryErrors?.length) lines.push("", heading, ...retryErrors.map((err) => `- ${err}`));
};
export const appendJsonFormatSection = (lines: string[], intro: string, schemaExample: unknown, rulesLine?: string): void => {
  lines.push("", "## Required Conclusion JSON Format", intro, "```json", JSON.stringify(schemaExample, null, 2), "```", ...(rulesLine ? ["", rulesLine] : []));
};
/** The body cannot end its own block: marker look-alikes are escaped and the fence is longer than any backtick run inside. */
export const appendUntrustedBlock = (lines: string[], heading: string, tag: string, body: string, fence?: string): void => {
  const safe = body.replace(/<<<(?=(?:END_)?UNTRUSTED_)/g, "\\u003c<<");
  const ticks = "`".repeat((safe.match(/`{3,}/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3));
  lines.push("", heading, `<<<UNTRUSTED_${tag}>>>`, ...(fence ? [`${ticks}${fence}`, safe, ticks] : [safe]), `<<<END_UNTRUSTED_${tag}>>>`);
};
