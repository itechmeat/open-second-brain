/**
 * A small implementation of the claim of `verification/sample/model.qnt`:
 * at most one of the workers may hold it. `guarded` is the rule under
 * test; the seeded fault of the property sample is this parameter set
 * to `false`, never an edit of a file.
 */

/** One command of a generated sequence. */
export interface ClaimCommand {
  readonly kind: "acquire" | "release";
  readonly worker: string;
}

export class Claim {
  private readonly current = new Set<string>();

  constructor(private readonly guarded: boolean) {}

  /** The workers that hold the claim now. */
  holders(): ReadonlySet<string> {
    return this.current;
  }

  /** Take the claim; refused when the worker holds it, or when guarded and anyone holds it. */
  acquire(worker: string): boolean {
    if (this.current.has(worker)) return false;
    if (this.guarded && this.current.size > 0) return false;
    this.current.add(worker);
    return true;
  }

  /** Give the claim back; refused when the worker does not hold it. */
  release(worker: string): boolean {
    return this.current.delete(worker);
  }

  apply(command: ClaimCommand): boolean {
    return command.kind === "acquire" ? this.acquire(command.worker) : this.release(command.worker);
  }
}
