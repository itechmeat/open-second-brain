/**
 * The fixed sentences of the change command, by key (change
 * pulse-sentence-key): the one table every fixed sentence the product
 * puts into a change, or into an item's recent changes, is rendered
 * from. Each entry is a stable key, the names of the values the sentence
 * takes, and its English template; the English sentence the product
 * prints and the key a consumer reads come from the same entry, so the
 * two never drift.
 *
 * A consumer that voices a change in another language builds the
 * sentence from `sentence_key` and `sentence_values` of the change alone:
 * the values are exactly what the template interpolates, already in the
 * form the product prints them. A new sentence is a new key here, and the
 * contract (`docs/brain-store.md`, "The sentence key") lists it in the
 * same change; a test compares the two.
 *
 * A leaf: it imports the op lists of the board's types only.
 */

import type { PulseChangeOp, PulseDiffOp, PulseProjectChangeOp } from "./types.ts";

/** One fixed sentence: the names of the values it takes and its English template. */
export interface PulseSentenceSpec {
  /** The names of the values `{name}` in the template takes, in the order they appear. */
  readonly values: ReadonlyArray<string>;
  /** The English sentence, `{name}` standing for a value. */
  readonly template: string;
}

/**
 * Every fixed sentence, by key. The naming scheme: `<scope>.<event>`, the
 * scope `item` (a change of `changes[]`, or an entry of an item's recent
 * changes), `project` (a change of `project_changes[]`) or `test` (the
 * sample of `o2b brain pulse trigger test`); the event in lower-case words
 * joined by `_`. A key is never renamed or reused for another sentence.
 */
export const PULSE_SENTENCES = Object.freeze({
  "item.raised_by_earlier_version": { values: [], template: "Raised by an earlier version." },
  "item.edited_by_earlier_version": { values: [], template: "Edited by an earlier version." },
  "item.closed_by_earlier_version": { values: [], template: "Closed by an earlier version." },
  "item.withdrawn_by_earlier_version": { values: [], template: "Withdrawn by an earlier version." },
  "item.reopened_by_earlier_version": { values: [], template: "Reopened by an earlier version." },
  "item.answered_by_earlier_version": { values: [], template: "Answered by an earlier version." },
  "item.closed_by_owner_terminal": {
    values: [],
    template: "Closed by the owner from a terminal.",
  },
  "item.withdrawn_by_owner_terminal": {
    values: [],
    template: "Withdrawn by the owner from a terminal.",
  },
  "item.reopened_by_owner_terminal": {
    values: [],
    template: "Reopened by the owner from a terminal.",
  },
  "item.answered_by_owner_terminal": {
    values: [],
    template: "Answered by the owner from a terminal.",
  },
  "item.seen_by_owner": { values: [], template: "Marked as seen by the owner on the page." },
  "item.renumbered": {
    values: [],
    template: "Given a new number after two machines raised at once.",
  },
  "item.renamed": { values: [], template: "Given new letters for its project." },
  "item.adopted": { values: [], template: "Moved to its project." },
  "item.moved_by_owner": { values: [], template: "Moved to another project by the owner." },
  "item.archived": { values: [], template: "Archived after its retention ended." },
  "item.stale": { values: [], template: "No news from the agent for three days." },
  "project.letters_changed": {
    values: ["previous_letters", "letters"],
    template: "The project's letters changed from {previous_letters} to {letters}.",
  },
  "project.group_adopted": {
    values: ["group"],
    template: "The 2.2.0 group {group} joined the project.",
  },
  "project.group_adopted_unnamed": { values: [], template: "A 2.2.0 group joined the project." },
  "project.agent_stale": {
    values: ["agent", "project_spoken_name"],
    template:
      "{agent} has given no news for three days on its open items in {project_spoken_name}.",
  },
  "project.agent_stale_unnamed": {
    values: ["project_spoken_name"],
    template:
      "An agent has given no news for three days on its open items in {project_spoken_name}.",
  },
  "test.sample": { values: [], template: "A sample change to test the change command" },
} as const satisfies Readonly<Record<string, PulseSentenceSpec>>);

/** The key of a fixed sentence. */
export type PulseSentenceKey = keyof typeof PULSE_SENTENCES;

/** Every key of the table, in its order. */
export const PULSE_SENTENCE_KEYS: ReadonlyArray<PulseSentenceKey> = Object.freeze(
  Object.keys(PULSE_SENTENCES) as PulseSentenceKey[],
);

/** The values a sentence takes, by name; every value a string as the product prints it. */
export type PulseSentenceValues = Readonly<Record<string, string>>;

const PLACEHOLDER_RE = /\{([a-z_]+)\}/g;

/**
 * The English sentence of `key` with `values`. Throws when the values do
 * not name exactly the values the sentence takes: a sentence is never
 * printed with a value missing or one it does not show.
 */
export function pulseSentence(key: PulseSentenceKey, values: PulseSentenceValues = {}): string {
  const spec: PulseSentenceSpec = PULSE_SENTENCES[key];
  const given = Object.keys(values).toSorted();
  const wanted = [...spec.values].toSorted();
  if (given.length !== wanted.length || given.some((name, i) => name !== wanted[i]))
    throw new Error(
      `the sentence ${key} takes the values [${wanted.join(", ")}], given [${given.join(", ")}]`,
    );
  return spec.template.replace(PLACEHOLDER_RE, (_, name: string) => values[name]!);
}

/** A fixed sentence as a change carries it: its text, its key and its values. */
export interface PulseSentenced {
  readonly text: string;
  readonly sentence_key: PulseSentenceKey;
  readonly sentence_values: PulseSentenceValues;
}

/** The text, the key and the values of the sentence `key` with `values`. */
export function pulseSentenced(
  key: PulseSentenceKey,
  values: PulseSentenceValues = {},
): PulseSentenced {
  return { text: pulseSentence(key, values), sentence_key: key, sentence_values: { ...values } };
}

/**
 * The fixed sentence of an op a record writes with the product's
 * template, or whose record carries none (design D15): the owner's
 * command, a renumber, a rename, an adoption, a move, an archive, and a
 * raise or an edit of 2.2.0.
 */
export const PULSE_CHANGE_SENTENCE_KEYS: Readonly<Record<PulseDiffOp, PulseSentenceKey>> =
  Object.freeze({
    raised: "item.raised_by_earlier_version",
    // Only an edit of 2.2.0 reaches it: an edit of this release always carries the agent's text.
    edited: "item.edited_by_earlier_version",
    closed: "item.closed_by_owner_terminal",
    withdrawn: "item.withdrawn_by_owner_terminal",
    reopened: "item.reopened_by_owner_terminal",
    answered: "item.answered_by_owner_terminal",
    renumbered: "item.renumbered",
    renamed: "item.renamed",
    adopted: "item.adopted",
    moved: "item.moved_by_owner",
    archived: "item.archived",
  });

/**
 * The fixed sentence of a change a record of 2.2.0 made, which carries no
 * sentence and may have been written by an agent or by the owner, so the
 * sentence claims neither (design D15).
 */
export const PULSE_EARLIER_SENTENCE_KEYS = Object.freeze({
  raised: "item.raised_by_earlier_version",
  edited: "item.edited_by_earlier_version",
  closed: "item.closed_by_earlier_version",
  withdrawn: "item.withdrawn_by_earlier_version",
  reopened: "item.reopened_by_earlier_version",
  answered: "item.answered_by_earlier_version",
} as const satisfies Readonly<Partial<Record<PulseDiffOp, PulseSentenceKey>>>);

/** The ops a record of 2.2.0 makes on an item: a raise and the changes of an item (design D15). */
export type PulseEarlierOp = keyof typeof PULSE_EARLIER_SENTENCE_KEYS;

const earlierKeyOf = (op: PulseDiffOp): PulseSentenceKey | undefined =>
  (PULSE_EARLIER_SENTENCE_KEYS as Readonly<Partial<Record<PulseDiffOp, PulseSentenceKey>>>)[op];

/**
 * The key of the sentence an entry of an item's recent changes shows
 * (design D15, change pulse-spoken-ear), decided where the fold chose the
 * text: a record that carries no sentence shows the 2.2.0 sentence of its
 * op where there is one, else the fixed sentence of its op; a record that
 * marks its sentence as the product's template shows the sentence of the
 * owner's mark of a notice seen, or the fixed sentence of its op; a
 * record that carries its writer's own sentence has no key (`null`).
 */
export function pulseEntrySentenceKey(entry: {
  readonly op: PulseDiffOp;
  readonly text: string | null;
  readonly fixed: boolean;
  readonly via: "seen" | null;
}): PulseSentenceKey | null {
  if (entry.text === null) return earlierKeyOf(entry.op) ?? PULSE_CHANGE_SENTENCE_KEYS[entry.op];
  if (!entry.fixed) return null;
  return entry.via === "seen" ? "item.seen_by_owner" : PULSE_CHANGE_SENTENCE_KEYS[entry.op];
}

/** The keys an item change of `op` can carry, its fallback first. */
const OP_KEYS: Readonly<Record<PulseChangeOp, ReadonlyArray<PulseSentenceKey>>> = Object.freeze({
  raised: ["item.raised_by_earlier_version"],
  edited: ["item.edited_by_earlier_version"],
  // The 2.2.0 sentence first: where the sentence cannot be told, the one
  // that claims neither the owner nor an agent.
  closed: ["item.closed_by_earlier_version", "item.closed_by_owner_terminal", "item.seen_by_owner"],
  withdrawn: ["item.withdrawn_by_earlier_version", "item.withdrawn_by_owner_terminal"],
  reopened: ["item.reopened_by_earlier_version", "item.reopened_by_owner_terminal"],
  answered: ["item.answered_by_earlier_version", "item.answered_by_owner_terminal"],
  renumbered: ["item.renumbered"],
  renamed: ["item.renamed"],
  adopted: ["item.adopted"],
  moved: ["item.moved_by_owner"],
  archived: ["item.archived"],
  stale: ["item.stale"],
});

/**
 * The key of a change a queue an earlier release wrote, which carries
 * none (change pulse-sentence-key): `null` when its sentence is its
 * writer's (`fixed` false, by the rule delivery takes for what a voice
 * says); else the sentence of the owner's mark of a notice seen for its
 * marker, the sentence of the op whose English template equals `text`
 * exactly, and where none does (a sentence an earlier release stored in
 * another language) the fallback of the op, the sentence that claims
 * neither the owner nor an agent where the op has two.
 */
export function pulseQueuedSentenceKey(change: {
  readonly op: PulseChangeOp;
  readonly text: string;
  readonly fixed: boolean;
  readonly via?: "seen" | null;
}): PulseSentenceKey | null {
  if (!change.fixed) return null;
  if (change.via === "seen") return "item.seen_by_owner";
  const keys = OP_KEYS[change.op];
  return keys.find((key) => PULSE_SENTENCES[key].template === change.text) ?? keys[0]!;
}

/** Every key an item change of `op` can carry (change pulse-sentence-key). */
export const pulseOpSentenceKeys = (op: PulseChangeOp): ReadonlyArray<PulseSentenceKey> =>
  OP_KEYS[op];

/** The keys a project change of `op` can carry, its own first. */
const PROJECT_OP_KEYS: Readonly<Record<PulseProjectChangeOp, ReadonlyArray<PulseSentenceKey>>> =
  Object.freeze({
    letters_changed: ["project.letters_changed"],
    // Unnamed: a change rebuilt from a queue an earlier release left, the group not known.
    group_adopted: ["project.group_adopted", "project.group_adopted_unnamed"],
    // Unnamed: a change rebuilt from a queue an earlier release left, the agent not known.
    agent_stale: ["project.agent_stale", "project.agent_stale_unnamed"],
  });

/** Every key a project change of `op` can carry (change pulse-sentence-key). */
export const pulseProjectOpSentenceKeys = (
  op: PulseProjectChangeOp,
): ReadonlyArray<PulseSentenceKey> => PROJECT_OP_KEYS[op];
