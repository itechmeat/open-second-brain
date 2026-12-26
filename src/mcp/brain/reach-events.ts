/**
 * The Brain log event rule bound to one request.
 *
 * Every MCP reader that renders log events - the daily and weekly briefs,
 * the today view, and the timeline, belief-evolution and
 * concept-synthesis analytics views - asks the same question: which of
 * these events may this caller see, and in what form? The rule itself
 * lives in `core/brain/log-events-at-reach.ts`, where the core readers
 * (the digest, the event trace) reach it too; this module binds it to
 * the request's reach and owner predicate, so no reader rebuilds the
 * reference view by hand.
 */

import { posix } from "node:path";

import { memoryPageExists } from "../../core/rules/memory-pages.ts";
import { memoryFromStore, storeMemoryRel } from "../../core/store/read/memory-ids.ts";

import { readerRefView, type ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { logEntryAtReach, recordRefs, recordShown } from "../../core/brain/log-events-at-reach.ts";
import { eventAtReach } from "../../core/brain/temporal/event-at-reach.ts";
import { posixRel } from "../../core/path-safety.ts";
import {
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_INBOX_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_RETIRED_REL,
} from "../../core/brain/path-constants.ts";
import type { FrontmatterCache } from "../../core/brain/artifact-ref-view.ts";
import {
  deliveryOriginLabel,
  pageOriginForDelivery,
  storedTextTreatment,
} from "../../core/sources/provenance/page-origin.ts";
import { shapeStoredTextForDelivery } from "../../core/answers/delivery-shaping.ts";
import { hiddenPartsMasked, withoutPrivateParts } from "../../core/redactor.ts";
import { pageTextAt } from "../../core/sources/provenance/reach-read.ts";
import {
  CHECKOUT_FIELDS,
  matchFrontmatterBlock,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../core/paths/index.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import type { BrainLogEntry } from "../../core/brain/log.ts";
import type { TemporalEvent } from "../../core/brain/temporal/types.ts";
import type { RuleShown } from "../../core/rules/index.ts";
import type { ServerContext } from "../tool-contract.ts";
import type { RecordAtReach, RuleReads } from "./record-at-reach.ts";
import { contextReach, contextVault } from "../tool-contract.ts";
import {
  readableAtContextReach,
  readableAtContextReachOrUndefined,
  recordedRefShown,
  recordedSources,
  type ShownLinks,
  shownLinks,
  type SourceShown,
  sourceReach,
} from "./reach-readable.ts";

export { eventAtReach, recordRefs };

/**
 * The reference view for one request: unfiltered at local reach with the
 * ownership gate off, the request's reach and owner predicate otherwise.
 * Below local reach it also withholds every log event of the store's
 * `private` partition, whatever it names.
 */
export function requestRefView(ctx: ServerContext): ArtifactRefView {
  return readerRefView(
    ctx.vault,
    readableAtContextReachOrUndefined(ctx),
    contextReach(ctx) !== TRANSPORT_REACH.local,
  );
}

/** May the caller read what a recorded source names? See {@link recordedRefShown}. */
export function sourceRefShown(ctx: ServerContext): SourceShown {
  return recordedRefShown(
    ctx.vault,
    readableAtContextReach(ctx),
    requestRefView(ctx),
    sourceReach(ctx),
  );
}

/**
 * The links of the texts a bundle puts together for this caller, whose pages
 * are read from `vault`. See {@link shownLinks}.
 */
export function sourceLinksShown(ctx: ServerContext, vault: string = ctx.vault): ShownLinks {
  const reach = sourceReach(ctx);
  const refs = readerRefView(vault, readableAtContextReachOrUndefined(ctx), reach.belowLocal);
  return shownLinks(recordedSources(vault, readableAtContextReach(ctx), refs, reach));
}

/**
 * Does a reference a report repeats name a page that is there and is withheld
 * from the caller? One to a page that is gone does not: a report about what is
 * missing keeps it. Absent at local reach, where nothing is withheld.
 */
export function refWithheld(ctx: ServerContext): ((ref: string) => boolean) | undefined {
  if (contextReach(ctx) === TRANSPORT_REACH.local) return undefined;
  const { verdict } = recordedSources(
    ctx.vault,
    readableAtContextReach(ctx),
    requestRefView(ctx),
    sourceReach(ctx),
  );
  return (ref) => verdict(ref) === "withheld";
}

const CHECKOUT_KEYS = Object.values(CHECKOUT_FIELDS).join("|");

/** A line of front matter that holds a {@link CHECKOUT_FIELDS} value. */
const CHECKOUT_LINE_RE = new RegExp(`^(?:${CHECKOUT_KEYS}):.*(?:\\n|$)`, "gmu");

/** Such a field in a text whose lines were made one. */
const CHECKOUT_PAIR_RE = new RegExp(`(?:${CHECKOUT_KEYS}):[^\\S\\n]*\\S+[^\\S\\n]?`, "gu");

/** What a window puts before a text it cut. */
const CUT_START_RE = /^(\s*(?:…|\.{3})\s*)([\s\S]*)$/u;

/** How much of what follows a cut field is compared with the page. */
const CUT_CONTEXT = 12;

const flat = (text: string): string => text.replace(/\s+/gu, " ").trim();

/**
 * `text` of `page` for a reader below local reach: without what the page keeps
 * in a private region, and without the state of the checkout in its front matter.
 */
export function textFromAfar(text: string, page: string): string {
  const shown = withoutPrivateParts(text, page);
  const head = page.slice(0, matchFrontmatterBlock(page)?.length ?? 0);
  const held = (head.match(CHECKOUT_LINE_RE) ?? []).map(flat);
  if (held.length === 0) return shown;
  // A card has all its words on one line. What it holds of these fields goes
  // word by word where the value is not the one the page has now.
  return held
    .reduce((left, field) => left.replaceAll(`${field} `, ""), withoutCutField(shown, held, page))
    .replace(CHECKOUT_LINE_RE, "")
    .replace(CHECKOUT_PAIR_RE, "");
}

/** A line that holds a {@link CHECKOUT_FIELDS} value, by itself. */
const CHECKOUT_LINE_START_RE = new RegExp(`^(?:${CHECKOUT_KEYS}):`, "u");

/**
 * The whole `page` for a reader below local reach, each line in its place:
 * what {@link textFromAfar} takes out of a slice, and credentials. Numbers,
 * headings and checksums told to such a reader are taken from this text.
 */
export function pageFromAfar(page: string): string {
  const bare = page.replace(/^\uFEFF/, "");
  const head = bare.slice(0, matchFrontmatterBlock(bare)?.length ?? 0).split("\n").length - 1;
  return hiddenPartsMasked(page)
    .split("\n")
    .map((line, i) => (i < head && CHECKOUT_LINE_START_RE.test(line) ? "" : line))
    .join("\n");
}

/** What an operation on notes is told of the reach of `ctx`: how a page looks from there. */
export function shownAtReach(ctx: ServerContext): { shown?: (page: string) => string } {
  return contextReach(ctx) === TRANSPORT_REACH.local ? {} : { shown: pageFromAfar };
}

/** `text` without the end of one of the `held` fields of `page` that a window begins in. */
function withoutCutField(text: string, held: ReadonlyArray<string>, page: string): string {
  const whole = flat(page);
  const [, mark, cut] = CUT_START_RE.exec(text) ?? [];
  if (mark === undefined || cut === undefined) return text;
  for (const field of held) {
    for (let from = 0; from < field.length; from++) {
      const end = field.slice(from).trimStart();
      if (!cut.startsWith(end)) continue;
      const rest = cut.slice(end.length);
      // The words after it tell the field from a text that only begins alike.
      if (whole.includes(flat(`${field} ${flat(rest).slice(0, CUT_CONTEXT)}`))) {
        return mark + rest;
      }
    }
  }
  return text;
}

/**
 * The delivery binding for one report-shaped request (delivery-trust,
 * lane A): the one object every report-shaped read shares for shaping
 * stored record text on its way out.
 *
 * It answers the request's reach once - `reach`, for callers that need
 * to branch before shaping at all - and `shape(text, rel)` for the
 * bodies themselves. At local reach `shape` is the identity and the
 * binding holds no state: the operator's own tools get the pre-wave
 * bytes, and no shaper code runs at all. At remote reach each body is
 * probed through ONE `FrontmatterCache` per request - one frontmatter
 * read per distinct page however many serializers name it - and
 * delivered through the K1 shaper: fenced unless the page proves
 * operator-authorship, fail-closed to fenced on every absence, with the
 * fence's origin attribute naming the derived provenance. What the page
 * holds in a private region is taken out first: a body is often a slice
 * of its page, and only the page tells whether the slice starts or ends
 * inside a region. So is the state of the checkout a page was written in, which
 * is told on this machine only.
 *
 * The fence lives inside the field the text was read from, so no output
 * schema changes; a reference the request's view withholds never
 * reaches a serializer (a fence on a withheld row would be an existence
 * leak), and the log-entry serializers are deliberately NOT wired
 * through this binding - their formats are parsed by heading structure
 * and stay the wave's stated delivery-shaping boundary.
 */
export function deliveryView(
  ctx: ServerContext,
  opts?: { cache?: FrontmatterCache },
): {
  reach: TransportReach;
  shape(text: string, rel: string): string;
  /** `shape` for a text that went through {@link pageFromAfar} already. */
  frame(text: string, rel: string): string;
} {
  const reach = contextReach(ctx);
  if (reach === TRANSPORT_REACH.local) {
    return { reach, shape: (text) => text, frame: (text) => text };
  }
  const cache: FrontmatterCache = opts?.cache ?? new Map();
  // A context serving no vault (none configured, or a switched machine's
  // vault out of reach) probes with no vault: a memory page the store's
  // folds rebuild answers, any other page reads as absent and is fenced.
  // Reading `ctx.vault` there would refuse the whole store-backed answer.
  const vault = contextVault(ctx);
  const pages = new Map<string, string>();
  const pageOf = (rel: string): string => {
    let page = pages.get(rel);
    if (page === undefined) pages.set(rel, (page = pageTextAt(vault, rel, cache) ?? ""));
    return page;
  };
  const frame = (text: string, rel: string): string => {
    // The rel is a vault-relative POSIX path by contract; fold any
    // Windows separators a caller's spelling carries so the probe
    // names the same page on every host.
    const origin = pageOriginForDelivery(vault, posixRel(rel), cache);
    return shapeStoredTextForDelivery(text, {
      treatment: storedTextTreatment(origin),
      origin: deliveryOriginLabel(origin),
    }).text;
  };
  return {
    reach,
    shape: (text, rel) => frame(textFromAfar(text, pageOf(posixRel(rel))), rel),
    frame,
  };
}

/**
 * How the records of one request are served: their texts through the delivery
 * binding and, below local reach, their fields through {@link RecordAtReach}.
 */
export interface RecordDelivery {
  readonly shape: ReturnType<typeof deliveryView>["shape"];
  /** `null` at local reach, where a record is served as it is stored. */
  readonly records: RecordAtReach | null;
}

/**
 * The {@link RecordDelivery} of one request whose log rows `refs` judges.
 * `vault` is the root the records are read from, `served` the vault the
 * request serves, `null` with none.
 */
export async function recordDelivery(
  ctx: ServerContext,
  refs: ArtifactRefView,
  vault: string,
  served: string | null = vault,
): Promise<RecordDelivery> {
  const { reach, shape } = deliveryView(ctx);
  if (reach === TRANSPORT_REACH.local) return { shape, records: null };
  const { recordAtReach } = await import("./record-at-reach.ts");
  const links = sourceLinksShown(ctx, vault);
  return { shape, records: await recordAtReach(links, refs, vault, served) };
}

/**
 * What gives the rules of a digest the figures a reader below local reach may
 * see. At local reach there is nothing to give and the digest shows the stored
 * ones.
 */
export async function rulesShown(
  local: boolean,
  refs: ArtifactRefView,
  vault: string | null,
): Promise<{ readonly ruleShown?: RuleShown }> {
  if (local) return {};
  const { rulesAtReach } = await import("./record-at-reach.ts");
  return { ruleShown: await rulesAtReach(refs, vault) };
}

/**
 * `policy` for a pass whose findings follow from how the rules were used: below
 * local reach it is given the uses this caller may see and their figures.
 */
export async function rulesCountedFor<T extends RuleReads>(
  ctx: ServerContext,
  policy: T,
): Promise<T> {
  const reach = contextReach(ctx);
  if (reach === TRANSPORT_REACH.local) return policy;
  const { countedRuleReads } = await import("./record-at-reach.ts");
  const vault = contextVault(ctx);
  // With no vault every page is a store record and no owner gate is set.
  const refs = vault === null ? reachView(vault, reach) : requestRefView(ctx);
  return countedRuleReads(refs, vault, policy);
}

/**
 * A vault-relative page no vault can carry: NUL is not a legal byte in a
 * file name on any supported host, so the provenance probe reads a
 * guaranteed-absent page and the shaper answers with the fail-closed
 * fence. It is the rel for stored text whose OWN page cannot be asked -
 * a cross-vault search row naming a foreign vault's relative path, a
 * note contribution with no page of its own - where probing a guessed
 * local path would let whatever happens to sit there decide the
 * treatment.
 */
export const UNPROBED_DELIVERY_REL = "\u0000unprobed";

/**
 * The vault-relative page whose provenance governs a delivery naming a
 * Brain artifact by id, or any vault page by relative path.
 *
 * The Brain record types carry ids, not paths, and the delivery side
 * must probe the page the id was parsed from: `pref-`/`ret-` ids map
 * onto their single folders, `sig-` ids onto whichever of the three
 * signal lanes holds the page (asked in walk order; none existing is
 * the fail-closed absent-page probe), a string with a separator is
 * already a vault-relative path, and anything else is treated as a
 * vault-root page name. An id that resolves to no file probes as
 * absent - the fenced answer - never as an error.
 */
export function deliveryRelForBrainArtifact(vault: string, id: string): string {
  if (id.includes("/")) return id;
  if (id.startsWith("ret-")) return `${BRAIN_RETIRED_REL}/${id}.md`;
  if (id.startsWith("pref-")) return `${BRAIN_PREFERENCES_REL}/${id}.md`;
  if (id.startsWith("sig-")) return signalDeliveryRel(vault, id);
  return `${id}.md`;
}

/**
 * The page a signal was parsed from. The record carries only the
 * basename (`sig-<date>-<slug>`); the lane is whichever of the three
 * signal folders holds it, so the candidates are asked in walk order and
 * the first existing one wins. None existing is not an error: the probe
 * then reads an absent page, which is the fail-closed answer. Exported
 * so the report-shaped serializers and the artifact-id mapping above
 * answer the walk the same way - one derivation, not two that can drift.
 */
export function signalDeliveryRel(vault: string, id: string): string {
  return (
    memoryPageRelIn(vault, id, [
      BRAIN_INBOX_REL,
      BRAIN_PROCESSED_REL,
      BRAIN_ARCHIVED_SIGNALS_REL,
    ]) ?? `${BRAIN_INBOX_REL}/${id}.md`
  );
}

/**
 * The page of memory record `id` in the first of `dirs` that holds it, or
 * `null` when none does. A store-only machine answers from the folds'
 * index of record states (`storeMemoryRel`, cached with the store's
 * entities), not by rebuilding every memory page once per probe; an
 * unswitched one asks each folder in order.
 */
export function memoryPageRelIn(
  vault: string,
  id: string,
  dirs: ReadonlyArray<string>,
): string | null {
  if (memoryFromStore(vault)) {
    const rel = storeMemoryRel(vault, id);
    return rel !== null && dirs.includes(posix.dirname(rel)) ? rel : null;
  }
  for (const dir of dirs) {
    const rel = `${dir}/${id}.md`;
    if (memoryPageExists(vault, rel)) return rel;
  }
  return null;
}

/**
 * The option of a reader that indexes the log for this caller: each entry
 * judged by every record it names, before it becomes an event. Empty when
 * the view hides nothing.
 */
export function logEntriesFor(refs: ArtifactRefView): {
  readonly entryAtReach?: (entry: BrainLogEntry) => BrainLogEntry | null;
} {
  return refs.filtersNothing ? {} : { entryAtReach: (entry) => logEntryAtReach(refs, entry) };
}

/** The events this caller may see, each in the form it may see it, in order. */
export function eventsAtReach(
  refs: ArtifactRefView,
  events: ReadonlyArray<TemporalEvent>,
): ReadonlyArray<TemporalEvent> {
  if (refs.filtersNothing) return events;
  return events.flatMap((ev) => eventAtReach(refs, ev) ?? []);
}

/**
 * May this caller read the record `id` names, judged by the page that
 * answers to it? A record refused here is answered as an absent one.
 */
export function recordReadable(refs: ArtifactRefView, id: string): boolean {
  return recordShown(refs, id);
}
