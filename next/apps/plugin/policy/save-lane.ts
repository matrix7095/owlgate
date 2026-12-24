import { normalizeWorktreePathKey } from "../../../kernel/path-key.js";
import type { PolicySavePatch } from "../views/policy.js";
import { mergePolicySavePatch } from "./patch.js";

/** One change that the owner made. The hash and the path are those of the file that the owner saw. */
export interface PolicyEdit<C> { readonly patch: PolicySavePatch; readonly expectHash?: string | undefined; readonly expectPath?: string | undefined; /** What else belongs to the request. Edits are merged only when this is the same. */ readonly context: C }
/** `hash` and `path` describe the file after the write. */
export interface Written<R> { readonly result: R; readonly isOk: boolean; readonly isConflict: boolean; readonly hash: string | null; readonly path?: string | undefined }

interface Waiting<C, R> { edit: PolicyEdit<C>; readonly answer: Array<(result: R) => void>; readonly fail: Array<(err: unknown) => void> }
/** The file as our own writes left it, and the older states that led to it. */
interface Chain { readonly hash: string; readonly seen: ReadonlySet<string>; readonly paths: ReadonlySet<string> }
interface Broken<R> { readonly result: R; readonly seen: ReadonlySet<string>; readonly path: string | undefined }

const keyOf = (path: string | undefined): string => normalizeWorktreePathKey(path ?? "");
const isSamePath = (a: string | undefined, b: string | undefined): boolean => a === b || (a !== undefined && b !== undefined && keyOf(a) === keyOf(b));

/**
 * Saves the changes of one policy file one after another. The owner can click faster than a host answers, so a change that was made on
 * top of an earlier one still names the old hash. It is written against the newest hash, because the difference is our own work. When
 * somebody else changed the file, this change and all that were made on top of the same state are refused.
 */
export class SaveLane<C, R> {
  private readonly queue: Array<Waiting<C, R>> = [];
  private chain: Chain | null = null;
  private broken: Broken<R> | null = null;
  private running: Promise<void> | null = null;
  constructor(private readonly write: (edit: PolicyEdit<C>) => Promise<Written<R>>, private readonly isSameContext: (a: C, b: C) => boolean) {}

  get isBusy(): boolean { return this.running !== null; }
  async whenIdle(): Promise<void> { while (this.running) await this.running; }

  save(edit: PolicyEdit<C>): Promise<R> {
    return new Promise((answer, fail) => {
      const last = this.queue.at(-1);
      if (last && last.edit.expectHash === edit.expectHash && isSamePath(last.edit.expectPath, edit.expectPath) && this.isSameContext(last.edit.context, edit.context)) {
        last.edit = { ...last.edit, patch: mergePolicySavePatch(last.edit.patch, edit.patch) };
        last.answer.push(answer);
        last.fail.push(fail);
      } else this.queue.push({ edit, answer: [answer], fail: [fail] });
      this.running ??= this.drain();
    });
  }

  private async drain(): Promise<void> {
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      const { edit, answer, fail } = next;
      try {
        const result = await this.saveOne(edit);
        for (const give of answer) give(result);
      } catch (err) { for (const give of fail) give(err); }
    }
    [this.chain, this.broken, this.running] = [null, null, null];
  }

  private async saveOne(edit: PolicyEdit<C>): Promise<R> {
    const { expectHash, expectPath } = edit, { chain, broken } = this;
    if (broken && expectHash !== undefined && broken.seen.has(expectHash) && isSamePath(expectPath, broken.path)) return broken.result;
    const base = chain && expectHash !== undefined && chain.seen.has(expectHash) && (expectPath === undefined || chain.paths.has(keyOf(expectPath))) ? chain : null;
    const { result, isOk, isConflict, hash, path } = await this.write(base ? { ...edit, expectHash: base.hash } : edit), seen = [...(base?.seen ?? []), ...(expectHash === undefined ? [] : [expectHash])];
    if (isOk) {
      this.broken = null;
      this.chain = hash ? { hash, seen: new Set([...seen, hash]), paths: new Set([...(base?.paths ?? []), keyOf(expectPath), keyOf(path)].filter(Boolean)) } : null;
    } else if (isConflict && seen.length > 0) {
      this.broken = { result, seen: new Set(seen), path: expectPath };
      if (base) this.chain = null;
    }
    return result;
  }
}
