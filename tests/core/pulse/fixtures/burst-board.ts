/**
 * Test helper: a board of one hundred items in several projects, built
 * from fixture records with fixed clocks (change pulse-causal-scope), and
 * one record of every kind the board folds, to append to it alone.
 *
 * The board, all on device `dev-a` unless named:
 *
 *  - project `alpha` (letters `al`, agent `agent-1`): 15 open questions,
 *    5 answered, 10 closed, 5 withdrawn, 5 closed until the checkpoint
 *    `v1`, 5 archived by their record, 3 open notices, one question
 *    `dev-b` raised on a number `alpha` already held (displaced, open)
 *    and one displaced closed question: 50 items;
 *  - project `beta` (letters `be`, agent `agent-2`): 10 open, 10 closed,
 *    10 withdrawn, 10 archived: 40 items;
 *  - outside projects (agent `agent-3`): 3 open, 3 closed: 6 items;
 *  - the 2.2.0 group `notes`: 4 open items nobody adopted yet;
 *  - project `gamma` (letters `ga`): no item at all;
 *  - one session block of work lines in `alpha`.
 *
 * Every record of the board is stamped within the hour after
 * {@link BOARD_T0}; the baseline is taken at {@link BASELINE_AT} and a
 * record appended to it at {@link NEXT_AT}, so no stale mark and no
 * retention end falls between the two.
 */
import {
  PULSE_ARCHIVE_2_KIND,
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_MOVE_KIND,
  PULSE_OUTSIDE_ID,
  PULSE_TRANSITION_KIND,
} from "../../../../src/core/pulse/constants.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { rec, seededRandom, seededUlid } from "../../store/fixtures/fold-records.ts";
import {
  adoptRec,
  claimAndItem,
  projectRec,
  raiseRec,
  renameRec,
  sessionLinesRec,
  transitionRec,
} from "./records.ts";

/** 09:00 UTC on 2026-11-02. */
export const BOARD_T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** The clock of the baseline rebuild: two hours after the first record. */
export const BASELINE_AT = BOARD_T0 + 120 * MINUTE;
/** The clock of the record appended to the board. */
export const NEXT_AT = BASELINE_AT + MINUTE;
/** The clock of the rebuild after it. */
export const AFTER_AT = NEXT_AT + MINUTE;

const rng = seededRandom(4242);
const ulid = (ms: number): string => seededUlid(rng, ms);

/** A record of `kind` on `device`, with the body as given (the authority included). */
const make = (
  kind: string,
  ms: number,
  body: Record<string, unknown>,
  device = "dev-a",
  agent = "agent-1",
): StoreRecord => rec({ kind, physical: ms, device, agent, rng, body });

/** A close carrying a checkpoint: the kept-until-checkpoint close of the board's `alpha`. */
function closeUntil(item: string, ms: number, checkpoint: string): StoreRecord {
  return make(PULSE_TRANSITION_KIND, ms, {
    authority: "agent",
    item,
    op: "closed",
    text: "Closed until the release.",
    ref: ulid(ms),
    round: 1,
    answer: null,
    keep_until: null,
    checkpoint,
    sees: null,
  });
}

/** The archive record a board write owes once an item's retention ran out. */
export function archive2Rec(
  item: string,
  ms: number,
  reason: "retention" | "checkpoint" = "retention",
  closes: string | null = null,
  device = "dev-a",
): StoreRecord {
  return make(
    PULSE_ARCHIVE_2_KIND,
    ms,
    {
      authority: "agent",
      item,
      text: "Archived after its retention ended.",
      round: 1,
      reason,
      closes,
      fixed: true,
    },
    device,
  );
}

/** One item of the board and how it stands. */
export interface BoardItem {
  readonly id: string;
  readonly project: string;
  readonly state: "open" | "answered" | "done" | "withdrawn" | "archived" | "until-checkpoint";
  readonly kind: "question" | "notice";
  /** Whether another item holds the number it claimed. */
  readonly displaced: boolean;
  /** The id of its winning close, when it is closed. */
  readonly closeRef: string | null;
}

/** The board: its records, its projects' ids, and its items. */
export interface BurstBoard {
  readonly records: ReadonlyArray<StoreRecord>;
  readonly ids: Readonly<Record<"alpha" | "beta" | "gamma", string>>;
  readonly items: ReadonlyArray<BoardItem>;
  readonly session: string;
}

/** Build the board described above. */
export function burstBoard(): BurstBoard {
  const records: StoreRecord[] = [];
  const items: BoardItem[] = [];
  let ms = BOARD_T0;
  const next = (): number => {
    ms += SECOND;
    return ms;
  };
  const ids = { alpha: ulid(ms), beta: ulid(ms + 1), gamma: ulid(ms + 2) };
  records.push(
    projectRec({ at: next(), key: "alpha", id: ids.alpha, letters: "al" }),
    projectRec({ at: next(), key: "beta", id: ids.beta, letters: "be", agent: "agent-2" }),
    projectRec({ at: next(), key: "gamma", id: ids.gamma, letters: "ga" }),
  );
  /** Raise one item of `project` claiming `n`, then bring it to `state`. */
  const item = (
    project: "alpha" | "beta" | "outside",
    n: number,
    state: BoardItem["state"],
    o: { kind?: "question" | "notice"; device?: string; displaced?: boolean } = {},
  ): void => {
    const agent = project === "alpha" ? "agent-1" : project === "beta" ? "agent-2" : "agent-3";
    const device = o.device ?? "dev-a";
    const kind = o.kind ?? "question";
    const at = next();
    const id = ulid(at);
    const projectId = project === "outside" ? PULSE_OUTSIDE_ID : ids[project];
    records.push(
      raiseRec({
        at,
        item: id,
        project_id: projectId,
        n,
        kind,
        summary: `${project} item ${n}${o.displaced === true ? " (displaced)" : ""}`,
        device,
        agent,
      }),
    );
    let closeRef: string | null = null;
    if (state === "answered") {
      records.push(
        transitionRec({ at: next(), item: id, op: "answered", answer: "Yes", authority: "human" }),
      );
    }
    if (state === "done" || state === "withdrawn" || state === "archived") {
      closeRef = ulid(ms + 1);
      records.push(
        transitionRec({
          at: next(),
          item: id,
          op: state === "withdrawn" ? "withdrawn" : "closed",
          ref: closeRef,
          agent,
        }),
      );
    }
    if (state === "archived") records.push(archive2Rec(id, next(), "retention", closeRef));
    if (state === "until-checkpoint") {
      const close = closeUntil(id, next(), "v1");
      closeRef = close.body["ref"] as string;
      records.push(close);
    }
    items.push({ id, project, state, kind, displaced: o.displaced === true, closeRef });
  };
  let n = 0;
  const run = (
    project: "alpha" | "beta" | "outside",
    count: number,
    state: BoardItem["state"],
    kind: "question" | "notice" = "question",
  ): void => {
    for (let i = 0; i < count; i++) item(project, ++n, state, { kind });
  };
  run("alpha", 15, "open");
  run("alpha", 5, "answered");
  run("alpha", 10, "done");
  run("alpha", 5, "withdrawn");
  run("alpha", 5, "until-checkpoint");
  run("alpha", 5, "archived");
  run("alpha", 3, "open", "notice");
  // Two items another machine raised on numbers `alpha` held: one open, one closed.
  item("alpha", 1, "open", { device: "dev-b", displaced: true });
  item("alpha", 21, "done", { device: "dev-b", displaced: true });
  n = 0;
  run("beta", 10, "open");
  run("beta", 10, "done");
  run("beta", 10, "withdrawn");
  run("beta", 10, "archived");
  n = 0;
  run("outside", 3, "open");
  run("outside", 3, "done");
  // The 2.2.0 group `notes`, nobody adopted yet.
  for (let i = 1; i <= 4; i++) {
    const old = claimAndItem({ at: next(), project: "notes", n: i, summary: `old note ${i}` });
    records.push(...old.records);
    items.push({
      id: old.item,
      project: "notes",
      state: "open",
      kind: "question",
      displaced: false,
      closeRef: null,
    });
  }
  const session = "burst-session";
  records.push(
    sessionLinesRec({ at: next(), project_id: ids.alpha, session, now: "Working on the index" }),
  );
  return { records, ids, items, session };
}

/** The items of `board` of `project` that stand as `state`. */
export const itemsIn = (
  board: BurstBoard,
  project: string,
  state: BoardItem["state"],
  displaced = false,
): BoardItem[] =>
  board.items.filter(
    (i) => i.project === project && i.state === state && i.displaced === displaced,
  );

/** A move of one item to the project of id `projectId` claiming `n`: the owner's verb. */
export function moveRec(item: string, projectId: string, n: number, ms: number): StoreRecord {
  return make(PULSE_MOVE_KIND, ms, {
    authority: "human",
    item,
    project_id: projectId,
    claim: { n },
  });
}

/** A declared checkpoint of the project of id `projectId`. */
export function checkpointDeclaredRec(
  projectId: string,
  label: string,
  ms: number,
  authority: "human" | "agent" = "agent",
): StoreRecord {
  return make(PULSE_CHECKPOINT_DECLARED_KIND, ms, { authority, project_id: projectId, label });
}

/** A letters rename of `alpha` from `al` to `ax`, with the authority given. */
export const renameAlpha = (
  board: BurstBoard,
  authority: "human" | "agent",
  ms: number = NEXT_AT,
): StoreRecord =>
  renameRec({
    at: ms,
    project_id: board.ids.alpha,
    letters: "ax",
    was: "al",
    authority,
    ...(authority === "agent" ? { quote: "rename it to ax" } : {}),
  });

/** The adoption of the 2.2.0 group `notes` into `alpha` by the owner's verb. */
export const adoptNotes = (board: BurstBoard, ms: number = NEXT_AT): StoreRecord =>
  adoptRec({ at: ms, old_key: "notes", project_id: board.ids.alpha, authority: "human" });

/** Four days: one more than an agent's silence takes to make its open items stale. */
const FOUR_DAYS = 4 * 24 * 60 * MINUTE;

/** The board of {@link richBoard}: the burst board, and what it holds already stale. */
export interface RichBoard extends BurstBoard {
  /** The project `delta` (letters `de`), whose open items are stale. */
  readonly delta: string;
  /** The 2.2.0 group `attic`, nobody adopted yet, one stale item of each of three agents. */
  readonly attic: ReadonlyArray<BoardItem & { readonly agent: string }>;
  /** The open items of `delta`, stale, with the agent that raised each. */
  readonly staleItems: ReadonlyArray<BoardItem & { readonly agent: string }>;
  /** An open question `agent-4` raised in `beta` just before the baseline: fresh, its agent silent in `delta`. */
  readonly fresh: BoardItem & { readonly agent: string };
}

/**
 * The burst board with a past (change pulse-causal-scope): besides
 * everything {@link burstBoard} holds (displaced tokens, closed, withdrawn
 * and archived items), what an old board holds at its baseline:
 *
 *  - project `delta` (letters `de`): four open questions `agent-4` and
 *    `agent-5` raised four days before {@link BOARD_T0}, stale since;
 *  - the 2.2.0 group `attic`, nobody adopted yet: three open items, one
 *    of each of `agent-4`, `agent-5` and `agent-6`, as old, stale;
 *  - the 2.2.0 group `kept`, adopted into `beta` before the baseline: two
 *    open items of `agent-6`, as old, stale in `beta`;
 *  - one open question `agent-4` raised in `beta` 55 minutes after
 *    {@link BOARD_T0}: fresh at the baseline, while the same agent is
 *    silent in `delta` (a move of it into `delta` makes it stale there).
 *
 * A record measured on it finds a board where boundaries already passed.
 */
export function richBoard(): RichBoard {
  const base = burstBoard();
  const records: StoreRecord[] = [...base.records];
  const old = BOARD_T0 - FOUR_DAYS;
  const delta = ulid(old);
  records.push(projectRec({ at: old, key: "delta", id: delta, letters: "de", agent: "agent-4" }));
  const staleItems: Array<BoardItem & { readonly agent: string }> = [];
  ["agent-4", "agent-4", "agent-5", "agent-5"].forEach((agent, i) => {
    const at = old + (i + 1) * SECOND;
    const id = ulid(at);
    records.push(
      raiseRec({
        at,
        item: id,
        project_id: delta,
        n: i + 1,
        summary: `delta item ${i + 1}`,
        agent,
      }),
    );
    staleItems.push({
      id,
      project: "delta",
      state: "open",
      kind: "question",
      displaced: false,
      closeRef: null,
      agent,
    });
  });
  const attic: Array<BoardItem & { readonly agent: string }> = [];
  ["agent-4", "agent-5", "agent-6"].forEach((agent, i) => {
    const made = claimAndItem({
      at: old + (10 + i) * MINUTE,
      project: "attic",
      n: i + 1,
      summary: `attic item ${i + 1}`,
      device: "dev-c",
      agent,
    });
    records.push(...made.records);
    attic.push({
      id: made.item,
      project: "attic",
      state: "open",
      kind: "question",
      displaced: false,
      closeRef: null,
      agent,
    });
  });
  for (let i = 1; i <= 2; i++) {
    const made = claimAndItem({
      at: old + (20 + i) * MINUTE,
      project: "kept",
      n: i,
      summary: `kept item ${i}`,
      device: "dev-d",
      agent: "agent-6",
    });
    records.push(...made.records);
  }
  records.push(
    adoptRec({
      at: BOARD_T0 + 50 * MINUTE,
      old_key: "kept",
      project_id: base.ids.beta,
      authority: "human",
    }),
  );
  const freshAt = BOARD_T0 + 55 * MINUTE;
  const freshId = ulid(freshAt);
  records.push(
    raiseRec({
      at: freshAt,
      item: freshId,
      project_id: base.ids.beta,
      n: 50,
      summary: "beta item 50, fresh",
      agent: "agent-4",
    }),
  );
  const fresh = {
    id: freshId,
    project: "beta",
    state: "open",
    kind: "question",
    displaced: false,
    closeRef: null,
    agent: "agent-4",
  } as const;
  return { ...base, records, delta, attic, staleItems, fresh };
}
