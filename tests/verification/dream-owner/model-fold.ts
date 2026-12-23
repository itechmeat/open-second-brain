/**
 * The owner fold of `verification/dream-owner/records.qnt` (`stepFold`) in
 * TypeScript: what a device is expected to say about the role for the
 * records a state of the model gives it, in the order the row folds them.
 * It shares no code with the fold of the module.
 */
export type ModelRecord =
  | { readonly kind: "claim" | "force"; readonly device: number }
  /** `nth` tells the requests of one device apart. */
  | { readonly kind: "request"; readonly device: number; readonly nth: number }
  | { readonly kind: "relinquish"; readonly device: number }
  | {
      readonly kind: "release";
      readonly device: number;
      readonly to: number;
      readonly nth: number;
    };

export interface ModelFold {
  readonly owner: number;
  readonly pending: number;
  readonly via: string | null;
  /** By device, what became of its latest request. */
  readonly outcomes: Readonly<Record<number, string>>;
}

const NONE = -1;

/** The role as a device says it, without which request of its device is pending. */
export function modelFold(records: ReadonlyArray<ModelRecord>): ModelFold {
  const { owner, pending, via, outcomes } = foldModel(records);
  return { owner, pending, via, outcomes };
}

/** The fold, with which request of the pending device waits. */
export function foldModel(
  records: ReadonlyArray<ModelRecord>,
): ModelFold & { readonly pendingNth: number } {
  let owner = NONE;
  let pending = NONE;
  let pendingNth = NONE;
  let via: string | null = null;
  const outcomes: Record<number, string> = {};
  const lose = (): void => {
    if (pending !== NONE) outcomes[pending] = "lost";
    pending = NONE;
  };
  for (const record of records) {
    const { kind, device } = record;
    if (kind === "claim" && owner === NONE) {
      [owner, via] = [device, "claim"];
    } else if (kind === "force" && owner !== device) {
      lose();
      [owner, via] = [device, "force"];
    } else if (kind === "request" && owner === NONE) {
      lose();
      [owner, via] = [device, "request"];
      outcomes[device] = "granted";
    } else if (kind === "request" && owner !== device) {
      lose();
      [pending, pendingNth] = [device, record.nth];
      outcomes[device] = "pending";
    } else if (kind === "relinquish" && owner === device) {
      lose();
      [owner, via] = [NONE, "release"];
    } else if (
      kind === "release" &&
      owner === device &&
      pending === record.to &&
      pendingNth === record.nth
    ) {
      outcomes[pending] = "granted";
      [owner, via, pending] = [pending, "release", NONE];
    }
  }
  return { owner, pending, via, outcomes, pendingNth };
}
