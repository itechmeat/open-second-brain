/**
 * The append of a board write whose close names an answer of the same
 * call (change pulse-notices, design D4 rule 5: an agent records the
 * owner's words with an `answer` change and closes the item in one call).
 *
 * An agent's close carries `sees`, the id of the latest owner answer its
 * device held, and the fold rejects one that does not name the round's
 * latest answer. A write plans its changes against a working copy, where
 * the answer of an earlier change of the call is a record built for that
 * copy alone: the store gives the record it appends an id of its own. So
 * the close of such a call is appended after its answer, in an append of
 * its own, naming the id the store gave the answer.
 *
 * A write with no such close is one append, as before. Both appends are
 * made under the board's write lock the caller holds. Should the second
 * fail, the answer stands and the close is not recorded; the item is then
 * `answered`, and a later close of it is taken.
 *
 * Returns the number of committed records when a later append fails;
 * the first append failure still throws. The caller refreshes and wakes
 * for the committed prefix and reports which changes need another call.
 * A leaf: it imports types only.
 */

import type { PlannedRecord } from "./change-context.ts";

/**
 * Append `planned` in order through `append`, which returns the ids the
 * store gave the records it was handed, in their order. `workingIds`
 * holds, beside each planned record, the id it had in the working copy
 * (`null` for one never applied to it). A record whose `sees` names the
 * working id of an earlier record of the call is appended after that
 * record's append has returned, with `sees` naming the stored id.
 */
export function appendInOrder(
  planned: ReadonlyArray<PlannedRecord>,
  workingIds: ReadonlyArray<string | null>,
  append: (records: ReadonlyArray<PlannedRecord>) => ReadonlyArray<string>,
): number {
  if (planned.length === 0) return 0;
  const placeOf = new Map<string, number>();
  for (const [index, id] of workingIds.entries()) if (id !== null) placeOf.set(id, index);
  // The append is cut after each record a later one names by `sees`.
  const cuts = new Set<number>();
  for (const [index, record] of planned.entries()) {
    const sees = record.body["sees"];
    const named = typeof sees === "string" ? placeOf.get(sees) : undefined;
    if (named !== undefined && named < index) cuts.add(named + 1);
  }
  if (cuts.size === 0) {
    append(planned);
    return planned.length;
  }
  const stored = new Map<string, string>();
  let from = 0;
  for (const cut of [...[...cuts].toSorted((a, b) => a - b), planned.length]) {
    if (cut <= from) continue;
    const part = planned.slice(from, cut).map((record): PlannedRecord => {
      const sees = record.body["sees"];
      const real = typeof sees === "string" ? stored.get(sees) : undefined;
      return real === undefined
        ? record
        : { kind: record.kind, body: { ...record.body, sees: real } };
    });
    let ids: ReadonlyArray<string>;
    try {
      ids = append(part);
    } catch (err) {
      if (from === 0) throw err;
      return from;
    }
    for (const [offset, id] of ids.entries()) {
      const working = workingIds[from + offset] ?? null;
      if (working !== null) stored.set(working, id);
    }
    from = cut;
  }
  return from;
}
