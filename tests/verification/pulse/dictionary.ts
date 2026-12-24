/**
 * The dictionary of `verification/pulse/mapping.md`: the concrete envelope
 * of every symbol of the pulse model for each row and variant, and the
 * translation of a model observation into the fields `foldPulse` returns.
 * The translation turns symbols into values and nothing else: it supplies
 * no default, reorders nothing and leaves out no mapped field.
 */
import type { FoldedItem, PulseFold } from "../../../src/core/pulse/index.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import { verifyEnvelope, type StoreRecord } from "../../../src/core/store-engine/index.ts";
import type { PulseRow } from "./matrix.ts";

type PulseAnswer = FoldedItem["answers"][number];
type PulseClose = NonNullable<FoldedItem["close"]>;

/** T, 2030-01-02T00:00:00.000Z: every time of the model is an offset from it in milliseconds. */
export const T = Date.UTC(2030, 0, 2);

/** The model's explicit JSON null. */
export const MODEL_NULL = "null";
/** The model's "no number" and "no time" of a `was` mark that is not set. */
export const NO_NUMBER = 0;
export const NO_TIME = -1_000_000_000;

export const DEVICE = { A: "dev-a", B: "dev-b", C: "dev-c" } as const;
export const AUTHORITY = { W: "agent", H: "human" } as const;
export const AGENT = "agent-1";

export const PROJECT = {
  key: "alpha",
  id: "01KD0000000000000000000001",
  name: "alpha",
  letters: "al",
  origin: "repository",
} as const;

export const ITEM_IDS: Readonly<Record<string, string>> = {
  X: "01KE0000000000000000000001",
  Y: "01KE0000000000000000000002",
};

export const ENVELOPE_IDS: Readonly<Record<string, string>> = {
  PRJ: "01KC0000000000000000000001",
  X: "01KC0000000000000000000002",
  Y: "01KC0000000000000000000003",
  U: "01KC0000000000000000000004",
  V: "01KC0000000000000000000005",
  N: "01KC0000000000000000000006",
  M: "01KC0000000000000000000007",
  P: "01KC0000000000000000000008",
  Q: "01KC0000000000000000000009",
  D: "01KC0000000000000000000010",
  F: "01KC0000000000000000000011",
  G: "01KC0000000000000000000012",
  L: "01KC0000000000000000000013",
  K: "01KC0000000000000000000014",
  E: "01KC0000000000000000000015",
  Z: "01KC0000000000000000000016",
  R: "01KC0000000000000000000017",
};

export const CLOSE_REFS: Readonly<Record<string, string>> = {
  D: "01KF0000000000000000000001",
  F: "01KF0000000000000000000002",
  G: "01KF0000000000000000000003",
  E: "01KF0000000000000000000004",
};

const KIND = {
  project: "pulse-project",
  raise: "pulse-raise",
  transition: "pulse-transition",
  archive: "pulse-archive-2",
  renumber: "pulse-renumber",
} as const;

const DAY = { jan1: "2030-01-01", jan2: "2030-01-02", jan3: "2030-01-03" } as const;
const RAISE_OFFSET = -10_000;
const PROJECT_OFFSET = -20_000;
const ARCHIVE_OFFSET = 1;
const LATE_D_OFFSET = 2;

/** Slot j of an alphabet, counting from one: T minus 1000 plus j. */
const slot = (j: number): number => -1000 + j;

/** One envelope of the model before it is built: its symbol's facts. */
export interface InputSpec {
  readonly id: string;
  readonly kind: string;
  readonly device: string;
  readonly offset: number;
  readonly body: Readonly<Record<string, unknown>>;
}

const textOf = (symbol: string): string => `Verification record ${symbol}.`;

const spec = (
  symbol: string,
  kind: string,
  device: string,
  offset: number,
  body: Record<string, unknown>,
): InputSpec => ({ id: ENVELOPE_IDS[symbol]!, kind, device, offset, body });

const project = (): InputSpec =>
  spec("PRJ", KIND.project, DEVICE.A, PROJECT_OFFSET, {
    key: PROJECT.key,
    id: PROJECT.id,
    name: PROJECT.name,
    letters: PROJECT.letters,
    origin: PROJECT.origin,
    authority: AUTHORITY.W,
  });

const raise = (symbol: "X" | "Y", device: string, offset: number, claim: number): InputSpec =>
  spec(symbol, KIND.raise, device, offset, {
    item: ITEM_IDS[symbol],
    project_id: PROJECT.id,
    claim: { n: claim },
    kind: "question",
    summary: "Base",
    details: null,
    waiting: "continuing",
    meanwhile: "Work",
    deadline: null,
    key: null,
    session: null,
    text: textOf(symbol),
    authority: AUTHORITY.W,
  });

const change = (
  symbol: string,
  device: string,
  offset: number,
  authority: string,
  body: Record<string, unknown>,
): InputSpec =>
  spec(symbol, KIND.transition, device, offset, {
    item: ITEM_IDS["X"],
    text: textOf(symbol),
    authority,
    ...body,
  });

const edit = (symbol: string, device: string, offset: number, fields: Record<string, unknown>) =>
  change(symbol, device, offset, AUTHORITY.W, { op: "edited", fields });

const answer = (symbol: "P" | "Q", device: string, offset: number): InputSpec =>
  change(symbol, device, offset, AUTHORITY.H, { op: "answered", answer: "Yes" });

const close = (
  symbol: string,
  op: "closed" | "withdrawn",
  device: string,
  offset: number,
  authority: string,
  o: { readonly answer: string | null; readonly keep: string; readonly sees: string | null },
): InputSpec =>
  change(symbol, device, offset, authority, {
    op,
    ref: CLOSE_REFS[symbol],
    round: 1,
    answer: o.answer,
    keep_until: o.keep,
    checkpoint: null,
    sees: o.sees === null ? null : ENVELOPE_IDS[o.sees],
  });

const d = (offset: number): InputSpec =>
  close("D", "closed", DEVICE.A, offset, AUTHORITY.H, {
    answer: "Done",
    keep: DAY.jan3,
    sees: null,
  });
const f = (offset: number, authority: string, sees: string | null): InputSpec =>
  close("F", "withdrawn", DEVICE.C, offset, authority, { answer: "Stop", keep: DAY.jan2, sees });
const g = (): InputSpec =>
  close("G", "closed", DEVICE.B, slot(3), AUTHORITY.W, {
    answer: "Seen",
    keep: DAY.jan2,
    sees: "Q",
  });
const e = (): InputSpec =>
  close("E", "withdrawn", DEVICE.C, slot(1), AUTHORITY.W, {
    answer: null,
    keep: DAY.jan1,
    sees: null,
  });
const reopen = (
  symbol: "L" | "K",
  device: string,
  offset: number,
  reason: string,
  closes: string,
) =>
  change(symbol, device, offset, AUTHORITY.W, {
    op: "reopened",
    closes: CLOSE_REFS[closes],
    reason,
    waiting: null,
    meanwhile: null,
  });
const z = (): InputSpec =>
  spec("Z", KIND.archive, DEVICE.C, ARCHIVE_OFFSET, {
    item: ITEM_IDS["X"],
    text: textOf("Z"),
    round: 1,
    reason: "retention",
    closes: CLOSE_REFS["E"],
    authority: AUTHORITY.W,
  });
const renumberY = (): InputSpec =>
  spec("R", KIND.renumber, DEVICE.C, slot(3), {
    item: ITEM_IDS["Y"],
    claim: { n: 2 },
    authority: AUTHORITY.W,
  });

const authorityOf = (variant: string): string => (variant === "H" ? AUTHORITY.H : AUTHORITY.W);
const seesOf = (variant: string): string | null => (variant === MODEL_NULL ? null : variant);

/** The row's records but the project and the raise of X. */
function rowInputs(row: PulseRow, variant: string): InputSpec[] {
  switch (row) {
    case "sameBoard":
      return [
        edit("U", DEVICE.A, slot(1), { summary: "Red", details: "Extra" }),
        edit("V", DEVICE.B, slot(1), { summary: "Blue" }),
      ];
    case "oncePerId":
      return [answer("P", DEVICE.A, slot(1)), answer("Q", DEVICE.B, slot(2))];
    case "fieldMerge":
      return [
        edit("U", DEVICE.A, slot(1), { summary: "Red", details: "Extra" }),
        edit(
          "V",
          DEVICE.B,
          slot(2),
          variant === "clear" ? { summary: "Blue", details: null } : { summary: "Blue" },
        ),
      ];
    case "shownShape":
      return [
        edit("N", DEVICE.A, slot(1), { kind: "notice", waiting: null, meanwhile: null }),
        edit("M", DEVICE.B, slot(2), { meanwhile: "Later" }),
      ];
    case "closeRank":
      return [d(slot(1)), f(slot(2), authorityOf(variant), null)];
    case "latestSeen":
      return [
        answer("P", DEVICE.A, slot(1)),
        answer("Q", DEVICE.B, slot(2)),
        g(),
        f(slot(4), AUTHORITY.W, seesOf(variant)),
      ];
    case "afterAnswer":
      return [d(slot(1)), answer("P", DEVICE.A, slot(2)), f(slot(3), AUTHORITY.W, "P")];
    case "reopenOnce":
      return [
        d(slot(1)),
        f(slot(2), AUTHORITY.W, null),
        reopen("L", DEVICE.A, slot(3), "First", variant),
        reopen("K", DEVICE.B, slot(4), "Second", "D"),
      ];
    case "roundFence":
      return [
        d(slot(1)),
        reopen("L", DEVICE.A, slot(2), "First", "D"),
        f(slot(3), authorityOf(variant), null),
      ];
    case "answerRound":
      return [
        d(slot(1)),
        reopen("L", DEVICE.A, slot(2), "First", "D"),
        answer("Q", DEVICE.B, slot(3)),
      ];
    case "retentionDue":
      return [e(), z()];
    case "archiveWinner":
      return [e(), d(slot(2)), z()];
    case "archiveSuperseded":
      return [e(), z(), d(LATE_D_OFFSET)];
    case "firstClaim":
      return [
        raise("X", DEVICE.A, slot(1), 1),
        raise("Y", DEVICE.B, slot(1), variant === "2" ? 2 : 1),
      ];
    case "repairClaim":
      return [raise("X", DEVICE.A, slot(1), 1), raise("Y", DEVICE.B, slot(1), 1), renumberY()];
  }
}

const TOKEN_ROWS: ReadonlySet<PulseRow> = new Set(["firstClaim", "repairClaim"]);

/** Every symbol of `row` under `variant` with its envelope facts. */
export function inputsOf(row: PulseRow, variant: string): Record<string, InputSpec> {
  const start = TOKEN_ROWS.has(row)
    ? [project()]
    : [project(), raise("X", DEVICE.A, RAISE_OFFSET, 1)];
  const byId = new Map(Object.entries(ENVELOPE_IDS).map(([symbol, id]) => [id, symbol]));
  return Object.fromEntries(
    [...start, ...rowInputs(row, variant)].map((s) => [byId.get(s.id)!, s]),
  );
}

/** An envelope that failed `verifyEnvelope`, refused before it reaches the fold. */
export class InvalidEnvelopeError extends Error {}

/** The envelope of `input`, built with `buildRecord` and refused unless `verifyEnvelope` accepts it. */
export function envelopeOf(input: InputSpec): StoreRecord {
  return verified(
    buildRecord({
      hlc: { physical: T + input.offset, counter: 0 },
      device: input.device,
      agent: AGENT,
      kind: input.kind,
      body: { ...input.body },
      topic: null,
      id: input.id,
    }),
  );
}

/** `record` when `verifyEnvelope` accepts it; an {@link InvalidEnvelopeError} naming the reason otherwise. */
export function verified(record: StoreRecord): StoreRecord {
  const check = verifyEnvelope(record);
  if (!check.ok) throw new InvalidEnvelopeError(`envelope ${record.id} refused: ${check.reason}`);
  return record;
}

// ---- the observation in the fold's terms

/** One item as replay compares it. */
export type ComparedItem = Pick<
  FoldedItem,
  | "id"
  | "projectId"
  | "number"
  | "displaced"
  | "was"
  | "wasUntil"
  | "round"
  | "state"
  | "reopenReason"
  | "archived"
  | "archiveRecorded"
  | "stored"
  | "fields"
  | "close"
  | "answers"
>;

/** A reader's board as replay compares it. */
export interface ComparedBoard {
  readonly items: Readonly<Record<string, ComparedItem>>;
  readonly rejected: ReadonlyArray<{ readonly id: string; readonly kind: string }>;
  readonly dueArchives: PulseFold["dueArchives"];
}

/** The model's view of an item, as the trace keeps it. */
export interface ModelView {
  readonly present: boolean;
  readonly number: number;
  readonly displaced: boolean;
  readonly was: number;
  readonly wasUntil: number;
  readonly round: number;
  readonly state: string;
  readonly reopenReason: string;
  readonly archived: boolean;
  readonly archiveRecorded: boolean;
  readonly stored: Readonly<Record<string, string>>;
  readonly fields: Readonly<Record<string, string>>;
  readonly close: string;
  readonly answers: ReadonlyArray<{ readonly id: string; readonly round: number }>;
}

/** The model's board of one reader, as the trace keeps it. */
export interface ModelObs {
  readonly x: ModelView;
  readonly y: ModelView;
  readonly rejected: ReadonlyArray<string>;
  readonly due: ReadonlyArray<{
    readonly item: string;
    readonly round: number;
    readonly closes: string;
  }>;
}

const FIELD_NAMES = ["kind", "summary", "details", "waiting", "meanwhile", "deadline"] as const;

const value = (symbolic: string): string | null => (symbolic === MODEL_NULL ? null : symbolic);
const token = (n: number): string => `${PROJECT.letters}${n}`;

function fieldsOf(symbolic: Readonly<Record<string, string>>): FoldedItem["fields"] {
  return Object.fromEntries(
    FIELD_NAMES.map((name) => [name, value(symbolic[name]!)]),
  ) as unknown as FoldedItem["fields"];
}

function inputOf(inputs: Readonly<Record<string, InputSpec>>, symbol: string): InputSpec {
  const input = inputs[symbol];
  if (input === undefined)
    throw new Error(`the trace names the symbol ${symbol}, which its inputs lack`);
  return input;
}

function closeOf(inputs: Readonly<Record<string, InputSpec>>, symbol: string): FoldedItem["close"] {
  if (symbol === MODEL_NULL) return null;
  const input = inputOf(inputs, symbol);
  return {
    ref: input.body["ref"] as string,
    state: input.body["op"] === "closed" ? "done" : "withdrawn",
    authority: input.body["authority"] as PulseClose["authority"],
    answer: input.body["answer"] as string | null,
    keepUntil: input.body["keep_until"] as string | null,
    checkpoint: input.body["checkpoint"] as string | null,
    replacedBy: null,
    at: T + input.offset,
    device: input.device,
  };
}

function answersOf(
  inputs: Readonly<Record<string, InputSpec>>,
  entries: ModelView["answers"],
): FoldedItem["answers"] {
  return entries.map((entry) => {
    const input = inputOf(inputs, entry.id);
    const owner = input.body["op"] === "answered";
    return {
      id: input.id,
      round: entry.round,
      text: input.body["answer"] as string,
      authority: (owner ? AUTHORITY.H : input.body["authority"]) as PulseAnswer["authority"],
      at: T + input.offset,
      device: input.device,
    };
  });
}

function itemOf(
  inputs: Readonly<Record<string, InputSpec>>,
  key: "X" | "Y",
  view: ModelView,
): ComparedItem {
  const marked = view.was !== NO_NUMBER;
  return {
    id: ITEM_IDS[key]!,
    projectId: PROJECT.id,
    number: token(view.number),
    displaced: view.displaced,
    was: marked ? token(view.was) : null,
    wasUntil: marked ? T + view.wasUntil : null,
    round: view.round,
    state: view.state as FoldedItem["state"],
    reopenReason: value(view.reopenReason),
    archived: view.archived,
    archiveRecorded: view.archiveRecorded,
    stored: fieldsOf(view.stored),
    fields: fieldsOf(view.fields),
    close: closeOf(inputs, view.close),
    answers: answersOf(inputs, view.answers),
  };
}

/** The board the model observed, in the fold's terms. */
export function expectedBoard(
  inputs: Readonly<Record<string, InputSpec>>,
  obs: ModelObs,
): ComparedBoard {
  const items: Record<string, ComparedItem> = {};
  for (const key of ["X", "Y"] as const) {
    const view = obs[key === "X" ? "x" : "y"];
    if (view.present) items[ITEM_IDS[key]!] = itemOf(inputs, key, view);
  }
  return {
    items,
    rejected: obs.rejected.map((symbol) => ({
      id: inputOf(inputs, symbol).id,
      kind: inputOf(inputs, symbol).kind,
    })),
    dueArchives: obs.due.map((due) => ({
      item: ITEM_IDS[due.item]!,
      round: due.round,
      reason: "retention",
      closes: inputOf(inputs, due.closes).body["ref"] as string,
    })),
  };
}

/** The fields of a fold that replay compares, nothing else. */
export function comparedBoard(fold: PulseFold): ComparedBoard {
  const items: Record<string, ComparedItem> = {};
  for (const item of fold.items.values()) {
    items[item.id] = {
      id: item.id,
      projectId: item.projectId,
      number: item.number,
      displaced: item.displaced,
      was: item.was,
      wasUntil: item.wasUntil,
      round: item.round,
      state: item.state,
      reopenReason: item.reopenReason,
      archived: item.archived,
      archiveRecorded: item.archiveRecorded,
      stored: item.stored,
      fields: item.fields,
      close: item.close,
      answers: item.answers,
    };
  }
  return {
    items,
    rejected: fold.rejected.map((r) => ({ id: r.id, kind: r.kind })),
    dueArchives: fold.dueArchives,
  };
}
