// Terminals of a fake paired host. Each one is a real shell in that host's own home directory.
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = (box) => join(box, "terminals");
const dirOf = (box, handle) => join(root(box), handle);

export function hostEnv(box, host) {
  const home = join(box, "hosts", host);
  return { ...process.env, HOME: home, PARITY_HOST: host, TMPDIR: join(home, "tmp"), PATH: `${join(home, "bin")}:/usr/bin:/bin` };
}

export function createTerminal(box, host, { title = "", command = "" } = {}) {
  mkdirSync(root(box), { recursive: true });
  const handle = `term_${host}_${readdirSync(root(box)).length + 1}`, dir = dirOf(box, handle);
  mkdirSync(dir);
  writeFileSync(join(dir, "in"), command ? `${command}\n` : "");
  const out = openSync(join(dir, "out"), "a"), env = hostEnv(box, host);
  const child = spawn("bash", ["-c", 'tail -n +1 -f "$1" | bash', "terminal", join(dir, "in")], { cwd: env.HOME, env, detached: true, stdio: ["ignore", out, out] });
  closeSync(out);
  child.unref();
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ handle, host, title, pid: child.pid }));
  return handle;
}

export function sendTerminal(box, handle, text) {
  if (!isOpen(box, handle)) return false;
  appendFileSync(join(dirOf(box, handle), "in"), `${text.replace(/\r$/, "")}\n`);
  return true;
}

export const isOpen = (box, handle) => existsSync(join(dirOf(box, handle), "meta.json")) && !existsSync(join(dirOf(box, handle), "closed"));

/** `garbled` in the Orca script names commands whose reply arrives damaged, although the host ran them. */
export function readTerminal(box, handle) {
  const read = (file) => readFileSync(join(dirOf(box, handle), file), "utf8"), lines = read("out").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const { garbled } = JSON.parse(readFileSync(join(box, "orca.json"), "utf8")), last = read("in").trimEnd().split("\n").at(-1);
  if (garbled && last.includes(garbled)) { const reply = lines.findLastIndex((l) => /@@OG-BEGIN/.test(l)); if (reply >= 0 && lines[reply + 1] !== undefined) lines[reply + 1] = "#"; }
  return lines;
}

export function closeTerminal(box, handle) {
  if (!isOpen(box, handle)) return false;
  writeFileSync(join(dirOf(box, handle), "closed"), "");
  const { pid } = JSON.parse(readFileSync(join(dirOf(box, handle), "meta.json"), "utf8"));
  try { process.kill(-pid, "SIGKILL"); } catch {}
  return true;
}

export const listTerminals = (box, host) => (existsSync(root(box)) ? readdirSync(root(box)) : [])
  .filter((handle) => isOpen(box, handle))
  .map((handle) => JSON.parse(readFileSync(join(dirOf(box, handle), "meta.json"), "utf8")))
  .filter((meta) => meta.host === host);

export const closeAllTerminals = (box) => { for (const handle of existsSync(root(box)) ? readdirSync(root(box)) : []) closeTerminal(box, handle); };
