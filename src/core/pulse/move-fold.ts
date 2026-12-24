/**
 * Pure fold helpers for moving a single pulse item between projects
 * (change pulse-notices, design D10.1).
 *
 * Kept in a leaf module beside `fold.ts` so `fold.ts` stays near its
 * baseline line count.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import type { PulseAuthority } from "./constants.ts";
import type { PulseDiffOp } from "./types.ts";

/** One `(project, n)` token an item held before it moved away. */
export interface FormerHeldToken {
  readonly project: string;
  readonly n: number;
}

/** One applied move of an item in fold order. */
export interface AppliedMove {
  readonly projectId: string;
  readonly seq: number;
}

/** Record that `item` previously held `(project, n)` before a move. */
export function recordFormerToken(
  map: Map<string, FormerHeldToken[]>,
  item: string,
  project: string,
  n: number,
): void {
  const list = map.get(item) ?? [];
  list.push({ project, n });
  map.set(item, list);
}

/**
 * Apply one `move` token claim in `#walkTokens`: saves any previous held
 * token (or legacy renumber token) into `formerTokens`, claims `n` in the
 * target project (marking `displaced` if already held), and updates `shown`.
 */
export function walkMoveClaim(
  claim: { readonly item: string; readonly project: string; readonly n: number },
  numbers: Set<number>,
  shown: Map<
    string,
    {
      readonly project: string;
      readonly n: number;
      readonly displaced: boolean;
      readonly renumbered: { readonly from: number; readonly at: number } | null;
    }
  >,
  legacy: ReadonlyMap<string, { readonly project: string; readonly n: number }>,
  formerTokens: Map<string, FormerHeldToken[]>,
): void {
  const prev = shown.get(claim.item);
  if (prev !== undefined && !prev.displaced)
    recordFormerToken(formerTokens, claim.item, prev.project, prev.n);
  const prevLegacy = legacy.get(claim.item);
  if (prev === undefined && prevLegacy !== undefined)
    recordFormerToken(formerTokens, claim.item, prevLegacy.project, prevLegacy.n);
  const displaced = numbers.has(claim.n);
  if (!displaced) numbers.add(claim.n);
  shown.set(claim.item, { project: claim.project, n: claim.n, displaced, renumbered: null });
}

/**
 * Project-wide `renamed` and `adopted` diff entries that apply to an item,
 * accounting for moves: a rename applies only while the item held a token
 * in that project, and an adoption applies only before the item's first move.
 */
export function movedExtraDiffs<E extends { readonly target: string; readonly seq: number }>(
  item: {
    readonly form: "number" | "token";
    readonly initialForm: "number" | "token";
    readonly initialProject: string;
    readonly raiseSeq: number;
    readonly moves: ReadonlyArray<AppliedMove>;
  },
  initialProjectId: string | null,
  currentGroupId: string | null,
  renames: ReadonlyArray<E>,
  adoptions: ReadonlyArray<E>,
): E[] {
  const spans: Array<{
    readonly projectId: string | null;
    readonly fromSeq: number;
    readonly toSeq: number;
  }> = [];
  let projectId = initialProjectId;
  let fromSeq = item.raiseSeq;
  for (const move of item.moves) {
    spans.push({ projectId, fromSeq, toSeq: move.seq });
    projectId = move.projectId;
    fromSeq = move.seq;
  }
  spans.push({ projectId, fromSeq, toSeq: Number.POSITIVE_INFINITY });
  const tokenSince =
    item.initialForm === "number"
      ? (item.moves[0]?.seq ?? Number.POSITIVE_INFINITY)
      : item.raiseSeq;
  const firstMoveSeq = item.moves[0]?.seq ?? Number.POSITIVE_INFINITY;
  return [
    ...(item.form === "token"
      ? renames.filter(
          (e) =>
            e.seq > tokenSince &&
            spans.some((s) => s.projectId === e.target && e.seq > s.fromSeq && e.seq < s.toSeq),
        )
      : []),
    ...(item.initialForm === "number" && (item.moves.length > 0 || currentGroupId !== null)
      ? adoptions.filter(
          (e) => e.target === item.initialProject && item.raiseSeq < e.seq && e.seq < firstMoveSeq,
        )
      : []),
  ];
}

/** All former token spellings produced by prior `(project, n)` holdings and optional 2.2.0 numbers. */
export function expandFormerTokens(
  current: string,
  priorHeld: ReadonlyArray<FormerHeldToken>,
  lettersOf: (projectId: string) => {
    readonly letters: string;
    readonly former: ReadonlyArray<string>;
  },
  extra: ReadonlyArray<string>,
): string[] {
  const out = new Set<string>();
  for (const held of priorHeld) {
    const { letters, former } = lettersOf(held.project);
    out.add(`${letters}${held.n}`);
    for (const l of former) out.add(`${l}${held.n}`);
  }
  for (const spelling of extra) out.add(spelling);
  out.delete(current);
  return [...out];
}

/** Extract the move's claim number from a validated `pulse-move` record body. */
export function moveClaimNumber(record: StoreRecord): number {
  return (record.body["claim"] as { readonly n: number }).n;
}

/** Mutate an item accumulator for one applied `pulse-move` and return its token claim. */
export function applyMoveRecord(
  acc: {
    project: string;
    projectId: string | null;
    form: "number" | "token";
    updatedAt: number;
    updatedDevice: string;
    noticeChangedAt: number;
    readonly moves: AppliedMove[];
    readonly diff: Array<{
      readonly id: string;
      readonly at: number;
      readonly op: PulseDiffOp;
      readonly text: string | null;
      readonly spoken_text: string | null;
      readonly language: string | null;
      readonly device: string;
      readonly authority: PulseAuthority;
      /** Whether the sentence is the record's own; as in the fold's entries (change pulse-spoken-ear). */
      readonly fixed: boolean;
      /** The semantic marker of the record; a move carries none. */
      readonly via: "seen" | null;
      readonly answer: string | null;
      readonly reason: string | null;
      readonly seq: number;
    }>;
  },
  targetId: string,
  targetKey: string,
  record: StoreRecord,
  ms: number,
  seq: number,
): {
  readonly kind: "move";
  readonly item: string;
  readonly project: string;
  readonly n: number;
  readonly at: number;
  readonly record: StoreRecord;
  readonly seq: number;
} {
  acc.project = targetKey;
  acc.projectId = targetId;
  acc.form = "token";
  acc.moves.push({ projectId: targetId, seq });
  acc.diff.push({
    id: record.id,
    at: ms,
    op: "moved",
    text: null,
    spoken_text: null,
    // The owner's move: no agent wrote it.
    language: null,
    device: record.device,
    // The owner's verb (`o2b brain pulse move`), whatever body authority names.
    authority: "human",
    // The move record carries no sentence: the fixed one is rendered from
    // the template, with the summary after it (change pulse-spoken-ear).
    fixed: true,
    via: null,
    answer: null,
    reason: null,
    seq,
  });
  if (ms >= acc.updatedAt) {
    acc.updatedAt = ms;
    acc.updatedDevice = record.device;
  }
  if (ms > acc.noticeChangedAt) acc.noticeChangedAt = ms;
  return {
    kind: "move",
    item: record.body["item"] as string,
    project: targetId,
    n: moveClaimNumber(record),
    at: ms,
    record,
    seq,
  };
}
