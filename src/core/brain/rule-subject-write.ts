/**
 * Writing whom a rule is about (`rule-subject.ts`) from a feedback write
 * (`brain_feedback`, `o2b brain feedback`) and from the classification of
 * existing rules (`brain_rule_subjects`, `o2b brain rules classify`).
 *
 * A `person` record from an agent is checked before anything is written:
 *
 *  1. an agent at or over its strike limit (`rules.strike_limit`, default
 *     3 within 30 days) is refused unless `raw` holds the owner's own
 *     sentence;
 *  2. a record that names a project the store knows, or holds the shape
 *     of machine text, is refused with the reason and the right way to
 *     record it, and a strike is written against the agent.
 *
 * The owner's own classification (human authority) is never checked or
 * counted.
 */

import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { SETTING_RULES_STRIKE_LIMIT } from "../store/constants.ts";
import {
  activeStrikes,
  holdsOwnerSentence,
  PERSON_REFUSAL_REMEDY,
  personRuleProblem,
  RULE_STRIKE_KIND,
  RULE_STRIKE_LIMIT_DEFAULT,
  RULE_SUBJECT_KIND,
  ruleSubjectBody,
  strikeGateRemedy,
  subjectInputProblem,
  type PersonFacet,
  type RuleAbout,
  type RuleSubjectInput,
} from "./rule-subject.ts";
import {
  readRuleSubjects,
  rulePartition,
  subjectPartition,
  writeRuleSubjectRecords,
  type RuleSubjectRead,
} from "./rule-subject-store.ts";

/** Why a subject write was refused, by its code. */
export type SubjectRefusalCode = "invalid_subject" | "person_rule_misfiled" | "person_rule_gated";

export class RuleSubjectRefusedError extends Error {
  readonly code: SubjectRefusalCode;
  constructor(code: SubjectRefusalCode, message: string) {
    super(message);
    this.name = "RuleSubjectRefusedError";
    this.code = code;
  }
}

/** The subject fields a caller passed, not yet checked. */
export interface SubjectArgs {
  readonly about?: unknown;
  readonly facet?: unknown;
  readonly project?: unknown;
}

/** The checked subject of `args`, `null` when none was stated; throws when it is malformed. */
export function subjectOf(args: SubjectArgs): RuleSubjectInput | null {
  if (args.about === undefined || args.about === null || args.about === "") {
    if (
      (args.facet !== undefined && args.facet !== null) ||
      (args.project !== undefined && args.project !== null)
    ) {
      throw new RuleSubjectRefusedError(
        "invalid_subject",
        "facet and project are given with about: state whom the rule is about",
      );
    }
    return null;
  }
  const problem = subjectInputProblem({ ...args, about: args.about });
  if (problem !== null) throw new RuleSubjectRefusedError("invalid_subject", problem);
  return {
    about: args.about as RuleAbout,
    ...(args.about === "person" ? { facet: args.facet as PersonFacet } : {}),
    ...(args.about === "project" ? { project: String(args.project).trim() } : {}),
  };
}

/** The strike limit the shared settings hold, or the default. */
export function strikeLimitOf(read: RuleSubjectRead): number {
  const records = [...read.store.partitions].flatMap(
    (p) =>
      readStreamRecords(
        read.store.root,
        p,
        { stream: "settings" },
        {
          keep: (r) => r.body["key"] === SETTING_RULES_STRIKE_LIMIT,
        },
      ).records,
  );
  const value = settingValue(foldSettings(records), SETTING_RULES_STRIKE_LIMIT);
  return typeof value === "number" ? value : RULE_STRIKE_LIMIT_DEFAULT;
}

/** What a feedback write states about its rule. */
export interface SubjectWrite {
  readonly preference: string;
  readonly subject: RuleSubjectInput;
  /**
   * The words of the write the check reads: principle (first), topic,
   * scope. Never `raw`: that is the owner's own sentence, which is never
   * checked or counted.
   */
  readonly texts: ReadonlyArray<string>;
  readonly raw: string | null;
  readonly agent: string;
  /**
   * The identity strikes count against and the gate answers for: the
   * server's own (a token's agent, or the identity the server resolved),
   * never a name the call states, so an agent cannot leave its strikes
   * behind by naming itself anew, nor write strikes against another.
   * Defaults to {@link agent}.
   */
  readonly strikeAgent?: string;
  /**
   * Why `raw` is not the owner's words of the calling session, when the
   * caller could read the session's log (`ownerQuoteProblem`); `null` when
   * it stands in an owner's turn; absent when no log could be read (the
   * shape check of {@link holdsOwnerSentence} holds alone then).
   */
  readonly ownerQuote?: string | null;
  readonly authority: "human" | "agent";
  readonly now: Date;
  readonly vault?: string | null;
  readonly configPath?: string;
}

/**
 * Check a subject before its rule is written. Returns the store read the
 * record is written with ({@link recordSubject}), `null` with no store.
 * Throws {@link RuleSubjectRefusedError} (after writing the strike) when
 * an agent's `person` record is refused.
 */
export function checkSubject(write: SubjectWrite): RuleSubjectRead | null {
  const read = readRuleSubjects(write.configPath);
  if (write.subject.about !== "person" || write.authority === "human") return read;
  const at = write.now.getTime();
  const strikeAgent = write.strikeAgent ?? write.agent;
  const ownerSentence = ownerSentenceOf(write);
  if (read !== null) {
    const strikes = activeStrikes(read.strikes, strikeAgent, at);
    if (strikes.length >= strikeLimitOf(read) && ownerSentence === null) {
      throw new RuleSubjectRefusedError(
        "person_rule_gated",
        strikeGateRemedy(strikes.length) +
          (write.raw !== null && write.ownerQuote !== undefined && write.ownerQuote !== null
            ? ` The raw given is not the owner's: ${write.ownerQuote}; restate it with the owner's exact sentence.`
            : ""),
      );
    }
  }
  const problem = personRuleProblem(
    write.texts,
    write.subject.facet ?? null,
    read?.projects ?? [],
    {
      ownerSentence,
    },
  );
  if (problem === null) return read;
  if (read !== null) {
    writeRuleSubjectRecords(
      [
        {
          kind: RULE_STRIKE_KIND,
          agent: write.agent,
          body: {
            authority: "agent",
            agent: strikeAgent,
            preference: write.preference,
            reason: read.placement.reasonFor(write.preference, `refused: ${problem}`),
            at: write.now.toISOString(),
          },
          partition: rulePartition(read, write.preference),
          private: valueCarriesPrivateRegion([...write.texts, write.raw ?? ""]),
        },
      ],
      { ...(write.vault !== undefined ? { vault: write.vault } : {}), ...cfg(write.configPath) },
    );
  }
  throw new RuleSubjectRefusedError(
    "person_rule_misfiled",
    `this rule is not about the owner as a person: ${problem}. ${PERSON_REFUSAL_REMEDY}`,
  );
}

/**
 * The owner's sentence a write carries, or `null` when it carries none
 * that can be one: the shape check ({@link holdsOwnerSentence}, against
 * the principle), and, where the caller read the session's log, an
 * owner's turn that holds it.
 */
function ownerSentenceOf(write: SubjectWrite): string | null {
  if (write.raw === null || !holdsOwnerSentence(write.raw, write.texts[0] ?? null)) return null;
  if (write.ownerQuote !== undefined && write.ownerQuote !== null) return null;
  return write.raw;
}

function cfg(configPath: string | undefined): { configPath?: string } {
  return configPath !== undefined ? { configPath } : {};
}

/**
 * Write the subject record of a checked write (after its rule was
 * written). It goes where the rule is shown (`rule-subject-place.ts`):
 * a rule the read already holds places it; a rule new with this write
 * takes the operation's partition, raised to `private` by a `<private>`
 * region of the write.
 */
export function recordSubject(write: SubjectWrite, read: RuleSubjectRead | null): void {
  // A rule new with this write was not in the read taken before it: read
  // again, so its subject goes where the rule itself landed.
  const placed =
    read !== null && read.placement.partition(write.preference) === null
      ? (readRuleSubjects(write.configPath) ?? read)
      : read;
  const regioned = valueCarriesPrivateRegion([...write.texts, write.raw ?? ""]);
  const placedAt =
    placed === null ? null : subjectPartition(placed, write.preference, write.subject);
  // A project the write itself marks private (a `<private>` region) and
  // that `shared` does not name yet is the write's own private evidence:
  // the subject that names it stays in `private`, as the re-home repair
  // then leaves it (`rule-subjects-follow-rules.ts`).
  const project = (write.subject.project ?? "").trim();
  const partition =
    placedAt === "shared" &&
    regioned &&
    write.subject.about === "project" &&
    project !== "" &&
    !placed!.placement.projectShared(write.preference, project)
      ? "private"
      : placedAt;
  writeRuleSubjectRecords(
    [
      {
        kind: RULE_SUBJECT_KIND,
        agent: write.agent,
        body: ruleSubjectBody(write.preference, write.subject, write.authority),
        partition,
        private: partition === null && regioned,
      },
    ],
    { ...(write.vault !== undefined ? { vault: write.vault } : {}), ...cfg(write.configPath) },
  );
}
