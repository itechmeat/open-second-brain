/**
 * The generated properties of the pulse rows (design decision 6 of the
 * change `pulse-verification-pilot`). A history is a row's variant, the
 * order in which each reader receives the row's records (repeats and
 * omissions included), fresh ids for every envelope, item, project and
 * close, clock gaps that keep the row's order, ties and date classes, and
 * the time the readers read at. Every envelope is built with `buildRecord`
 * and checked by `verifyEnvelope` (`dictionary.ts`), and the row's relation
 * is checked against the fold at every prefix of every reader, stated from
 * the input facts the reader holds. A violation names the row's wrong
 * result first (`WRONG_RESULTS`), or `unexpected` for any other one.
 */
import * as fc from "fast-check";

import type { FoldedItem, PulseFold } from "../../../src/core/pulse/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  ITEM_IDS,
  MODEL_NULL,
  PROJECT,
  T,
  comparedBoard,
  envelopeOf,
  inputsOf,
  type InputSpec,
} from "./dictionary.ts";
import { WRONG_RESULTS, type PulseRow } from "./matrix.ts";
import type { Fold } from "./replay.ts";
import { firstDifference } from "./traces.ts";

/** Fixed, so every run explores the same histories. */
export const PROPERTY_SEED = 20261214;
export const PROPERTY_RUNS = 1000;
/** The fewest histories that must reach each counted situation. */
export const SITUATION_THRESHOLD = 10;
/** The most deliveries one reader receives in a history. */
export const MAX_DELIVERIES = 5;
/** The largest gap between two distinct clocks of a history, in milliseconds. */
export const MAX_GAP_MS = 100_000;
/** The latest clock a record before the readers' first reading time may have: T minus two. */
const LATEST_EARLY_OFFSET = -2;
/** The word that starts a violation that is not the row's named wrong result. */
export const UNEXPECTED = "unexpected";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ULID_HEAD = "01234567";

/** A legal ULID. */
const ulidArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...ULID_HEAD),
    fc.array(fc.constantFrom(...CROCKFORD), { minLength: 25, maxLength: 25 }),
  )
  .map(([head, rest]) => head + rest.join(""));

/** What a row varies. */
export interface RowDomain {
  readonly variants: ReadonlyArray<string>;
  readonly alphabet: ReadonlyArray<string>;
  readonly readers: 1 | 2;
  readonly times: ReadonlyArray<number>;
}

const one = (variants: string[], alphabet: string[], times: number[] = [-1]): RowDomain => ({
  variants,
  alphabet,
  readers: 1,
  times,
});

/** The domain of each row, as `verification/pulse/decisions.md` bounds it. */
export const DOMAINS: Readonly<Record<PulseRow, RowDomain>> = {
  sameBoard: { variants: ["tied"], alphabet: ["U", "V"], readers: 2, times: [-1] },
  oncePerId: one(["only"], ["P", "Q"]),
  fieldMerge: one(["keep", "clear"], ["U", "V"]),
  shownShape: one(["only"], ["N", "M"]),
  closeRank: one(["W", "H"], ["D", "F"]),
  latestSeen: one(["P", "Q", MODEL_NULL], ["P", "Q", "G", "F"]),
  afterAnswer: one(["only"], ["D", "P", "F"]),
  reopenOnce: one(["F", "D"], ["D", "F", "L", "K"]),
  roundFence: one(["W", "H"], ["D", "L", "F"]),
  answerRound: one(["only"], ["D", "L", "Q"]),
  retentionDue: one(["only"], ["E", "Z"], [-1, 0, 2]),
  archiveWinner: one(["only"], ["E", "D", "Z"], [2]),
  archiveSuperseded: one(["only"], ["E", "Z", "D"], [3]),
  firstClaim: one(["1", "2"], ["X", "Y"]),
  repairClaim: one(["only"], ["X", "Y", "R"]),
};

const TOKEN_ROWS: ReadonlySet<PulseRow> = new Set(["firstClaim", "repairClaim"]);

/** One generated history of a row. */
export interface History {
  readonly row: PulseRow;
  readonly variant: string;
  readonly inputs: Readonly<Record<string, InputSpec>>;
  /** Each reader's deliveries after its initial ones, in arrival order. */
  readonly deliveries: ReadonlyArray<ReadonlyArray<string>>;
  /** The time every reader reads at, as an offset from T. */
  readonly time: number;
}

/** The deliveries every reader starts with. */
export const initialOf = (row: PulseRow): string[] =>
  TOKEN_ROWS.has(row) ? ["PRJ"] : ["PRJ", "X"];

/** The identifiers a history renames: every envelope, item, project and close id of the dictionary. */
function identifiers(inputs: Readonly<Record<string, InputSpec>>): string[] {
  const ids = new Set<string>([PROJECT.id, ...Object.values(ITEM_IDS)]);
  for (const input of Object.values(inputs)) {
    ids.add(input.id);
    const ref = input.body["ref"];
    if (typeof ref === "string") ids.add(ref);
  }
  return [...ids].toSorted();
}

/** `value` with every string `renamed` holds replaced, deeply. */
function renamedIn(value: unknown, renamed: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return renamed.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => renamedIn(v, renamed));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renamedIn(v, renamed)]));
  }
  return value;
}

/**
 * The row's inputs with fresh ids and clocks: each clock before the first
 * reading time moves by the generated gaps, keeping its order and its ties
 * with the others and staying before T minus one; the clocks after it (an
 * archive at T plus one, a close at T plus two) keep their place among the
 * reading times.
 */
export function jittered(
  inputs: Readonly<Record<string, InputSpec>>,
  ids: ReadonlyArray<string>,
  gaps: ReadonlyArray<number>,
): Record<string, InputSpec> {
  const names = identifiers(inputs);
  const renamed = new Map(names.map((id, index) => [id, ids[index]!]));
  const early = [...new Set(Object.values(inputs).map((i) => i.offset))]
    .filter((o) => o <= LATEST_EARLY_OFFSET)
    .toSorted((a, b) => b - a);
  const moved = new Map<number, number>();
  let clock = LATEST_EARLY_OFFSET;
  early.forEach((offset, index) => {
    clock -= gaps[index]!;
    moved.set(offset, clock);
  });
  return Object.fromEntries(
    Object.entries(inputs).map(([symbol, input]) => [
      symbol,
      {
        ...input,
        id: renamed.get(input.id)!,
        offset: moved.get(input.offset) ?? input.offset,
        body: renamedIn(input.body, renamed) as Record<string, unknown>,
      },
    ]),
  );
}

/** How many identifiers and distinct early clocks a row renames and moves. */
function sizes(row: PulseRow): { readonly ids: number; readonly clocks: number } {
  const inputs = inputsOf(row, DOMAINS[row].variants[0]!);
  const clocks = new Set(
    Object.values(inputs)
      .map((i) => i.offset)
      .filter((o) => o <= LATEST_EARLY_OFFSET),
  );
  return { ids: identifiers(inputs).length, clocks: clocks.size };
}

/** The histories of `row`; `alphabet` and `variants` narrow the domain for a restricted generator. */
export function historyArb(
  row: PulseRow,
  narrow: {
    readonly alphabet?: ReadonlyArray<string>;
    readonly variants?: ReadonlyArray<string>;
  } = {},
): fc.Arbitrary<History> {
  const domain = DOMAINS[row];
  const alphabet = narrow.alphabet ?? domain.alphabet;
  const n = sizes(row);
  const reader = fc.array(fc.constantFrom(...alphabet), { maxLength: MAX_DELIVERIES });
  return fc
    .record({
      variant: fc.constantFrom(...(narrow.variants ?? domain.variants)),
      ids: fc.uniqueArray(ulidArb, { minLength: n.ids, maxLength: n.ids }),
      gaps: fc.array(fc.integer({ min: 1, max: MAX_GAP_MS }), {
        minLength: n.clocks,
        maxLength: n.clocks,
      }),
      deliveries: fc.array(reader, { minLength: domain.readers, maxLength: domain.readers }),
      time: fc.constantFrom(...domain.times),
    })
    .map(({ variant, ids, gaps, deliveries, time }) => ({
      row,
      variant,
      inputs: jittered(inputsOf(row, variant), ids, gaps),
      deliveries,
      time,
    }));
}

// ---- reading a fold

/** What a relation reads at one prefix of one reader. */
interface Prefix {
  readonly h: History;
  readonly held: ReadonlySet<string>;
  readonly fold: PulseFold;
}

const has = (p: Prefix, symbol: string): boolean => p.held.has(symbol);
const envId = (p: Prefix, symbol: string): string => p.h.inputs[symbol]!.id;
const refOf = (p: Prefix, symbol: string): string => p.h.inputs[symbol]!.body["ref"] as string;
/** The item a raise symbol names, from the history's own ids. */
const itemOf = (p: Prefix, key: "X" | "Y"): FoldedItem | undefined =>
  p.fold.items.get(p.h.inputs[key]!.body["item"] as string);
const rejected = (p: Prefix, symbol: string): boolean =>
  p.fold.rejected.some((r) => r.id === envId(p, symbol));
/** The symbol of the winning close the item shows, `null` without one. */
const winnerOf = (p: Prefix): string | null => {
  const close = itemOf(p, "X")?.close ?? null;
  if (close === null) return null;
  return ["D", "F", "G", "E"].find((s) => p.h.inputs[s]?.body["ref"] === close.ref) ?? close.ref;
};
const answerEntries = (p: Prefix, symbol: string) =>
  (itemOf(p, "X")?.answers ?? []).filter((a) => a.id === envId(p, symbol));

const named = (row: PulseRow, detail: string): string => `${WRONG_RESULTS[row]}: ${detail}`;
const unexpected = (detail: string): string => `${UNEXPECTED}: ${detail}`;

/** The relation of each single-reader row at one prefix: `null` when it holds. */
const RELATIONS: Readonly<Record<Exclude<PulseRow, "sameBoard">, (p: Prefix) => string | null>> = {
  oncePerId: (p) => {
    for (const id of ["P", "Q"]) {
      const count = answerEntries(p, id).length;
      const want = has(p, id) ? 1 : 0;
      if (count > 1) return named("oncePerId", `${id} appears ${count} times`);
      if (count !== want) return unexpected(`${id} appears ${count} times, expected ${want}`);
    }
    return null;
  },
  fieldMerge: (p) => {
    const stored = itemOf(p, "X")!.stored;
    const summary = has(p, "V") ? "Blue" : has(p, "U") ? "Red" : "Base";
    const details = has(p, "V") && p.h.variant === "clear" ? null : has(p, "U") ? "Extra" : null;
    if (details === null && has(p, "V") && stored.details !== null) {
      return named("fieldMerge", `details ${String(stored.details)}`);
    }
    if (stored.summary !== summary || stored.details !== details) {
      return unexpected(`summary ${stored.summary}, details ${String(stored.details)}`);
    }
    return null;
  },
  shownShape: (p) => {
    const x = itemOf(p, "X")!;
    const meanwhile = has(p, "M") ? "Later" : has(p, "N") ? null : "Work";
    if (x.stored.meanwhile !== meanwhile)
      return unexpected(`stored meanwhile ${String(x.stored.meanwhile)}`);
    if (has(p, "N")) {
      if (x.fields.meanwhile !== null)
        return named("shownShape", `meanwhile ${x.fields.meanwhile}`);
      if (x.fields.waiting !== null)
        return unexpected(`a notice shows waiting ${x.fields.waiting}`);
    } else if (firstDifference(x.fields, x.stored) !== null) {
      return unexpected("a question shows another shape than it stores");
    }
    return null;
  },
  closeRank: (p) => {
    const both = has(p, "D") && has(p, "F");
    const want = both
      ? p.h.variant === "H"
        ? "F"
        : "D"
      : has(p, "D")
        ? "D"
        : has(p, "F")
          ? "F"
          : null;
    const got = winnerOf(p);
    if (want === "D" && got === "F") return named("closeRank", "F won over D");
    return got === want ? null : unexpected(`winner ${String(got)}, expected ${String(want)}`);
  },
  latestSeen: (p) => {
    const latest = has(p, "Q") ? "Q" : has(p, "P") ? "P" : null;
    for (const c of ["G", "F"]) {
      const sees = c === "G" ? "Q" : p.h.variant;
      const want = has(p, c) && latest !== null && sees !== latest;
      const got = rejected(p, c);
      if (want && !got && itemOf(p, "X")!.state !== "answered") {
        return named("latestSeen", `${c} naming ${sees} after ${latest} took the round`);
      }
      if (want !== got) return unexpected(`${c} rejected ${String(got)}, expected ${String(want)}`);
    }
    return null;
  },
  afterAnswer: (p) => {
    if (!(has(p, "D") && has(p, "P") && has(p, "F"))) return null;
    const got = winnerOf(p);
    if (got === "D") return named("afterAnswer", "D wins after P and F");
    const x = itemOf(p, "X")!;
    if (got !== "F" || x.state !== "withdrawn" || answerEntries(p, "D").length !== 0) {
      return unexpected(`winner ${String(got)}, state ${x.state}`);
    }
    return null;
  },
  reopenOnce: (p) => {
    const winner = has(p, "D") ? "D" : has(p, "F") ? "F" : null;
    const lValid = has(p, "L") && winner !== null && p.h.variant === winner;
    const kValid = !lValid && has(p, "K") && winner === "D";
    const x = itemOf(p, "X")!;
    const round = lValid || kValid ? 2 : 1;
    const reason = lValid ? "First" : kValid ? "Second" : null;
    if (round === 1 && x.round === 2 && x.reopenReason === "First" && p.h.variant !== winner) {
      return named("reopenOnce", `L naming ${p.h.variant} started round two`);
    }
    return x.round === round && x.reopenReason === reason
      ? null
      : unexpected(
          `round ${x.round} reason ${String(x.reopenReason)}, expected ${round} ${String(reason)}`,
        );
  },
  roundFence: (p) => {
    const reopened = has(p, "D") && has(p, "L");
    const want = has(p, "F") && reopened && p.h.variant === "W";
    const got = rejected(p, "F");
    const x = itemOf(p, "X")!;
    if (want && !got && x.state === "withdrawn") return named("roundFence", `round ${x.round}`);
    if (want !== got) return unexpected(`F rejected ${String(got)}, expected ${String(want)}`);
    if (has(p, "F") && reopened && p.h.variant === "H" && (x.round !== 2 || winnerOf(p) !== "F")) {
      return unexpected(`round ${x.round} winner ${String(winnerOf(p))}`);
    }
    return null;
  },
  answerRound: (p) => {
    const round = has(p, "D") && has(p, "L") ? 2 : 1;
    const q = answerEntries(p, "Q")[0]?.round;
    if (has(p, "Q") && round === 2 && q === 1) return named("answerRound", "Q in round one");
    if (has(p, "Q") && q !== round) return unexpected(`Q in round ${String(q)}, expected ${round}`);
    const d = answerEntries(p, "D")[0]?.round;
    if (has(p, "D") && d !== 1) return unexpected(`D's note in round ${String(d)}`);
    return null;
  },
  retentionDue: (p) => {
    const ended = has(p, "E") && p.h.time >= 0;
    const recorded = has(p, "E") && has(p, "Z");
    const x = itemOf(p, "X")!;
    const due = p.fold.dueArchives;
    const wantDue = ended && !recorded;
    if (wantDue && !x.archived && due.length === 0)
      return named("retentionDue", `at offset ${p.h.time}`);
    if (x.archived !== (ended || recorded)) return unexpected(`archived ${String(x.archived)}`);
    const dueOk = wantDue
      ? due.length === 1 && due[0]!.closes === refOf(p, "E") && due[0]!.round === 1
      : due.length === 0;
    return dueOk ? null : unexpected(`${due.length} due archives`);
  },
  archiveWinner: (p) => {
    const want = has(p, "Z") && !(has(p, "E") && !has(p, "D"));
    const got = rejected(p, "Z");
    if (want && !got && has(p, "D")) return named("archiveWinner", "Z admitted after D");
    return want === got ? null : unexpected(`Z rejected ${String(got)}, expected ${String(want)}`);
  },
  archiveSuperseded: (p) => {
    if (!has(p, "D")) return null;
    const x = itemOf(p, "X")!;
    if (x.archived && x.archiveRecorded) return named("archiveSuperseded", "D archived by Z");
    return winnerOf(p) === "D" && !x.archived && !x.archiveRecorded
      ? null
      : unexpected(`winner ${String(winnerOf(p))}, archived ${String(x.archived)}`);
  },
  firstClaim: (p) => {
    const claim = p.h.variant === "2" ? 2 : 1;
    const x = itemOf(p, "X");
    const y = itemOf(p, "Y");
    if (has(p, "X") && (x?.number !== "al1" || x.displaced))
      return unexpected(`X ${String(x?.number)}`);
    if (!has(p, "Y")) return null;
    const displaced = has(p, "X") && claim === 1;
    if (displaced && y?.number === "al1" && !y.displaced)
      return named("firstClaim", "Y holds al1 beside X");
    return y?.number === `al${claim}` && y.displaced === displaced
      ? null
      : unexpected(`Y ${String(y?.number)} displaced ${String(y?.displaced)}`);
  },
  repairClaim: (p) => {
    const collision = has(p, "X") && has(p, "Y");
    const repaired = collision && has(p, "R");
    const x = itemOf(p, "X");
    const y = itemOf(p, "Y");
    if (has(p, "X") && (x?.number !== "al1" || x.displaced || x.was !== null)) {
      return unexpected(`X ${String(x?.number)}`);
    }
    if (has(p, "R") && rejected(p, "R") === has(p, "Y")) return unexpected("R's rejection");
    if (!has(p, "Y")) return null;
    if (repaired && y?.number === "al1" && y.displaced)
      return named("repairClaim", "R left Y at al1");
    const ok = repaired
      ? y?.number === "al2" && !y.displaced && y.was === "al1"
      : y?.number === "al1" && y.displaced === collision && y.was === null;
    return ok ? null : unexpected(`Y ${String(y?.number)} displaced ${String(y?.displaced)}`);
  },
};

/** The envelopes of a history, each built and verified once. */
function envelopesOf(h: History): ReadonlyMap<string, StoreRecord> {
  return new Map(Object.entries(h.inputs).map(([symbol, input]) => [symbol, envelopeOf(input)]));
}

/** The board of `reader` after its first `length` deliveries. */
function boardAt(
  h: History,
  fold: Fold,
  envelopes: ReadonlyMap<string, StoreRecord>,
  reader: number,
  length: number,
) {
  const symbols = [...initialOf(h.row), ...h.deliveries[reader]!.slice(0, length)];
  return {
    held: new Set(symbols),
    fold: fold(
      symbols.map((s) => envelopes.get(s)!),
      { now: T + h.time },
    ),
  };
}

/** The first violation of the row's relation in `h` under `fold`, at any prefix of any reader; `null` when none. */
export function violation(h: History, fold: Fold): string | null {
  const envelopes = envelopesOf(h);
  if (h.row === "sameBoard") {
    const boards = h.deliveries.map((d, reader) =>
      Array.from({ length: d.length + 1 }, (_v, n) => boardAt(h, fold, envelopes, reader, n)),
    );
    for (const a of boards[0]!) {
      for (const b of boards[1]!) {
        if ([...a.held].toSorted().join() !== [...b.held].toSorted().join()) continue;
        const item = h.inputs["X"]!.body["item"] as string;
        const sa = a.fold.items.get(item)?.stored.summary;
        const sb = b.fold.items.get(item)?.stored.summary;
        if (sa !== sb) return named("sameBoard", `${String(sa)} and ${String(sb)}`);
        const path = firstDifference(comparedBoard(a.fold), comparedBoard(b.fold));
        if (path !== null) return unexpected(`boards differ at ${path}`);
      }
    }
    return null;
  }
  const relation = RELATIONS[h.row];
  for (let n = 0; n <= h.deliveries[0]!.length; n += 1) {
    const { held, fold: f } = boardAt(h, fold, envelopes, 0, n);
    const found = relation({ h, held, fold: f });
    if (found !== null)
      return `${found} (after ${h.deliveries[0]!.slice(0, n).join(" ") || "nothing"})`;
  }
  return null;
}

/** The property of `row` on `fold`: a violation is thrown with its message. */
export function rowProperty(
  row: PulseRow,
  fold: Fold,
  arb: fc.Arbitrary<History> = historyArb(row),
) {
  return fc.property(arb, (h) => {
    const found = violation(h, fold);
    if (found !== null) throw new Error(found);
  });
}

// ---- situations

const final = (h: History, reader = 0): ReadonlySet<string> => new Set(h.deliveries[reader]);
const holds = (h: History, ...symbols: string[]): boolean => symbols.every((s) => final(h).has(s));
const lacks = (h: History, symbol: string): boolean => !final(h).has(symbol);
const firstIndex = (h: History, symbol: string, reader = 0): number =>
  h.deliveries[reader]!.indexOf(symbol);
const repeated = (h: History): boolean => new Set(h.deliveries[0]).size < h.deliveries[0]!.length;
/** Whether the first deliveries of `symbols` came in the reverse of the order listed. */
const reversed = (h: History, ...symbols: string[]): boolean =>
  holds(h, ...symbols) &&
  symbols.every((s, i) => i === 0 || firstIndex(h, s) < firstIndex(h, symbols[i - 1]!));

type Situations = Readonly<Record<string, (h: History) => boolean>>;

const orderOf = (h: History, reader: number): string =>
  h.deliveries[reader]!.filter((s, i, a) => a.indexOf(s) === i).join("");

/** The situations each row's histories must reach: both sides of its pair, its witness and its additional cases. */
export const SITUATIONS: Readonly<Record<PulseRow, Situations>> = {
  sameBoard: {
    left: (h) =>
      holds(h, "U", "V") && orderOf(h, 0) === orderOf(h, 1) && new Set(h.deliveries[1]).size === 2,
    right: (h) =>
      holds(h, "U", "V") && new Set(h.deliveries[1]).size === 2 && orderOf(h, 0) !== orderOf(h, 1),
  },
  oncePerId: {
    left: (h) => holds(h, "P", "Q") && !repeated(h),
    right: (h) => holds(h, "P", "Q") && repeated(h),
  },
  fieldMerge: {
    left: (h) => h.variant === "keep" && holds(h, "U", "V"),
    right: (h) => h.variant === "clear" && holds(h, "U", "V"),
    reversed: (h) => h.variant === "clear" && reversed(h, "U", "V"),
  },
  shownShape: {
    left: (h) => holds(h, "M") && lacks(h, "N"),
    right: (h) => holds(h, "N", "M"),
    reversed: (h) => reversed(h, "N", "M"),
  },
  closeRank: {
    left: (h) => h.variant === "W" && holds(h, "D", "F"),
    right: (h) => h.variant === "H" && holds(h, "D", "F"),
    reversed: (h) => h.variant === "W" && reversed(h, "D", "F"),
  },
  latestSeen: {
    left: (h) => h.variant === "P" && holds(h, "P", "Q", "F"),
    right: (h) => h.variant === "Q" && holds(h, "P", "Q", "F"),
    winningG: (h) => h.variant === "P" && holds(h, "P", "Q", "G", "F"),
    unseen: (h) => h.variant === MODEL_NULL && holds(h, "P", "Q", "F"),
  },
  afterAnswer: {
    left: (h) => holds(h, "D", "F") && lacks(h, "P"),
    right: (h) => holds(h, "D", "P", "F"),
    answeredFirst: (h) =>
      holds(h, "D", "P", "F") &&
      firstIndex(h, "F") > Math.max(firstIndex(h, "D"), firstIndex(h, "P")),
    reversed: (h) => reversed(h, "D", "P", "F"),
  },
  reopenOnce: {
    left: (h) => h.variant === "F" && holds(h, "D", "F", "L"),
    right: (h) => h.variant === "D" && holds(h, "D", "F", "L"),
    second: (h) => h.variant === "D" && holds(h, "D", "F", "L", "K"),
  },
  roundFence: {
    left: (h) => h.variant === "W" && holds(h, "D", "L", "F"),
    right: (h) => h.variant === "H" && holds(h, "D", "L", "F"),
    reversed: (h) => h.variant === "W" && reversed(h, "D", "L", "F"),
  },
  answerRound: {
    left: (h) => holds(h, "D", "Q") && lacks(h, "L"),
    right: (h) => holds(h, "D", "L", "Q"),
    reversed: (h) => reversed(h, "D", "L", "Q"),
  },
  retentionDue: {
    left: (h) => holds(h, "E") && lacks(h, "Z") && h.time < 0,
    right: (h) => holds(h, "E") && lacks(h, "Z") && h.time === 0,
    recorded: (h) => holds(h, "E", "Z") && h.time >= 0,
  },
  archiveWinner: {
    left: (h) => holds(h, "E", "Z") && lacks(h, "D"),
    right: (h) => holds(h, "E", "D", "Z"),
    reversed: (h) => reversed(h, "E", "D", "Z"),
  },
  archiveSuperseded: {
    left: (h) => holds(h, "E", "Z") && lacks(h, "D"),
    right: (h) => holds(h, "E", "Z", "D"),
    reversed: (h) => reversed(h, "E", "Z", "D"),
  },
  firstClaim: {
    left: (h) => h.variant === "1" && holds(h, "X", "Y"),
    right: (h) => h.variant === "2" && holds(h, "X", "Y"),
    reversed: (h) => h.variant === "1" && reversed(h, "X", "Y"),
  },
  repairClaim: {
    left: (h) => holds(h, "X", "Y") && lacks(h, "R"),
    right: (h) => holds(h, "X", "Y", "R"),
    renumberFirst: (h) => holds(h, "X", "Y", "R") && firstIndex(h, "R") < firstIndex(h, "Y"),
  },
};

/** The situation a row's witness restricts: the side of its pair that reaches it (`invariants.md`). */
export const WITNESS_SIDE: Readonly<Record<PulseRow, string>> = {
  sameBoard: "right",
  oncePerId: "right",
  fieldMerge: "right",
  shownShape: "right",
  closeRank: "left",
  latestSeen: "left",
  afterAnswer: "right",
  reopenOnce: "left",
  roundFence: "left",
  answerRound: "right",
  retentionDue: "right",
  archiveWinner: "right",
  archiveSuperseded: "right",
  firstClaim: "left",
  repairClaim: "right",
};

/** How many of the histories `arb` gives for the fixed seed reach each situation of `row`, each history counted once per situation. */
export async function situationCounts(
  row: PulseRow,
  arb: fc.Arbitrary<History> = historyArb(row),
): Promise<Record<string, number>> {
  const counts: Record<string, number> = Object.fromEntries(
    Object.keys(SITUATIONS[row]).map((s) => [s, 0]),
  );
  for (const h of await fc.sample(arb, { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS })) {
    for (const [name, reached] of Object.entries(SITUATIONS[row]))
      if (reached(h)) counts[name]! += 1;
  }
  return counts;
}

/** Every situation reached by fewer histories than the threshold. */
export function coverageProblems(
  row: PulseRow,
  counts: Readonly<Record<string, number>>,
): string[] {
  return Object.entries(counts)
    .filter(([, count]) => count < SITUATION_THRESHOLD)
    .map(
      ([name, count]) =>
        `${row}: ${name} reached by ${count} histories, fewer than ${SITUATION_THRESHOLD}`,
    );
}
