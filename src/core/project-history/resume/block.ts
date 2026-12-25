/**
 * The block a session start says where a project stands with (design D3):
 * the project and branch, the newest record of earlier work or the snapshot
 * of a session that left none, and the newest commits. One text of foreign
 * origin with a hard cap, cut at whole lines from its end.
 */

import { redactRawOutput } from "../../redactor.ts";
import { fenceUntrustedContent } from "../../text/index.ts";
import { checkoutDrift, recordedOn } from "./drift.ts";
import type { ResumeFacts, ResumeRecord } from "./facts.ts";
import { clip, clipSaid, minuteOf, recent } from "./line.ts";
import { sessionSnapshot } from "./snapshot.ts";

/** The most characters of the block, its fence included. */
export const RESUME_BLOCK_MAX_CHARS = 1200;

/** The origin the block is fenced under. */
export const RESUME_ORIGIN = "session-resume";

const NAME_MAX_CHARS = 80;
const REQUEST_MAX_CHARS = 220;
const STEP_MAX_CHARS = 120;
const STEPS_SHOWN = 3;
const SUBJECT_MAX_CHARS = 72;

/** Lines that belong together; a heading is said only with a line of its own. */
interface Section {
  readonly heading?: string;
  readonly lines: ReadonlyArray<string>;
}

/**
 * The block, or `null` when nothing is known beyond the project's name. A
 * session one of whose handoffs is private has none of its records shown: a
 * later one says again what its owner has hidden.
 */
export function resumeBlock(facts: ResumeFacts): string | null {
  const { checkout } = facts;
  const withheld = new Set(
    facts.records.flatMap((record) =>
      record.private && record.kind === "handoff" && record.session !== null
        ? [record.session]
        : [],
    ),
  );
  const shown = facts.records.filter(
    (record) =>
      mayShow(record, facts) && (record.session === null || !withheld.has(record.session)),
  );
  const newest = latest(shown);
  const snapshot = sessionSnapshot(facts, newest?.at ?? null);
  const sections: Section[] = [];
  if (snapshot !== null) {
    sections.push({ heading: snapshot.head, lines: snapshot.lines });
  } else if (newest !== null) {
    const ofBranch = shown.filter((record) => recordedOn(record.workspace, checkout.branch));
    sections.push(...recordSections(latest(ofBranch) ?? newest, facts));
  }
  sections.push({
    heading: "Newest commits:",
    // Unlike a record, a commit was never stored by a tool that hides secrets.
    lines: checkout.commits.map((commit) =>
      `- ${clip(commit.id, 40)} ${commit.date} ${clipSaid(redactRawOutput(commit.subject), SUBJECT_MAX_CHARS)}`.trim(),
    ),
  });
  const branch =
    checkout.branch === null ? "" : `, branch ${clip(checkout.branch, NAME_MAX_CHARS)}`;
  const title = `Project ${clip(facts.project.name, NAME_MAX_CHARS)}${branch}.`;
  return fitted(title, sections);
}

/**
 * A record of this project that says something: never a private one, one
 * that names no project, or one of another repository of the same name.
 */
function mayShow(record: ResumeRecord, facts: ResumeFacts): boolean {
  if (record.private || record.project !== facts.project.key) return false;
  if (!recent(record.at, facts.now)) return false;
  if (differ(record.workspace?.repository, facts.checkout.state?.repository)) return false;
  return stepsOf(record).length > 0 || requestOf(record) !== "";
}

/**
 * Whether two repository values are of two repositories. Only the marks of
 * two remotes tell: a value without one may be of the time before the
 * repository got its remote.
 */
function differ(then: string | undefined, now: string | undefined): boolean {
  const [a, b] = [then, now].map((value) => /@[0-9a-f]{8}$/.exec(value ?? "")?.[0]);
  return a !== undefined && b !== undefined && a !== b;
}

function latest(records: ReadonlyArray<ResumeRecord>): ResumeRecord | null {
  return records.reduce<ResumeRecord | null>(
    (best, record) =>
      best === null || Date.parse(record.at) > Date.parse(best.at) ? record : best,
    null,
  );
}

function requestOf(record: ResumeRecord): string {
  return record.request === null ? "" : clipSaid(record.request, REQUEST_MAX_CHARS);
}

function stepsOf(record: ResumeRecord): string[] {
  return record.nextSteps
    .map((step) => clipSaid(step, STEP_MAX_CHARS))
    .filter((step) => step !== "")
    .slice(0, STEPS_SHOWN);
}

function recordSections(record: ResumeRecord, facts: ResumeFacts): Section[] {
  const agent = record.agent === null ? "" : `, ${clip(record.agent, NAME_MAX_CHARS)}`;
  const drift = checkoutDrift(record, facts.checkout);
  const request = requestOf(record);
  return [
    {
      lines: [
        `Last ${record.kind}: ${minuteOf(record.at)} UTC${agent}.`,
        ...(drift.length > 0 ? [drift.join(" ")] : []),
        ...(request !== "" ? [`Request: ${request}`] : []),
      ],
    },
    { heading: "Next steps:", lines: stepsOf(record).map((step) => `- ${step}`) },
  ];
}

/** The lines from the start that fit {@link RESUME_BLOCK_MAX_CHARS} inside the fence. */
function fitted(title: string, sections: ReadonlyArray<Section>): string | null {
  const kept = [title];
  let block: string | null = null;
  for (const { heading, lines } of sections) {
    let pending = heading === undefined ? [] : [heading];
    for (const line of lines) {
      const next = fenceUntrustedContent([...kept, ...pending, line].join("\n"), RESUME_ORIGIN);
      if (next.length > RESUME_BLOCK_MAX_CHARS) return block;
      kept.push(...pending, line);
      pending = [];
      block = next;
    }
  }
  return block;
}
