/**
 * Test helper: a generated board of a long use, for the fold's linear
 * rewrite (lead brief of WP18, part 0). Deterministic for a seed: cards
 * created over a year with moves, notes, evidence (some of it repeated),
 * claims and releases, deferrals, reopenings, quiet, merge and looks-done
 * proposals and their acks, parents set at creation and changed by edits,
 * merges, closes by a person and by an agent, retries that make aliases,
 * undos of any earlier record of a card, and records that share one
 * millisecond (their clock counter apart), so the fold's tie-breaks and
 * the order of restored proposals are exercised. The writer's view of a
 * card is its own last lifecycle record, applied or not, so stale heads
 * and conflicts arise as they do between agents.
 */
import type { RecordBody, StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { rec, seededRandom, seededUlid } from "../../store/fixtures/fold-records.ts";
import { DAY, MINUTE, T0, createBody, evidenceEntry } from "./records.ts";

interface Drawn {
  readonly id: string;
  life: string;
  readonly records: string[];
  readonly proposals: string[];
}

/** `count` placed board records of one device, in time order. */
export function mixedBoard(count: number, seed: number): StoreRecord[] {
  const rnd = seededRandom(seed);
  const ids = seededRandom(seed + 1);
  const out: StoreRecord[] = [];
  const cards: Drawn[] = [];
  const retries: string[] = [];
  let t = T0 - 365 * DAY;
  let counter = 0;
  const pickOf = <T>(items: ReadonlyArray<T>): T => items[Math.floor(rnd() * items.length)]!;
  const emit = (kind: string, body: RecordBody, agent: string): string => {
    if (rnd() < 0.06) counter += 1;
    else {
      t += (1 + Math.floor(rnd() * 120)) * MINUTE;
      counter = 0;
    }
    const id = seededUlid(ids, t);
    out.push(rec({ physical: t, counter, kind, body, agent, device: "dev-a", id }));
    return id;
  };
  const entry = (n: number) =>
    evidenceEntry({
      session: `s-${n % 40}`,
      turn: n % 9,
      quote: `the step ${n % 50} to take`,
      span: rnd() < 0.2 ? null : { start: n % 5, end: 10 + (n % 5) },
    });
  while (out.length < count) {
    const n = out.length;
    if (cards.length < 8 || rnd() < 0.24) {
      const card = seededUlid(ids, t + 1);
      const parent = cards.length > 0 && rnd() < 0.15 ? pickOf(cards).id : undefined;
      const reuse = retries.length > 0 && rnd() < 0.05;
      const retry = reuse ? pickOf(retries) : rnd() < 0.1 ? `k-${n}` : undefined;
      if (retry !== undefined && !reuse) retries.push(retry);
      const body = createBody(card, {
        title: `Card ${n} of the board`,
        ...(rnd() < 0.7
          ? { project: pickOf(["alpha", "beta", "gamma"]), project_via: "linked" }
          : {}),
        evidence: rnd() < 0.2 ? [entry(n), entry(n)] : [entry(n)],
        ...(parent === undefined ? {} : { parent }),
        ...(retry === undefined ? {} : { retry: `${retry}/create` }),
      });
      const id = emit("card-create", body, "agent-1");
      cards.push({ id: card, life: id, records: [id], proposals: [] });
      continue;
    }
    const card = pickOf(cards);
    const other = pickOf(cards);
    const seen = { lifecycle: [card.life] };
    const base = { card: card.id, seen };
    const roll = rnd();
    let kind: string;
    let body: RecordBody;
    let agent = "cli";
    if (roll < 0.14) {
      const to = pickOf(["todo", "doing", "waiting"]);
      kind = "card-move";
      body = {
        ...base,
        authority: "human",
        to,
        ...(to === "waiting" ? { waiting_for: "a reply" } : {}),
      };
    } else if (roll < 0.24) {
      [kind, body, agent] = [
        "card-note",
        { ...base, authority: "agent", progress: `on ${n}` },
        "agent-1",
      ];
    } else if (roll < 0.34) {
      kind = "card-evidence";
      body = { ...base, authority: "agent", evidence: [entry(n % 3 === 0 ? n - 1 : n)] };
      agent = "agent-1";
    } else if (roll < 0.42) {
      const proposal = pickOf(["quiet", "quiet", "looks-done", "merge"]);
      kind = "card-proposal";
      body = {
        ...base,
        authority: "model",
        proposal,
        ...(proposal === "merge" ? { into: other.id } : {}),
      };
      agent = "dream";
    } else if (roll < 0.48 && card.proposals.length > 0) {
      [kind, body] = [
        "card-ack",
        { ...base, authority: "human", proposal: pickOf(card.proposals) },
      ];
    } else if (roll < 0.58) {
      const how = rnd();
      kind = "card-close";
      if (how < 0.5) body = { ...base, authority: "human", reason: "done" };
      else if (how < 0.65) body = { ...base, authority: "human", reason: "merged", into: other.id };
      else body = { ...base, authority: "agent", reason: "done" };
      if (how >= 0.65) agent = "agent-1";
      if (rnd() < 0.3) body = { ...body, seen: { ...seen, parent: [] } };
    } else if (roll < 0.63) {
      [kind, body] = ["card-reopen", { ...base, authority: "human" }];
    } else if (roll < 0.71) {
      kind = "card-edit";
      body = { ...base, authority: "human", parent: rnd() < 0.3 ? null : other.id };
    } else if (roll < 0.81) {
      kind = "board-undo";
      body = { seen: {}, authority: "human", target: pickOf(card.records) };
    } else if (roll < 0.88) {
      [kind, body, agent] = [
        "card-claim",
        { ...base, authority: "agent" },
        pickOf(["agent-1", "agent-2"]),
      ];
    } else if (roll < 0.92) {
      [kind, body, agent] = ["card-release", { ...base, authority: "agent" }, "agent-1"];
    } else {
      [kind, body] = ["card-defer", { ...base, authority: "human", until: "2026-12-01" }];
    }
    const id = emit(kind, body, agent);
    card.records.push(id);
    if (kind === "card-proposal") card.proposals.push(id);
    if (["card-move", "card-close", "card-reopen", "card-defer"].includes(kind)) card.life = id;
  }
  return out;
}

/**
 * The whole fold as one canonical text: maps and sets as lists in their
 * own order, without the properties named in `omit`.
 */
export function foldText(value: unknown, omit: ReadonlyArray<string> = []): string {
  return JSON.stringify(value, (key, held: unknown) => {
    if (omit.includes(key)) return undefined;
    if (held instanceof Map) return { map: [...held.entries()] };
    if (held instanceof Set) return { set: [...held.values()] };
    return held;
  });
}
