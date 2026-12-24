import { CLI_COMMAND_SPECS } from "./command-spec.js";

/** What the owner probably meant by a word that the CLI does not know. */
const OTHER_NAMES: Readonly<Record<string, string>> = { delegation: "presence", lease: "presence", leases: "presence" };

export function suggestCommand(raw: string): string | undefined {
  const word = raw.trim().toLowerCase();
  return Object.hasOwn(OTHER_NAMES, word) ? OTHER_NAMES[word] : findNearMiss(word, [...Object.keys(CLI_COMMAND_SPECS), "help"]);
}

/** The closest candidate within two typing errors, or within one for a short word. */
export function findNearMiss(input: string, candidates: readonly string[]): string | undefined {
  const word = input.trim().toLowerCase();
  let best: { readonly name: string; readonly errors: number } | undefined;
  for (const name of word ? candidates : []) {
    const errors = countTypingErrors(word, name.toLowerCase()), max = Math.max(word.length, name.length) >= 5 ? 2 : 1;
    if (errors > 0 && errors <= max && errors < (best?.errors ?? Infinity)) best = { name, errors };
  }
  return best?.name;
}

/** Letters that were added, left out, replaced or swapped with the next one (optimal string alignment). */
function countTypingErrors(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    const above = rows[i - 1]!, row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const isSwap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row.push(Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), isSwap ? rows[i - 2]![j - 2]! + 1 : Infinity));
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}
