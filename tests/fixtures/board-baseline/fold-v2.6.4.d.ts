import type { StorePartition, StoreRecord } from "../../../src/core/store-engine/index.ts";

/** What the tests read of the board release 2.6.4 folds. */
export interface ReleasedBoardFold {
  readonly cards: ReadonlyMap<string, { readonly id: string; readonly state: string }>;
  readonly history: ReadonlyMap<
    string,
    ReadonlyArray<{
      readonly record: string;
      readonly outcome: string;
      readonly reason: string | null;
      readonly field: string | null;
    }>
  >;
}

export function foldBoard(
  placed: Iterable<{ readonly record: StoreRecord; readonly partition: StorePartition }>,
  options?: { readonly device?: string; readonly inboxExpiryDays?: number },
): ReleasedBoardFold;
