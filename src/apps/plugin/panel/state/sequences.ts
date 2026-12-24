/** Numbers the requests of one kind. Only the newest one may change the panel, because an old answer can arrive late. */
export class Sequence {
  private newest = 0;
  get value(): number { return this.newest; }
  next(): number { return ++this.newest; }
  isNewest(id: number): boolean { return id === this.newest; }
}

export const sequences = {
  snapshot: new Sequence(), scopedPolicy: new Sequence(), models: new Sequence(), quotas: new Sequence(), diagnostics: new Sequence(), guidance: new Sequence(),
  /** The question which workspace is in front. */
  workspace: new Sequence(),
  /** Every switch that was carried out, also one that stayed on the host. */
  move: new Sequence(),
  /** A change to another host. */
  host: new Sequence(),
  /** The owner looks at something else, so the answer to an older click says nothing. */
  navigation: new Sequence(),
};
