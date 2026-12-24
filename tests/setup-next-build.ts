import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

/** Tests that start their own process need the rewrite as a bundle. */
export default function buildNext(): void {
  execFileSync(process.execPath, [resolve(import.meta.dirname, "../tools/build.ts"), "--next"], { stdio: ["ignore", "ignore", "inherit"] });
}
