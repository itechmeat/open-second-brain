/**
 * The report of a settled staged write (change session-start-context,
 * design D7; model in `verification/settlement-report/`).
 *
 * With the owner's consent a staging leaves one small file, the interest,
 * in a folder of the staging agent on this device. The row the review door
 * writes last when it applies or rejects the entry carries the entry's id.
 * A session start of that agent looks its open interests up in those rows,
 * takes the settled ones and reports them ({@link settledWriteReport}).
 *
 * A start takes an interest by renaming its file to a name of its own, so
 * of two starts one reports it, and deletes the file only after the report
 * is written. A start that dies in between leaves a claim, which a later
 * start puts back once it is older than any start lives: a report can come
 * twice, and none is lost.
 *
 * The caller gives the folder, the rows and the clock, and writes the
 * text. No failure of a file here reaches the staging or the start.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { atomicCreateFileSyncExclusive } from "../../../fs-atomic.ts";
import { REVIEW_LANE, isReviewLane, type ReviewLane } from "../../../paths/index.ts";
import { redactRawOutput, stripPrivateAndSignIn } from "../../../redactor.ts";
import { fenceUntrustedContent, neutralizeSingleLine } from "../../../text/index.ts";
import type { DecisionLedgerRow } from "../../policy/index.ts";

/** One write that was just staged, as the queue hands it to its caller. */
export interface StagedWrite {
  readonly lane: ReviewLane;
  readonly id: string;
  /** The vault-relative path the entry will be published at. */
  readonly target: string;
  /** Whether the entry lies in the private partition or its text belongs there. */
  readonly private: boolean;
  /** A time taken before the entry was written. */
  readonly at: Date;
}

/** Called once a write is staged. It never throws: the staging has happened. */
export type StagedWritePort = (write: StagedWrite) => void;

/** What a report takes from a row of the decision ledger. */
export type SettledRow = Pick<
  DecisionLedgerRow,
  "action" | "correlation_id" | "reason" | "ts" | "verdict"
>;

export interface SettledReportInput {
  /** The folder of the agent's interests ({@link interestFolder}). */
  readonly folder: string;
  /** The rows of the decision ledger from `since` on, oldest first; asked only with an open interest. */
  readonly rows: (since: Date) => ReadonlyArray<SettledRow>;
  readonly now: () => Date;
  /**
   * Whether a settled write is to be reported without its path and reason:
   * it was open when it was staged, and may not be any more. Asked after the
   * `claimed` step, and a failure of it counts as yes.
   */
  readonly private: (write: SettledWrite) => boolean;
}

/** A settled write as it would be reported. */
export interface SettledWrite {
  readonly id: string;
  /** The vault-relative path it was staged for. */
  readonly target: string;
  readonly rejected: boolean;
  /** Why it was rejected, empty when nothing was said. */
  readonly reason: string;
}

/**
 * Where a report stands: the settled interests are known, this start has
 * taken its share of them, or `text` is to be written before the next step,
 * which deletes the claims.
 */
export type SettledReportStep =
  | { readonly step: "looked" | "claimed" }
  | { readonly step: "print"; readonly text: string };

/** How long a claim stands before a later start takes its holder for dead: no host lets a start hook run this long. */
const SETTLEMENT_CLAIM_MS = 60_000;
/** How long an interest waits for a verdict. */
const INTEREST_MAX_AGE_MS = 90 * 24 * 60 * 60_000;
const REPORTS_A_START = 3;
const TARGET_MAX_CHARS = 160;
const REASON_MAX_CHARS = 200;

const INTEREST_DIR = "pending-interest";
const OPEN_SUFFIX = ".json";
/** `<open name>.<time of the claim>.<a random part>.claim` */
const CLAIM_RE = /^(.+\.json)\.(\d+)\.[0-9a-f-]+\.claim$/;

/**
 * An interest as its file holds it: no target for an entry stored
 * privately, and the digest of the entry's id, which spells the target out.
 */
interface Interest {
  readonly lane: ReviewLane;
  readonly entry: string;
  readonly at: string;
  readonly target?: string;
}

interface OpenInterest {
  readonly path: string;
  readonly interest: Interest;
}

interface SettledInterest extends OpenInterest {
  readonly row: SettledRow;
  /** Earlier open interests of the same id: no verdict on them can come any more. */
  readonly superseded: ReadonlyArray<string>;
}

const key = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);

/** The folder of `agent`'s interests in `vault`, below this device's state folder. */
export function interestFolder(stateRoot: string, vault: string, agent: string): string {
  return join(stateRoot, INTEREST_DIR, key(resolve(vault)), key(agent));
}

/** Note that the agent of `folder` wants to hear of `write`. A failure costs the report. */
export function recordPendingInterest(folder: string, write: StagedWrite): void {
  const interest: Interest = {
    lane: write.lane,
    entry: key(write.id),
    at: write.at.toISOString(),
    ...(write.private ? {} : { target: write.target }),
  };
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    atomicCreateFileSyncExclusive(
      join(folder, `${write.at.getTime()}-${randomUUID()}${OPEN_SUFFIX}`),
      `${JSON.stringify(interest)}\n`,
      { mode: 0o600 },
    );
  } catch {
    // The entry is staged, and the review queue lists it.
  }
}

/**
 * The report of one session start, a step at a time. The caller writes the
 * text of the `print` step and only then asks for the next one. Leaving the
 * steps at any point loses nothing.
 */
export function* settledWriteReport(
  input: SettledReportInput,
): Generator<SettledReportStep, void, void> {
  recoverSettledClaims(input.folder, input.now());
  const settled = settledInterests(input);
  if (settled.length === 0) return;
  yield { step: "looked" };

  const taken: SettledInterest[] = [];
  let left = settled.length;
  for (const one of settled) {
    if (taken.length === REPORTS_A_START) break;
    left--;
    const claim = claimSettledInterest(one, input.now());
    if (claim !== null) taken.push(claim);
  }
  if (taken.length === 0) return;
  yield { step: "claimed" };

  const lines = taken.map((one) => settledLine(one, input.private));
  if (left > 0) lines.push(`${left} more settled; the next session start reports them.`);
  yield { step: "print", text: fenceUntrustedContent(lines.join("\n"), "settled-writes") };
  for (const claim of taken) finishSettledInterest(claim);
}

/** Give each claim whose holder can no longer be alive its open name back. */
function recoverSettledClaims(folder: string, now: Date): void {
  for (const name of fileNames(folder)) {
    const claim = CLAIM_RE.exec(name);
    if (claim === null || now.getTime() - Number(claim[2]) <= SETTLEMENT_CLAIM_MS) continue;
    moved(join(folder, name), join(folder, claim[1]!));
  }
}

/**
 * The open interests whose entry has a verdict, oldest first: the first row
 * of its id from its staging on and before the next staging of the same id
 * (an id is free again after a rejection). One that waited too long without
 * a verdict is deleted.
 */
function settledInterests(input: SettledReportInput): SettledInterest[] {
  const open: OpenInterest[] = [];
  const stagings = new Map<string, number[]>();
  for (const name of fileNames(input.folder)) {
    const path = join(input.folder, name);
    if (!name.endsWith(OPEN_SUFFIX) && !CLAIM_RE.test(name)) continue;
    const interest = readInterest(path);
    if (interest === null) continue;
    stagings.set(interest.entry, [
      ...(stagings.get(interest.entry) ?? []),
      Date.parse(interest.at),
    ]);
    if (name.endsWith(OPEN_SUFFIX)) open.push({ path, interest });
  }
  if (open.length === 0) return [];
  open.sort((a, b) => Date.parse(a.interest.at) - Date.parse(b.interest.at));

  const rows = new Map<string, SettledRow[]>();
  for (const row of input.rows(new Date(open[0]!.interest.at))) {
    if (row.action !== "resolution" || row.correlation_id === undefined) continue;
    const entry = key(row.correlation_id);
    if (stagings.has(entry)) rows.set(entry, [...(rows.get(entry) ?? []), row]);
  }
  const settled: SettledInterest[] = [];
  const waiting = new Map<string, string[]>();
  for (const { path, interest } of open) {
    const from = Date.parse(interest.at);
    const until = Math.min(...stagings.get(interest.entry)!.filter((at) => at > from), Infinity);
    const row = rows.get(interest.entry)?.find(({ ts }) => {
      const at = Date.parse(ts);
      return at >= from && at < until;
    });
    const earlier = waiting.get(interest.entry) ?? [];
    if (row !== undefined) settled.push({ path, interest, row, superseded: earlier });
    else if (input.now().getTime() - from > INTEREST_MAX_AGE_MS) removed(path);
    else waiting.set(interest.entry, [...earlier, path]);
  }
  return settled;
}

/** Take an interest by renaming its file, or `null` when another start was first. */
function claimSettledInterest(one: SettledInterest, now: Date): SettledInterest | null {
  const path = `${one.path}.${now.getTime()}.${randomUUID()}.claim`;
  return moved(one.path, path) ? { ...one, path } : null;
}

/**
 * The report is written: delete the claim, of this start's own name alone.
 * What it superseded goes first: without the later staging beside it, an
 * earlier one would take this verdict for its own.
 */
function finishSettledInterest(claim: SettledInterest): void {
  for (const path of claim.superseded) removed(path);
  removed(claim.path);
}

function settledLine(
  { interest, row }: SettledInterest,
  isPrivate: SettledReportInput["private"],
): string {
  const kind = interest.lane === REVIEW_LANE.ingest ? "source page" : "note";
  const rejected = row.verdict === "rejected";
  const verdict = rejected ? "rejected" : "applied";
  const date = interest.at.slice(0, 10);
  const { target } = interest;
  const reason = rejected ? rejectionReason(row) : "";
  // The rows that settle an interest carry its id.
  const id = row.correlation_id!;
  if (target === undefined || holds(() => isPrivate({ id, target, rejected, reason }))) {
    return `Settled: a private ${kind}, staged ${date}, was ${verdict}.`;
  }
  const said = reason === "" ? "." : `: ${oneLine(reason, REASON_MAX_CHARS)}`;
  const named = JSON.stringify(oneLine(target, TARGET_MAX_CHARS));
  return `Settled: ${kind} ${named}, staged ${date}, was ${verdict}${said}`;
}

/** The answer of a judge, yes where it has none. */
function holds(judge: () => boolean): boolean {
  try {
    return judge();
  } catch {
    return true;
  }
}

/**
 * The reason the operator gave, on one line, without the head the review door
 * writes before it, its private regions and its secrets. Hidden twice: on the
 * one line no invisible character parts a secret any longer.
 */
function rejectionReason(row: SettledRow): string {
  const given = `${row.reason ?? ""}`.replace(/^pending "(?:[^"\\]|\\.)*" rejected: /, "");
  return hidden(neutralizeSingleLine(hidden(given))).trim();
}

function hidden(text: string): string {
  return redactRawOutput(stripPrivateAndSignIn(text));
}

/** `value` on one line of at most `max` characters, never cut inside one. */
function oneLine(value: string, max: number): string {
  const text = neutralizeSingleLine(value).trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3).replace(/[\uD800-\uDBFF]$/, "")}...`;
}

function readInterest(path: string): Interest | null {
  try {
    const read = JSON.parse(readFileSync(path, "utf8")) as Partial<Interest> | null;
    if (typeof read?.entry !== "string" || typeof read.at !== "string") return null;
    if (!isReviewLane(read.lane)) return null;
    if (Number.isNaN(Date.parse(read.at))) return null;
    if (read.target !== undefined && typeof read.target !== "string") return null;
    return read as Interest;
  } catch {
    // Taken by another start since the listing, or no interest.
    return null;
  }
}

/** The names in `folder`, none when nothing was ever staged there. */
function fileNames(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

function moved(from: string, to: string): boolean {
  try {
    renameSync(from, to);
    return true;
  } catch {
    // Another start was first.
    return false;
  }
}

function removed(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already gone, or put back while this start slept: a second report, not a lost one.
  }
}
