/**
 * Test helper: pulse board records built in memory, with explicit
 * clocks and devices, for the fold, numbering and retention tests.
 */
import {
  PULSE_ADOPT_KIND,
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_LINES_KIND,
  PULSE_LINES_SESSION_KIND,
  PULSE_NUMBER_KIND,
  PULSE_PROJECT_KIND,
  PULSE_RAISE_KIND,
  PULSE_RENAME_KIND,
  PULSE_RENUMBER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_SESSION_END_KIND,
  PULSE_SLOT_KIND,
  PULSE_STATE_KIND,
  PULSE_TRANSITION_KIND,
} from "../../../../src/core/pulse/constants.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { rec, seededRandom, seededUlid } from "../../store/fixtures/fold-records.ts";

/** 09:00 UTC on 2026-11-02, the start of every scenario. */
export const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** `minutes` after {@link T0}. */
export const at = (minutes: number): number => T0 + minutes * MINUTE;

const rng = seededRandom(42);

/** A fresh ULID for a `ref`, stamped `ms`. */
export const ref = (ms: number = T0): string => seededUlid(rng, ms);

interface Common {
  readonly at: number;
  readonly counter?: number;
  readonly device?: string;
  readonly agent?: string;
  readonly authority?: "human" | "agent";
}

function make(kind: string, common: Common, body: Record<string, unknown>): StoreRecord {
  return rec({
    kind,
    physical: common.at,
    counter: common.counter ?? 0,
    device: common.device ?? "dev-a",
    agent: common.agent ?? "agent-1",
    rng,
    body: { authority: common.authority ?? "agent", ...body },
  });
}

export function slotRec(
  o: Common & { readonly ref: string; readonly slot?: number; readonly replaces?: string | null },
): StoreRecord {
  return make(PULSE_SLOT_KIND, o, {
    ref: o.ref,
    slot: o.slot ?? 1,
    replaces: o.replaces ?? null,
  });
}

export interface ItemSpec extends Common {
  readonly ref: string;
  readonly claim: string;
  readonly n: number;
  readonly project?: string;
  readonly kind?: string;
  readonly summary?: string;
  readonly details?: string | null;
  readonly waiting?: string | null;
  readonly meanwhile?: string | null;
  readonly deadline?: string | null;
  readonly key?: string | null;
  readonly session?: string | null;
}

export function itemRec(o: ItemSpec): StoreRecord {
  const kind = o.kind ?? "question";
  return make(PULSE_ITEM_KIND, o, {
    ref: o.ref,
    claim: o.claim,
    n: o.n,
    project: o.project ?? "alpha",
    kind,
    summary: o.summary ?? `item ${o.n}`,
    details: o.details ?? null,
    waiting: o.waiting !== undefined ? o.waiting : kind === "notice" ? null : "blocked",
    meanwhile: o.meanwhile ?? null,
    deadline: o.deadline ?? null,
    key: o.key ?? null,
    session: o.session ?? null,
  });
}

export function numberRec(
  o: Common & { readonly item: string; readonly claim: string; readonly n: number },
): StoreRecord {
  return make(PULSE_NUMBER_KIND, o, { item: o.item, claim: o.claim, n: o.n });
}

export function editRec(
  o: Common & { readonly item: string; readonly fields: Record<string, unknown> },
): StoreRecord {
  return make(PULSE_EDIT_KIND, o, { item: o.item, fields: o.fields });
}

export function closeRec(
  o: Common & {
    readonly item: string;
    readonly ref: string;
    readonly round?: number;
    readonly state?: "done" | "withdrawn";
    readonly answer?: string | null;
    readonly keep_until?: string | null;
    readonly checkpoint?: string | null;
    /** The id of the latest owner answer the writing device held; absent reads as `null`. */
    readonly sees?: string | null;
  },
): StoreRecord {
  return make(PULSE_STATE_KIND, o, {
    ref: o.ref,
    item: o.item,
    round: o.round ?? 1,
    state: o.state ?? "done",
    answer: o.answer ?? null,
    keep_until: o.keep_until ?? null,
    checkpoint: o.checkpoint ?? null,
    ...(o.sees === undefined ? {} : { sees: o.sees }),
  });
}

export function answerRec(
  o: Common & { readonly item: string; readonly text: string },
): StoreRecord {
  return make(PULSE_ANSWER_KIND, { ...o, authority: "human" }, { item: o.item, text: o.text });
}

export function reopenRec(
  o: Common & {
    readonly item: string;
    readonly closes: string;
    readonly reason?: string;
    readonly waiting?: string | null;
    readonly meanwhile?: string | null;
  },
): StoreRecord {
  return make(PULSE_REOPEN_KIND, o, {
    item: o.item,
    closes: o.closes,
    reason: o.reason ?? "another case",
    waiting: o.waiting ?? null,
    meanwhile: o.meanwhile ?? null,
  });
}

export function linesRec(
  o: Common & {
    readonly project?: string;
    readonly now?: string | null;
    readonly recent?: string[];
    readonly next?: string[];
  },
): StoreRecord {
  return make(PULSE_LINES_KIND, o, {
    project: o.project ?? "alpha",
    now: o.now ?? null,
    recent: o.recent ?? [],
    next: o.next ?? [],
  });
}

export function checkpointRec(
  o: Common & { readonly project?: string; readonly label: string },
): StoreRecord {
  return make(PULSE_CHECKPOINT_KIND, o, { project: o.project ?? "alpha", label: o.label });
}

export function archiveRec(
  o: Common & {
    readonly item: string;
    readonly round?: number;
    readonly reason?: string;
    /** The `ref` of the close whose retention ran out; absent reads as `null`. */
    readonly closes?: string | null;
  },
): StoreRecord {
  return make(PULSE_ARCHIVE_KIND, o, {
    item: o.item,
    round: o.round ?? 1,
    reason: o.reason ?? "retention",
    ...(o.closes === undefined ? {} : { closes: o.closes }),
  });
}

/** A first claim (slot 1) on `device` and one item under it, the claim one minute earlier. */
export function claimAndItem(o: Omit<ItemSpec, "claim" | "n" | "ref"> & { readonly n?: number }): {
  readonly claim: string;
  readonly item: string;
  readonly records: StoreRecord[];
} {
  const claim = ref(o.at - MINUTE);
  const item = ref(o.at);
  return {
    claim,
    item,
    records: [
      slotRec({ ref: claim, at: o.at - MINUTE, device: o.device, agent: o.agent }),
      itemRec({ ...o, ref: item, claim, n: o.n ?? 1 }),
    ],
  };
}

/** A project record (design D1, D4): `key`, `id`, `name`, `letters` and `origin`. */
export function projectRec(
  o: Common & {
    readonly key: string;
    readonly id: string;
    readonly letters: string;
    readonly name?: string;
    readonly origin?: "association" | "repository";
  },
): StoreRecord {
  return make(PULSE_PROJECT_KIND, o, {
    key: o.key,
    id: o.id,
    name: o.name ?? o.key,
    letters: o.letters,
    origin: o.origin ?? "repository",
  });
}

/** A raise (design D1): item `item` of project `project_id` claiming number `n`. */
export function raiseRec(
  o: Omit<ItemSpec, "ref" | "claim" | "project"> & {
    readonly item: string;
    readonly project_id: string;
    /** The sentence the owner reads for the raise (design D15); a plain one unless given. */
    readonly text?: string;
    /** The sentence as it is pronounced (change pulse-spoken-ear); none unless given. */
    readonly spoken_text?: string;
    /** The ids of the open notices the raise replaces (change pulse-notices, design D9.1). */
    readonly replaces?: ReadonlyArray<string>;
  },
): StoreRecord {
  const kind = o.kind ?? "question";
  return make(PULSE_RAISE_KIND, o, {
    item: o.item,
    project_id: o.project_id,
    claim: { n: o.n },
    kind,
    summary: o.summary ?? `item ${o.n}`,
    details: o.details ?? null,
    waiting: o.waiting !== undefined ? o.waiting : kind === "notice" ? null : "blocked",
    meanwhile: o.meanwhile ?? null,
    deadline: o.deadline ?? null,
    key: o.key ?? null,
    session: o.session ?? null,
    text: o.text ?? `Raised for the test: item ${o.n}`,
    ...(o.spoken_text !== undefined ? { spoken_text: o.spoken_text } : {}),
    ...(o.replaces !== undefined ? { replaces: [...o.replaces] } : {}),
  });
}

/**
 * A rename of a project's letters (design D2): the owner's verb or, with
 * `authority: "agent"`, the agent's tool (change pulse-spoken-name).
 */
export function renameRec(
  o: Common & {
    readonly project_id: string;
    readonly letters: string;
    readonly was: string;
    readonly quote?: string;
  },
): StoreRecord {
  return make(PULSE_RENAME_KIND, o, {
    project_id: o.project_id,
    letters: o.letters,
    was: o.was,
    quote: o.quote ?? null,
  });
}

/**
 * A renumber of a displaced item (design D2), automatic or by the
 * owner's move, with the authority its record carries (change
 * pulse-spoken-name).
 */
export function renumberRec(
  o: Common & { readonly item: string; readonly n: number },
): StoreRecord {
  return make(PULSE_RENUMBER_KIND, o, { item: o.item, claim: { n: o.n } });
}

/** The end of a session (design D11.2): its blocks of work lines in project `project_id` end. */
export function sessionEndRec(
  o: Common & {
    readonly project_id: string;
    readonly session: string;
    readonly agent?: string;
  },
): StoreRecord {
  return make(PULSE_SESSION_END_KIND, o, {
    project_id: o.project_id,
    session: o.session,
    agent: o.agent ?? "agent-1",
  });
}

/** An adoption (design D4.3): the 2.2.0 group `old_key` bound to project `project_id`, or to outside projects. */
export function adoptRec(
  o: Common & { readonly old_key: string } & (
      | { readonly project_id: string }
      | { readonly outside: true }
    ),
): StoreRecord {
  return make(PULSE_ADOPT_KIND, o, {
    old_key: o.old_key,
    ...("outside" in o ? { outside: true } : { project_id: o.project_id }),
  });
}

/**
 * The work lines of one session (design D11): a `pulse-lines-session`
 * naming the project by its id. `text`, the sentence of the write, is
 * written since 2.5.0 (change pulse-spoken-text); a record without it is
 * what a release before wrote, and reads as `null`.
 */
export function sessionLinesRec(
  o: Common & {
    readonly project_id: string;
    readonly session: string;
    readonly now?: string | null;
    readonly recent?: string[];
    readonly next?: string[];
    readonly text?: string;
  },
): StoreRecord {
  return make(PULSE_LINES_SESSION_KIND, o, {
    project_id: o.project_id,
    session: o.session,
    now: o.now ?? null,
    recent: o.recent ?? [],
    next: o.next ?? [],
    ...(o.text === undefined ? {} : { text: o.text }),
  });
}

/**
 * A change of an item as the kind beside 2.2.0 (design D12.1): a
 * `pulse-transition` naming the item's id and its op. A close or a
 * withdrawal carries the fields the writer gives it (`ref`, `round`,
 * `answer`, `keep_until`, `checkpoint`, `sees`), an answer its words, an
 * edit its fields.
 */
export function transitionRec(
  o: Common & {
    readonly item: string;
    readonly op: "edited" | "closed" | "withdrawn" | "answered" | "reopened";
    /** The sentence the owner reads for the change (design D15); a plain one unless given. */
    readonly text?: string;
    readonly ref?: string;
    readonly round?: number;
    readonly answer?: string | null;
    readonly fields?: Record<string, unknown>;
    readonly sees?: string | null;
    /** The ids of the open notices an edit replaces (design D9.1). */
    readonly replaces?: ReadonlyArray<string>;
    /** Marks the sentence as the product's template (change pulse-spoken-ear). */
    readonly fixed?: boolean;
    /** The semantic marker of the record (change pulse-silence). */
    readonly via?: "seen" | null;
    /** A reopen: the close it undoes. */
    readonly closes?: string;
  },
): StoreRecord {
  const text = o.text ?? `Changed for the test: ${o.op}`;
  const marked = { ...(o.fixed === true ? { fixed: true } : {}), ...(o.via ? { via: o.via } : {}) };
  if (o.op === "closed" || o.op === "withdrawn") {
    return make(PULSE_TRANSITION_KIND, o, {
      item: o.item,
      op: o.op,
      text,
      ...marked,
      ref: o.ref ?? ref(o.at),
      round: o.round ?? 1,
      answer: o.answer ?? null,
      keep_until: null,
      checkpoint: null,
      sees: o.sees ?? null,
    });
  }
  if (o.op === "answered") {
    return make(PULSE_TRANSITION_KIND, o, {
      item: o.item,
      op: o.op,
      answer: o.answer ?? "",
      text,
      ...marked,
    });
  }
  if (o.op === "reopened") {
    return make(PULSE_TRANSITION_KIND, o, {
      item: o.item,
      op: o.op,
      text,
      ...marked,
      closes: o.closes ?? ref(o.at),
      reason: "Another case came up.",
      waiting: null,
      meanwhile: null,
    });
  }
  return make(PULSE_TRANSITION_KIND, o, {
    item: o.item,
    op: o.op,
    fields: o.fields ?? {},
    text,
    ...(o.replaces !== undefined ? { replaces: [...o.replaces] } : {}),
  });
}
