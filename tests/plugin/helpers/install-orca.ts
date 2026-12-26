import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Mode = "ok" | "json-error" | "hang" | "silent-final-error";

/** The installer calls this executable once per chunk. Keep the real process boundary
 * without booting Node or rewriting earlier chunks on every send. */
export function createInstallOrca(dir: string, mode: Mode = "ok") {
  const bin = join(dir, `fake-orca-${mode}`);
  // On Windows the locale test exercises the missing workspace path.
  if (process.platform !== "win32") {
    writeFileSync(bin, String.raw`#!/bin/sh
set -eu
op="$1 $2"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --command) command=$2; shift ;;
    --text) text=$2; shift ;;
    --enter) : > "$0.enter" ;;
  esac
  shift
done
reply='{"ok":true}'
case "$op" in
  "worktree list")
    reply='{"ok":true,"result":{"worktrees":[{"id":"wt-1","path":"/remote/repo"}]}}' ;;
  "terminal create")
    rm -f "$0.enter" "$0.closed"
    printf '%s' "$command" > "$0.command"
    : > "$0.sent"
    reply='{"ok":true,"result":{"terminal":{"handle":"term-install-1"}}}' ;;
  "terminal send")
    part=first
    if [ -s "$0.sent" ]; then part=later; fi
    printf '%s\000' "$text" >> "$0.sent"
    case "${mode}:$part" in
      json-error:later) echo '{"ok":false,"error":{"code":"relay_disconnected","message":"remote peer offline"}}'; exit 1 ;;
      hang:later) exec sleep 60 ;;
      silent-final-error:*) case "$text" in *@@OG-PAYLOAD-END*) exit 1 ;; esac ;;
    esac ;;
  "terminal read")
    # Remove the argument separators before looking for a marker split across sends.
    if tr -d '\000' < "$0.sent" | grep -Fq '@@OG-PAYLOAD-END'; then
      reply='{"ok":true,"result":{"terminal":{"tail":["@@OG-INSTALL-READY","@@OG-INSTALL-OK"],"nextCursor":2}}}'
    else
      reply='{"ok":true,"result":{"terminal":{"tail":["@@OG-INSTALL-READY"],"nextCursor":1}}}'
    fi ;;
  "terminal close") : > "$0.closed" ;;
esac
echo "$reply"
`, { mode: 0o755 });
  }
  return {
    bin,
    read: () => ({
      command: readFileSync(`${bin}.command`, "utf8"),
      sent: readFileSync(`${bin}.sent`, "utf8").split("\0").slice(0, -1),
      sentHadEnter: existsSync(`${bin}.enter`),
      closed: existsSync(`${bin}.closed`),
    }),
  };
}
