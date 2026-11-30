/**
 * Test helper: pulse board records built in memory, with explicit
 * clocks and devices, for the fold, numbering and retention tests.
 */
import {
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_LINES_KIND,
  PULSE_NUMBER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_SLOT_KIND,
  PULSE_STATE_KIND,
} from "../../../../src/core/pulse/constants.ts";
import type { StoreRecord } from "../../../../src/core/store/envelope.ts";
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
