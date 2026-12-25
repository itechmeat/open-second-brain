/**
 * The rollup ladder as the queue's producer (design D7, spec "The rollup
 * ladder's model step is queued").
 *
 * The ladder is not changed: it works on counts. When a live pass fires a
 * rung, the pass hands the queue one `rollup-summary` item for it:
 *
 *  - fact rung: the admitted fact ids that no earlier item of this rung
 *    holds as evidence (the queue is the record of what was handed out),
 *    in batches of at most {@link DREAM_WORK_EVIDENCE_MAX}, all produced
 *    during this pass;
 *  - every higher rung: the ids of the lower rung's items produced since
 *    its own last item, with the unfinished ones in `after`.
 *
 * The operation's answer is text only the launched agent writes (change
 * `dream-launched-agent`, design D6): `apply` writes the note at the
 * payload's target path, with its author
 * in the frontmatter (`written_by`, `written_by_model`, `written_by_item`:
 * flat keys, since a frontmatter value cannot be a map), and a second
 * apply that finds the same content writes nothing. The target lies under
 * `Brain/rollups/`, which the free-form note creation path refuses. A
 * store-served brain writes it through the lane page store; a legacy brain
 * writes its legacy file.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { FrontmatterMap } from "../../text/index.ts";
import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { assertNoteVaultForWrite } from "../../vault-adapter/index.ts";
import {
  assertEditable,
  formatFrontmatter,
  keepHeldFields,
  parseFrontmatterText,
} from "../../vault.ts";
import {
  pageVisibility,
  REMOTE_DENY_VISIBILITY_TOKEN,
  strictestVisibility,
} from "../../paths/index.ts";
import type { StorePartition } from "../../store-engine/index.ts";
import { isPrivateFrontmatter } from "../../store/private-page.ts";
import { readPreferences, readRetired } from "../../store/read/preferences.ts";
import { configuredStore, readEntitiesOf } from "../../store/read/store-entities.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import {
  lanePagesInStore,
  laneVaultRoot,
  readLanePage,
  writeLanePage,
} from "../../store/lane-pages.ts";
import { parseBrainYaml } from "../../brain/yaml-parse.ts";
import { requirePolicyOperations } from "../../paths/index.ts";
import type { RollupLadderPlan } from "../rollup-ladder.ts";
import { DREAM_WORK_EVIDENCE_MAX } from "./constants.ts";
import type { DreamWorkItem } from "./fold.ts";
import {
  registerDreamWorkOperation,
  type DreamWorkContext,
  type DreamWorkOperation,
} from "./operations.ts";
import { dreamWorkInputHash } from "./records.ts";
import { producedItems, produceWork, readDreamWork, type DreamQueue } from "./queue.ts";

export const ROLLUP_SUMMARY_OPERATION = "rollup-summary";
const PROMPT_VERSION = "1";
const SCHEMA_VERSION = "1";

/** The answer: the whole rollup note, a YAML frontmatter block with a `kind` key first. */
const ANSWER_SCHEMA = Object.freeze({
  type: "text",
  description:
    "the full rollup note: a YAML frontmatter block with at least a `kind` key, then the body",
});

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** The longest rollup note accepted, in characters. */
export const ROLLUP_NOTE_MAX_CHARS = 64_000;

function validate(answer: { readonly value?: unknown; readonly text?: string }): string | null {
  if (typeof answer.text !== "string" || answer.text.trim() === "") {
    return "a rollup summary is a text answer";
  }
  if (answer.text.length > ROLLUP_NOTE_MAX_CHARS) {
    return `the note is longer than ${ROLLUP_NOTE_MAX_CHARS} characters`;
  }
  const match = FRONTMATTER.exec(answer.text);
  if (match === null) return "the note must open with a YAML frontmatter block";
  if (/^\s*[^:\n]+:\s*\[[^\]\n]*$/m.test(match[1]!))
    return "the frontmatter must contain valid YAML";
  try {
    const parsed = parseBrainYaml(match[1]!);
    if (!Object.hasOwn(parsed, "kind")) return "the frontmatter must carry a `kind` key";
  } catch {
    return "the frontmatter must contain valid YAML";
  }
  if (answer.text.slice(match[0].length).trim() === "") return "the note has no body";
  return null;
}

/**
 * Write the accepted note with its author; nothing when the same note is
 * there, unless it is shared and has to be private now.
 */
function apply(
  item: DreamWorkItem,
  answer: { readonly text?: string; readonly agent: string; readonly model: string },
  context: DreamWorkContext,
): string[] {
  const target = item.body.payload["target_path"];
  if (typeof target !== "string" || target === "")
    throw new Error("rollup-summary: no target path");
  const invalid = validate(answer);
  if (invalid !== null) throw new Error(`rollup-summary: ${invalid}`);
  const [frontmatter, body] = parseFrontmatterText(answer.text!);
  const authored = {
    ...frontmatter,
    written_by: answer.agent,
    written_by_model: answer.model,
    written_by_item: item.id,
  };
  let held: FrontmatterMap = {};
  // A backslash separates folders on Windows, so there `..\` climbs too; no
  // path the pass writes carries one.
  if (/(?:^|\/)\.\.(?:\/|$)|\\/.test(target) || !target.startsWith("Brain/rollups/")) {
    throw new Error("rollup-summary: the target path is not under Brain/rollups/");
  }
  const vault = laneVaultRoot(context.vault);
  const abs = join(vault, target);
  const inStore = lanePagesInStore(vault, context.place.configPath);
  // Asked again here, on a repeated apply too: a fact may have been made
  // private after the answer was accepted, or after the note was written.
  const isPrivate = item.partition === "private" || inputPrivate(item, context);
  const done = (existing: Readonly<Record<string, unknown>> | undefined): boolean =>
    existing?.["written_by_item"] === item.id && (!isPrivate || isPrivateFrontmatter(existing));
  if (inStore) {
    const existing = readLanePage(vault, abs, context.place.configPath)?.frontmatter;
    if (done(existing)) return [target];
    held = existing ?? {};
  } else if (context.vault === null) {
    throw new Error("rollup-summary: no vault to write the note in");
  }
  if (existsSync(abs)) {
    if (!inStore) {
      const [existing] = parseFrontmatterText(readFileSync(abs, "utf8"));
      if (done(existing)) return [target];
      held = existing;
    }
  }
  // An answer never widens who reads the note it replaces: a reservation the
  // note declares stays as it is written, and of two limits the stricter holds.
  const answered: FrontmatterMap = { ...authored };
  const [limits, given] = [pageVisibility(held), pageVisibility(authored)];
  if (limits.includes(REMOTE_DENY_VISIBILITY_TOKEN)) {
    answered["visibility"] = held["visibility"]!;
  } else if (isPrivate || isPrivateFrontmatter(held)) {
    answered["visibility"] = "private";
  } else if (limits.length > 0 && given.length > 0) {
    answered["visibility"] = [...strictestVisibility(limits, given)];
  }
  const fields = keepHeldFields(withoutEarlierAnswer(held, context), answered);
  if (inStore) {
    writeLanePage(vault, abs, fields, body, {
      overwrite: true,
      configPath: context.place.configPath,
    });
  } else {
    assertNoteVaultForWrite(context.vault, "rollup notes");
    assertEditable(vault, abs);
    mkdirSync(dirname(abs), { recursive: true });
    atomicWriteFileSync(abs, formatFrontmatter(fields, body));
  }
  return [target];
}

/**
 * `held` without the fields the answer that wrote the note gave it: they
 * describe the text now replaced. A field a person added or changed stays,
 * and so does what limits who reads the note, whoever wrote it.
 */
function withoutEarlierAnswer(held: FrontmatterMap, context: DreamWorkContext): FrontmatterMap {
  const writer = held["written_by_item"];
  if (typeof writer !== "string") return held;
  const text = readDreamWork(context.store).items.get(writer)?.answer?.text;
  if (text === undefined) return held;
  const [given] = parseFrontmatterText(text);
  return Object.fromEntries(
    Object.entries(held).filter(
      ([key, value]) =>
        key === "visibility" ||
        !Object.hasOwn(given, key) ||
        JSON.stringify(given[key]) !== JSON.stringify(value) ||
        isPrivateFrontmatter({ [key]: value }),
    ),
  );
}

/** The active (or the retired) fact ids the store holds now, and which of them are private. */
function factIndex(
  context: Pick<DreamWorkContext, "vault" | "place" | "preferencePageProse">,
  retired = false,
): Map<string, boolean> {
  requirePolicyOperations(context, ["preferencePageProse"], ROLLUP_SUMMARY_OPERATION);
  return new Map(
    (retired ? readRetired : readPreferences)(
      {
        vault: context.vault,
        configPath: context.place.configPath,
      },
      context.preferencePageProse!,
    ).map((p) => [p.id, p.private]),
  );
}

/**
 * Whether a fact is private now. A retired fact keeps the privacy it had; one
 * the store does not hold is private (design D5: the partition that leaks
 * nothing). The retired facts are read only once one is asked for.
 */
function factPrivacy(context: DreamWorkContext): (id: string) => boolean {
  const active = factIndex(context);
  let retired: Map<string, boolean> | null = null;
  return (id) => active.get(id) ?? (retired ??= factIndex(context, true)).get(id) ?? true;
}

/**
 * Whether the note of `item` has to be private: a private record stands
 * behind something it was written from. The facts of the item itself count,
 * those retired since included, since its text was written about them all.
 */
function inputPrivate(item: DreamWorkItem, context: DreamWorkContext): boolean {
  if (rungOf(item) === "fact") return item.body.evidence.some(factPrivacy(context));
  const input = currentInput(item, context);
  // What cannot be read in full may hide the record that makes it private.
  return input?.unavailable === true || input?.partition === "private";
}

/**
 * Whether the facts can be read in full now. A part of the store that cannot
 * be read, or a record whose body is not there yet, hides facts that a
 * summary would take for removed ones; both are named in `unreadable`. A body
 * set aside as lost is not waited for.
 */
function factsReadable({ vault, place }: DreamWorkContext): boolean {
  const { configPath } = place;
  if (vault !== null && !isStoreOnly({ vault, configPath })) return true;
  const store = configuredStore(configPath);
  if (store === null) return false;
  return readEntitiesOf(store).unreadable.length === 0;
}

/** The input of an item a private fact or a private lower item stands behind now. */
const MADE_PRIVATE = Object.freeze({ partition: "private" as const });

/**
 * Whether a private record stands behind one of the items `ids`: a private
 * item, or a fact that is private now ({@link factPrivacy}), however many
 * rungs below. A finished item is never replaced, so its own partition does
 * not tell.
 */
function privateBehind(
  ids: ReadonlyArray<string>,
  items: ReadonlyMap<string, DreamWorkItem>,
  context: DreamWorkContext,
): boolean {
  const isPrivate = factPrivacy(context);
  const seen = new Set<string>();
  const open = [...ids];
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const item = items.get(id);
    if (item === undefined) continue;
    if (item.partition === "private") return true;
    if (rungOf(item) !== "fact") open.push(...item.body.evidence);
    else if (item.body.evidence.some(isPrivate)) return true;
  }
  return false;
}

/**
 * What a summary is written from, as the store holds it now: the set of its
 * sources, not their words, so a fact written again changes nothing.
 */
function currentInput(
  item: DreamWorkItem,
  context: DreamWorkContext,
): ReturnType<DreamWorkOperation["currentInput"]> {
  const unavailable = { unavailable: true, input_hash: item.body.input_hash } as const;
  if (!factsReadable(context)) return unavailable;
  if (rungOf(item) === "fact") {
    const facts = factIndex(context);
    const kept = item.body.evidence.filter((id) => facts.has(id));
    if (kept.length === 0) return null;
    // A fact made private after the item was produced makes the note private.
    return {
      input_hash: dreamWorkInputHash(kept),
      evidence: kept,
      ...(kept.some((id) => facts.get(id)) ? MADE_PRIVATE : {}),
    };
  }
  const state = readDreamWork(context.store);
  if (state.unreadable.length > 0) return unavailable;
  const resolve = (id: string): string => {
    const seen = new Set<string>();
    let current = id;
    for (;;) {
      const successor = state.items.get(current)?.closed;
      if (successor?.reason !== "superseded" || successor.successor === null || seen.has(current)) {
        return current;
      }
      seen.add(current);
      current = successor.successor;
    }
  };
  // A lower item that was closed and not replaced has no summary to build on.
  const evidence = [...new Set(item.body.evidence.map(resolve))].filter(
    (id) => state.items.get(id)?.state !== "closed",
  );
  if (evidence.length === 0) return null;
  // A successor that is not here went to a partition this device does not hold.
  const unseen = evidence.some((id) => !item.body.evidence.includes(id) && !state.items.has(id));
  const made = unseen || privateBehind(evidence, state.items, context) ? MADE_PRIVATE : {};
  if (
    evidence.length === item.body.evidence.length &&
    evidence.every((id, i) => id === item.body.evidence[i])
  ) {
    return { input_hash: item.body.input_hash, ...made };
  }
  return { input_hash: dreamWorkInputHash(evidence), evidence, ...made };
}

registerDreamWorkOperation({
  name: ROLLUP_SUMMARY_OPERATION,
  closedPredecessor: "release",
  text: true,
  validate,
  currentInput,
  apply,
});

export interface RollupWorkInput {
  readonly plan: RollupLadderPlan;
  /** The ids of the facts the salience gate admitted. */
  readonly admittedIds: ReadonlyArray<string>;
  /** The pass's day (`YYYY-MM-DD`). */
  readonly day: string;
}

export interface RollupWorkResult {
  /** Items newly recorded. */
  readonly produced: number;
  /** Admitted fact ids carried into follow-up items in this pass. */
  readonly left: number;
}

function rungOf(item: DreamWorkItem): unknown {
  return item.body.payload["tier"];
}

/** Queue one item per rung the plan fired (design D7). */
export function produceRollupWork(
  queue: DreamQueue,
  input: RollupWorkInput,
  onProduced?: () => void,
): RollupWorkResult {
  let produced = 0;
  let left = 0;
  let facts: Map<string, boolean> | null = null;
  for (const entry of input.plan.entries) {
    const earlier = producedItems(queue.store, ROLLUP_SUMMARY_OPERATION);
    const mine = earlier.filter((i) => rungOf(i) === entry.tier);
    let evidence: string[];
    let after: string[] = [];
    let sourceById = new Map<string, StorePartition>();
    let leftHere = 0;
    let factFresh: string[] = [];
    if (entry.tier === "fact") {
      const handed = new Set(
        mine.filter((i) => i.closed?.reason !== "cancelled").flatMap((i) => i.body.evidence),
      );
      const fresh = input.admittedIds.filter((id) => !handed.has(id)).toSorted();
      factFresh = fresh;
      evidence = fresh.slice(0, DREAM_WORK_EVIDENCE_MAX);
      leftHere = fresh.length - evidence.length;
      facts ??= factIndex(queue);
      const index = facts;
      // A fact the fold does not hold reads as private (design D5: the partition that leaks nothing).
      sourceById = new Map(
        factFresh.map((id) => [id, index.get(id) === false ? "shared" : "private"]),
      );
    } else {
      const lowerTier = input.plan.entries.find((e) => e.produces === entry.tier)?.tier ?? "fact";
      const state = readDreamWork(queue.store);
      const resolve = (id: string): string => {
        const seen = new Set<string>();
        let current = id;
        for (;;) {
          const successor = state.items.get(current)?.closed;
          if (
            successor?.reason !== "superseded" ||
            successor.successor === null ||
            seen.has(current)
          ) {
            return current;
          }
          seen.add(current);
          current = successor.successor;
        }
      };
      const handed = new Set(mine.flatMap((i) => i.body.evidence.map(resolve)));
      const lower = new Map<string, DreamWorkItem>();
      for (const item of earlier) {
        if (rungOf(item) !== lowerTier || item.closed?.reason === "cancelled") continue;
        const resolved = state.items.get(resolve(item.id));
        if (resolved !== undefined && resolved.state !== "closed") lower.set(resolved.id, resolved);
      }
      const since = [...lower.values()].filter((i) => !handed.has(i.id));
      evidence = since.map((i) => i.id);
      after = since.filter((i) => i.state !== "finished").map((i) => i.id);
      sourceById = new Map(since.map((i) => [i.id, i.partition]));
    }
    if (evidence.length === 0) continue;
    const sequence = input.plan.ledger.produced[entry.tier] ?? 0;
    const chunkInput = entry.tier === "fact" ? factFresh : evidence;
    const chunks = Array.from(
      { length: Math.ceil(chunkInput.length / DREAM_WORK_EVIDENCE_MAX) },
      (_, i) => chunkInput.slice(i * DREAM_WORK_EVIDENCE_MAX, (i + 1) * DREAM_WORK_EVIDENCE_MAX),
    );
    for (const [index, chunk] of chunks.entries()) {
      if (chunk.length === 0) continue;
      const sources: StorePartition[] = chunk.some((id) => sourceById.get(id) !== "shared")
        ? ["private"]
        : ["shared"];
      const result = produceWork(queue, {
        operation: ROLLUP_SUMMARY_OPERATION,
        subject: `rung:${entry.tier}->${entry.produces}`,
        occurrence: `${input.day}/${String(sequence).padStart(6, "0")}/${entry.tier}/${String(index).padStart(4, "0")}`,
        input: chunk,
        prompt_version: PROMPT_VERSION,
        schema_version: SCHEMA_VERSION,
        answer_schema: ANSWER_SCHEMA,
        after: chunk.filter((id) => after.includes(id)),
        resources: [`rung:${entry.tier}`],
        evidence: chunk,
        payload: {
          tier: entry.tier,
          produces: entry.produces,
          prompt: entry.envelope.prompt,
          schema_hints: [...entry.envelope.schema_hints],
          target_path: entry.envelope.target_path,
          ...(entry.tier === "fact" ? { left_for_next_firing: 0 } : {}),
        },
        sources,
      });
      if (result.created) {
        produced += 1;
        onProduced?.();
      }
    }
    left += leftHere;
  }
  return { produced, left };
}
