export interface RequestToken {
  readonly seq: number;
  isLatest(): boolean;
}

export class LatestRequestTracker {
  private counter = 0;
  private readonly latestByScope = new Map<string, number>();
  private readonly latestBySubkey = new Map<string, number>();

  begin(scope: string, subkey?: string): RequestToken {
    const seq = ++this.counter;
    this.latestByScope.set(scope, seq);
    if (subkey !== undefined) {
      this.latestBySubkey.set(subkey, seq);
    }
    return {
      seq,
      isLatest: () => this.isLatest(seq, scope, subkey),
    };
  }

  invalidate(scope: string): number {
    const seq = ++this.counter;
    this.latestByScope.set(scope, seq);
    return seq;
  }

  markScopeSeq(scope: string, seq: number): void {
    if (seq > (this.latestByScope.get(scope) ?? 0)) {
      this.latestByScope.set(scope, seq);
    }
  }

  isLatest(seq: number, scope: string, subkey?: string): boolean {
    if (seq < (this.latestByScope.get(scope) ?? 0)) return false;
    if (subkey !== undefined && seq < (this.latestBySubkey.get(subkey) ?? 0)) return false;
    return true;
  }

  isGlobalLatest(seq: number): boolean {
    return seq === this.counter;
  }

  currentSeq(scope: string): number {
    return this.latestByScope.get(scope) ?? 0;
  }
}
