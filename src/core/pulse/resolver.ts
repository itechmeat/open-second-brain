/**
 * The one resolver of item spellings (design D5.3; spec `pulse-board`
 * "Items raised under 2.2.0 keep their numbers and every former spelling
 * resolves").
 *
 * A spelling is what the owner, the tool or the verb names an item by: a
 * 2.2.0 number (`12`, `2.1`, and the displaced form `1@dev-b` as an input
 * spelling only), or a token (`o2b4`: the project's letters and a
 * number). {@link resolveSpelling}
 * maps a spelling to zero, one or several items of an index, and nothing
 * else: the caller's project is compared with the item's only after that,
 * so an item of another project is found before it is refused.
 *
 * The index ({@link buildSpellingIndex}, from the fold) holds every item,
 * archived ones included, under every spelling that reaches it: the
 * number it holds, each number it held, the displaced form of each number
 * it lost, and that number itself, beside its holder, only for the seven
 * days after the record that gave the item another number or a token
 * (design D2, D5); an item named by a token, under its token while no
 * earlier claim of its project holds that number (design D2: a displaced
 * item is not answerable by the token it claimed, which names the holder
 * alone), under its number with each former letters of its project
 * (design D3), and, for seven days after its renumber, under the token it
 * claimed before, which then names both items. An item's metadata is
 * stored once, keyed by its id; a
 * spelling maps to the ids of the items it names, in fold order, so the
 * index never grows with the number of spellings. An entry names its
 * item by the token every surface shows it by, never by `n@device`: a
 * displaced item is shown by the number it claimed. A spelling that two
 * items hold, held or lost names `several`, and a `several` never selects
 * a write target.
 *
 * The refresh writes the index to a file of its own beside the snapshot
 * (`snapshot.ts`), so the prompt hook resolves from the files alone; a
 * summary is kept there cut to {@link PULSE_INDEX_SUMMARY} code points.
 */

import { PULSE_INDEX_SUMMARY, PULSE_LETTERS_PATTERN, pulseOneLine } from "./constants.ts";
import type { PulseFold } from "./fold.ts";
import { cutText, isoOf } from "./format.ts";
import { pulseLanguage } from "./i18n.ts";
import { formatPulseNumber, parsePulseNumber, type ParsedNumber } from "./numbers.ts";
import type { PulseSnapshot, SpellingIndex, SpellingItem } from "./types.ts";

// The index's shapes live with the snapshot's, which the index file
// extends; they are named here too for the resolver's importers.
export type { SpellingIndex, SpellingItem } from "./types.ts";

/** An item a spelling names: its id with its metadata. */
export type SpellingEntry = SpellingItem & { readonly item: string };

export type SpellingKind = "unknown" | "one" | "several";

/** What a spelling names. */
export interface SpellingResolution {
  readonly kind: SpellingKind;
  readonly items: ReadonlyArray<SpellingEntry>;
}

/** The index that names nothing. */
export const EMPTY_INDEX: SpellingIndex = Object.freeze({ items: {}, spellings: {} });

/**
 * A token: a project's letters (two to four lower-case letters and digits,
 * the last a letter), or the single letter `q` of "Outside projects", and a
 * decimal number without a leading zero, of at most nine digits like a
 * 2.2.0 number (a longer run names no item and is no reply line). A token
 * splits at its last letter: `o2b12` is `o2b` and 12, `2ab4` is `2ab` and 4;
 * a 2.2.0 number (`12`, `2.1`) holds no letter and is never a token. The
 * reply grammar of the prompt hook is this module's
 * {@link parseSpelling}, so the two never disagree on what a token is
 * (design D6).
 */
export const TOKEN_PATTERN = `(?:q|${PULSE_LETTERS_PATTERN})[1-9][0-9]{0,8}`;
const TOKEN_RE = new RegExp(`^${TOKEN_PATTERN}$`);

/** A spelling of the right form. */
export type ParsedSpelling =
  | { readonly form: "token"; readonly text: string }
  | ({ readonly form: "number"; readonly text: string } & ParsedNumber);

/** Parse a spelling; `null` for any other text. */
export function parseSpelling(text: string): ParsedSpelling | null {
  if (TOKEN_RE.test(text)) return { form: "token", text };
  const number = parsePulseNumber(text);
  return number === null ? null : { form: "number", ...number };
}

/** The item ids `index` lists under `spelling`; a name `Object` holds is no spelling. */
const idsOf = (index: SpellingIndex, spelling: string): ReadonlyArray<string> =>
  Object.hasOwn(index.spellings, spelling) ? index.spellings[spelling]! : [];

/**
 * The index of a fold, from the 2.2.0 numberings in fold order (the
 * numbering that holds a number comes before the ones that lost it), then
 * from the items named by a token, in record order. Each item's metadata
 * is stored once; a spelling maps to the ids it names.
 */
export function buildSpellingIndex(fold: PulseFold): SpellingIndex {
  const items: Record<string, SpellingItem> = {};
  const spellings: Record<string, string[]> = {};
  const add = (spelling: string, id: string): void => {
    const list = spellings[spelling] ?? [];
    if (!list.includes(id)) list.push(id);
    spellings[spelling] = list;
  };
  for (const numbering of fold.numbers.entries) {
    const item = fold.items.get(numbering.item);
    if (item === undefined) continue;
    items[item.id] ??= {
      number:
        item.form === "number" && item.displaced
          ? formatPulseNumber(item.slot, item.n)
          : item.number,
      ...(item.displaced ? { displaced: true as const } : {}),
      project: item.project,
      summary: cutText(pulseOneLine(item.fields.summary), PULSE_INDEX_SUMMARY),
      raised_at: isoOf(item.raisedAt),
    };
    // A number it lost names it by the displaced form, and by the plain
    // number only while the mark "was" of the record that settled it
    // stands (design D2, D5): below, as for a token.
    if (numbering.holds) add(numbering.number, item.id);
    else add(`${numbering.number}@${numbering.device}`, item.id);
  }
  for (const item of fold.items.values()) {
    if (item.form !== "token") {
      // An item 2.2.0 numbered: the number it lost, for the seven days of
      // its mark, and the token a renumber gave it, with its former letters.
      if (item.was !== null) add(item.was, item.id);
      if (parseSpelling(item.number)?.form !== "token") continue;
      for (const spelling of [item.number, ...item.formerNumbers]) add(spelling, item.id);
      continue;
    }
    // A displaced item is answerable by no spelling until its renumber; a
    // renumbered one also by the token it claimed while the mark "was"
    // stands (design D2), so that spelling names both items for seven days.
    const named = [
      ...(item.displaced ? [] : [item.number]),
      ...item.formerNumbers,
      ...(item.was === null ? [] : [item.was]),
    ];
    if (named.length === 0) continue;
    items[item.id] = {
      number: item.number,
      ...(item.displaced ? { displaced: true as const } : {}),
      project: item.project,
      summary: cutText(pulseOneLine(item.fields.summary), PULSE_INDEX_SUMMARY),
      raised_at: isoOf(item.raisedAt),
    };
    for (const spelling of named) add(spelling, item.id);
  }
  return { items, spellings };
}

/**
 * The index a snapshot of the board carries in its items: each item on
 * the board under the number it holds, each number it held and, while
 * its mark stands, the number it lost. A displaced item, of a token or of
 * a 2.2.0 number, names nothing by the number it claimed, which names the
 * holder alone (design D2, D5), as in {@link buildSpellingIndex}. It serves the hook while no index
 * file of the snapshot's generation stands beside it, as 2.2.0 resolved a
 * reply from the items themselves; archived items are not in it.
 */
export function snapshotSpellingIndex(snapshot: PulseSnapshot): SpellingIndex {
  const items: Record<string, SpellingItem> = {};
  const spellings: Record<string, string[]> = {};
  const add = (spelling: string, id: string): void => {
    const list = spellings[spelling] ?? [];
    if (!list.includes(id)) list.push(id);
    spellings[spelling] = list;
  };
  for (const group of snapshot.groups) {
    for (const item of group.items) {
      items[item.id] = {
        number: item.number,
        ...(item.displaced ? { displaced: true as const } : {}),
        project: group.project,
        summary: cutText(item.summary, PULSE_INDEX_SUMMARY),
        raised_at: item.raised_at,
      };
      // A displaced item, of a token or of a 2.2.0 number, names nothing by
      // the number it claimed, which names the holder alone (design D2, D5).
      if (!item.displaced) add(item.number, item.id);
      for (const former of item.former_numbers) add(former, item.id);
      if (item.was !== null) add(item.was, item.id);
    }
  }
  return { items, spellings };
}

/**
 * Map `spelling` to the items of `index` it names. With `holder` (the
 * reading of a spelling 2.2.0 wrote, design D15), a plain 2.2.0 number
 * names only the item that holds it, as it meant under 2.2.0, also while
 * the mark "was" of an item that lost it stands; its displaced form and
 * every other spelling name what they name on the board.
 */
export function resolveSpelling(
  spelling: string,
  index: SpellingIndex,
  options: { readonly holder?: boolean } = {},
): SpellingResolution {
  const parsed = parseSpelling(spelling);
  if (parsed === null) return { kind: "unknown", items: [] };
  // An id whose item the index lacks (a file of another build) names nothing.
  const named = idsOf(index, spelling).flatMap((id) => {
    const meta = Object.hasOwn(index.items, id) ? index.items[id] : undefined;
    return meta === undefined ? [] : [{ item: id, ...meta }];
  });
  // The holder is shown by the number itself and is not displaced from it.
  const plain = options.holder === true && parsed.form === "number" && parsed.device === null;
  const items = plain ? named.filter((e) => e.number === spelling && e.displaced !== true) : named;
  return { kind: items.length === 0 ? "unknown" : items.length === 1 ? "one" : "several", items };
}

/**
 * The items a `several` spelling names, as a refusal lists them: each
 * with its current token, project, raise time, immutable id and summary,
 * so the one meant can be named by its id (the verb's `--item`).
 */
export function listSpellingItems(items: ReadonlyArray<SpellingEntry>): string {
  const { strings } = pulseLanguage("en");
  return items
    .map(
      (e) =>
        `${e.number} (${e.displaced === true ? `${strings.numberChanging}, ` : ""}project ${e.project}, ` +
        `raised ${e.raised_at}, item ${e.item}): ${e.summary}`,
    )
    .join("; ");
}
