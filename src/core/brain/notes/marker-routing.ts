/**
 * Destinations for the two `@o2b` marker kinds that materialise a Brain
 * artifact directly: `fact` and `skill` (signals-that-survive, unit 7).
 *
 * Both destinations already carry a review gate, so this module adds
 * none of its own:
 *
 *   - a `fact` marker goes through `deriveFact`, which validates every
 *     premise against the preferences on disk and commits the
 *     conclusion as an UNCONFIRMED preference. The dream pass is what
 *     later confirms or expires it. An unresolvable premise throws
 *     {@link DeriveFactError} and nothing is written - never a partial
 *     write, never a silent drop.
 *   - a `skill` marker goes through `draftDeclaredSkillProposal`, which
 *     writes into the PENDING proposal queue only. `acceptSkillProposal`
 *     remains the human step that promotes it.
 *
 * The module owns exactly the translation between the marker's fields
 * and each writer's input - the derived slug, the source reference -
 * and delegates every validation to the writer that owns the rule.
 *
 * {@link previewCaptureMarker} is the same walk with the write removed,
 * for `scan-inline --dry-run`: same input, same identity, same outcome
 * vocabulary, nothing touched.
 */

import type { RuleCallerPort, RulesPreferencesGroup } from "../../rules/index.ts";
import { requirePolicyOperations, type PlatformDirsEnv } from "../../paths/index.ts";
import {
  isFactMarker,
  isSkillMarker,
  type FactMarker,
  type MarkerKind,
  type ParsedMarker,
  type SkillMarker,
} from "./inline.ts";
import type { FactMarkerPolicy } from "./note-walk.ts";
import { preferencePath } from "../paths.ts";
import { vaultRelative } from "../../path-safety.ts";

/**
 * The marker kinds this module has a destination for. Callers gate on
 * this set and then call {@link routeCaptureMarker}; the two stay in
 * step because a kind in the set with no route is a hard error rather
 * than a skipped marker.
 */
export const ROUTED_MARKER_KINDS: ReadonlySet<MarkerKind> = new Set<MarkerKind>(["fact", "skill"]);

/** The parsed input of a derived fact. */
type DeriveFactInput = ReturnType<FactMarkerPolicy["parseDeriveFactInput"]>;

/** What the preference writer reads of the policy value handed on to it. */
type PreferenceWriterPolicy = Parameters<RulesPreferencesGroup["writePreference"]>[2]["policy"];

/**
 * Every operation of a fact marker: the ones its route reads and the ones
 * the preference writer reads. The route runs inside the fail-soft marker
 * loop of its caller, so all of them are asked for before that loop.
 */
export const FACT_MARKER_POLICY_MEMBERS = Object.freeze(
  Object.keys({
    deriveFact: true,
    DeriveFactError: true,
    parseDeriveFactInput: true,
    resolvePreferenceSlug: true,
    writePreference: true,
    memoryPageExists: true,
    loadIntegrityConfigForWrite: true,
    loadIntegrityConfigSafe: true,
    loadPermissionsDocumentFor: true,
    appendDecisionLedger: true,
    loadSchemaPack: true,
    mergeFrontmatterTiered: true,
    FrontmatterTierConflictError: true,
  } satisfies Record<keyof (FactMarkerPolicy & PreferenceWriterPolicy), true>) as Array<
    keyof (FactMarkerPolicy & PreferenceWriterPolicy)
  >,
);

/** Where the marker was found, and the clock to stamp the artifact with. */
export interface CaptureRouteContext {
  /** The operations of a fact marker: the derived fact, the rule writers and what they read. */
  readonly policy: RuleCallerPort & FactMarkerPolicy;
  /** Platform directories of the host, for a fact marker's preference write. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Wikilink to the source note, e.g. `[[Daily/2026-07-27]]`. */
  readonly sourceRef: string;
  /** The visibility of the marker's text, which the artifact inherits. */
  readonly visibility: ReadonlyArray<string>;
  readonly now: Date;
  /**
   * The pending skill proposal queue a skill marker is drafted into,
   * supplied by the entry code (`DECLARED_SKILL_PROPOSALS` in
   * `skill-proposals.ts`).
   */
  readonly skillProposals: SkillProposalQueue;
  /**
   * Days a derived fact stays unconfirmed, read once by the scan through
   * the settings group of the policy module.
   */
  readonly unconfirmedWindowDays: number;
}

/** An author's skill declaration, as the proposal queue receives it. */
export interface SkillDeclaration {
  /** Human-facing skill name; its slug is the proposal's identity key. */
  readonly name: string;
  /** What the skill does, carried verbatim into the reviewable body. */
  readonly body: string;
  /** Where the declaration was found, as wikilinks. */
  readonly sourceRefs: ReadonlyArray<string>;
  /** The visibility of the declaration's text, which the draft inherits. */
  readonly visibility?: ReadonlyArray<string>;
  readonly now?: Date;
}

/** The pending skill proposal queue, as a skill marker reaches it. */
export interface SkillProposalQueue {
  /** Draft a pending proposal from the declaration. */
  draft(vault: string, input: SkillDeclaration): CaptureRouteResult;
  /** What {@link SkillProposalQueue.draft} would do, writing nothing. */
  preview(vault: string, input: SkillDeclaration): CaptureRouteResult;
}

/**
 * What a routed marker did at its destination. Same vocabulary for both
 * kinds, so a caller counts and reports one set of outcomes:
 *
 *   - `created`   - the artifact was written.
 *   - `deduped`   - an equivalent artifact already existed; nothing was
 *                   written and nothing was lost.
 *   - `suppressed`- the destination declined and the marker's content is
 *                   stored nowhere. Named, never silent.
 */
export type CaptureRouteOutcome = "created" | "deduped" | "suppressed";

interface CaptureRouteResultBase {
  /** Id of the artifact the marker landed in; embedded in the consumed sentinel. */
  readonly id: string;
}

export type CaptureRouteResult = CaptureRouteResultBase &
  (
    | { readonly outcome: "created" | "deduped" }
    /** `reason` is required here so a decline can never reach a caller unexplained. */
    | { readonly outcome: "suppressed"; readonly reason: string }
  );

/**
 * Send one marker to the store its kind belongs in. Callers must have
 * checked {@link ROUTED_MARKER_KINDS} first; a kind in that set with no
 * branch here throws by name rather than returning a marker-shaped
 * nothing.
 */
export function routeCaptureMarker(
  vault: string,
  marker: ParsedMarker,
  ctx: CaptureRouteContext,
  configPath: string,
): CaptureRouteResult {
  requirePolicyOperations(ctx?.policy, FACT_MARKER_POLICY_MEMBERS, "routeCaptureMarker");
  if (isFactMarker(marker)) return routeFactMarker(vault, marker, ctx, configPath);
  if (isSkillMarker(marker)) return routeSkillMarker(vault, marker, ctx);
  throw new Error(`no capture route for marker kind: ${marker.kind}`);
}

/**
 * What {@link routeCaptureMarker} would do, without writing anything.
 *
 * This is what `scan-inline --dry-run` walks. A preview that reported
 * nothing while two vault writes were queued would be a result computed
 * and dropped, so the preview resolves the same identity, refuses the
 * same markers, and returns the same outcome vocabulary as the write.
 */
export function previewCaptureMarker(
  vault: string,
  marker: ParsedMarker,
  ctx: CaptureRouteContext,
): CaptureRouteResult {
  requirePolicyOperations(ctx?.policy, FACT_MARKER_POLICY_MEMBERS, "previewCaptureMarker");
  if (isFactMarker(marker)) return previewFactMarker(vault, marker, ctx.policy);
  if (isSkillMarker(marker)) {
    return skillRouteResult(ctx.skillProposals.preview(vault, skillInput(marker, ctx)));
  }
  throw new Error(`no capture route for marker kind: ${marker.kind}`);
}

/**
 * Commit a fact marker as an unconfirmed preference. The slug is derived
 * from the topic, the same derivation `scanInline` already applies when
 * it slugs a feedback signal, so a fact keeps one stable identity across
 * rescans instead of needing an author-supplied id.
 *
 * The outcome is `created` because that is `deriveFact`'s whole contract:
 * it validates, writes, and returns an id, with no branch that resolves
 * to an artifact it did not write. The census test
 * `DeriveFactResult carries only the id` fails the moment that result
 * grows a field describing what it did - at which point this mapping must
 * read that field instead of standing on the contract.
 */
function routeFactMarker(
  vault: string,
  marker: FactMarker,
  ctx: CaptureRouteContext,
  configPath: string,
): CaptureRouteResult {
  const result = ctx.policy.deriveFact(
    vault,
    factInput(vault, marker, ctx.policy),
    {
      now: ctx.now,
      platformDirsEnv: ctx.platformDirsEnv,
      policy: ctx.policy,
      host: {
        memoryPageExists: ctx.policy.memoryPageExists,
        writePreference: ctx.policy.writePreference,
      },
      unconfirmedWindowDays: ctx.unconfirmedWindowDays,
      visibility: ctx.visibility,
    },
    configPath,
  );
  return { id: result.id, outcome: "created" };
}

/** Draft a skill marker as a pending proposal. Never reaches accepted. */
function routeSkillMarker(
  vault: string,
  marker: SkillMarker,
  ctx: CaptureRouteContext,
): CaptureRouteResult {
  return skillRouteResult(ctx.skillProposals.draft(vault, skillInput(marker, ctx)));
}

/** The declaration input, identical for the write and the preview. */
function skillInput(marker: SkillMarker, ctx: CaptureRouteContext): SkillDeclaration {
  return {
    name: marker.name,
    body: marker.body,
    sourceRefs: [ctx.sourceRef],
    visibility: ctx.visibility,
    now: ctx.now,
  };
}

/** Carry the queue's own outcome up unchanged; the vocabularies are one. */
function skillRouteResult(result: CaptureRouteResult): CaptureRouteResult {
  return result.outcome === "suppressed"
    ? { id: result.id, outcome: "suppressed", reason: result.reason }
    : { id: result.id, outcome: result.outcome };
}

/**
 * The derive-fact input, identical for the write and the preview.
 *
 * Routed through `parseDeriveFactInput` so the marker's verbatim `level`
 * meets the destination's own vocabulary check on both paths, instead of
 * being cast into the type and validated only where a write follows.
 */
function factInput(
  vault: string,
  marker: FactMarker,
  policy: Pick<FactMarkerPolicy, "parseDeriveFactInput" | "resolvePreferenceSlug">,
): DeriveFactInput {
  return policy.parseDeriveFactInput({
    // Letters of any script stay; a topic whose rule an older release
    // filed under the Latin-only slug keeps that slug, so a re-recorded
    // fact meets its rule (and is refused as existing) instead of minting
    // a second one beside it.
    slug: policy.resolvePreferenceSlug(vault, marker.topic),
    topic: marker.topic,
    principle: marker.principle,
    premises: [...marker.premise],
    level: marker.level,
  });
}

/**
 * What a fact marker WOULD do. `parseDeriveFactInput` covers everything
 * `deriveFact` checks without touching the vault; the two conditions
 * below are the ones it checks against the vault, restated here because
 * a preview cannot run the writer.
 *
 * They are pinned to the writer by the test "a dry run refuses exactly
 * the markers a real run refuses", which runs both paths over the same
 * fixtures: a precondition that drifts out of `derived-fact.ts` fails
 * there rather than turning a preview into a comfortable lie.
 */
function previewFactMarker(
  vault: string,
  marker: FactMarker,
  policy: Omit<FactMarkerPolicy, "deriveFact" | "writePreference">,
): CaptureRouteResult {
  const input = factInput(vault, marker, policy);
  for (const premise of input.premises) {
    const slug = premiseSlug(premise);
    if (!slug) throw new policy.DeriveFactError("premise id must not be empty");
    if (!policy.memoryPageExists(vault, vaultRelative(preferencePath(vault, slug), vault))) {
      throw new policy.DeriveFactError(`premise preference not found: ${JSON.stringify(premise)}`);
    }
  }
  if (policy.memoryPageExists(vault, vaultRelative(preferencePath(vault, input.slug), vault))) {
    throw new policy.DeriveFactError(`a preference already exists for slug: ${input.slug}`);
  }
  return { id: `pref-${input.slug}`, outcome: "created" };
}

/** Strip a leading `pref-` so a premise can be given as an id or a bare slug. */
function premiseSlug(premise: string): string {
  const trimmed = premise.trim();
  return trimmed.startsWith("pref-") ? trimmed.slice("pref-".length) : trimmed;
}
