/**
 * The doctor's git tracked-state row (t_206562ae, task B3).
 *
 * The gitignore guard seeded at brain init keeps derived runtime state
 * out of git FROM now on, but an operator who ran an earlier init (or
 * added the store by hand before the guard existed) may already have
 * committed it. Tracking is the one condition a `.gitignore` line cannot
 * repair, so it is measured directly and graded error.
 *
 * Two git facts, two commands, never `git status`:
 *
 *   - TRACKING is measured with `git ls-files -z -- .open-second-brain`,
 *     run vault-bounded. In a linked worktree `git status` omits ignored
 *     files, so only ls-files answers "is this in the index" - the same
 *     discipline `vault-dirty.ts` documents for its own gate.
 *   - IGNORING is measured with `git check-ignore -q` exit discipline:
 *     0 = ignored, 1 = not ignored, any other exit (or a git that cannot
 *     run at all) is a refusal to say, and the row stays silent.
 *
 * Fail-soft throughout: a vault that is not a worktree, a vault whose
 * store directory is absent, and a git that cannot answer are all
 * silence - the doctor never throws on the state of the operator's
 * VCS, and never edits anything. Findings:
 *
 *   - any tracked path under the store → severity error, naming ONE
 *     location-independent untrack command (`git -C '<vault>' rm -r
 *     --cached -- .open-second-brain`, single-quoted) plus the exact
 *     missing ignore line; the tracked paths are listed as capped
 *     evidence, the remainder counted;
 *   - present, untracked, unignored → severity warning, the only signal
 *     a vault whose init ran before the guard (or without git) gets.
 *
 * The code resolves through `DIAGNOSTIC_SIGNALS` to `o2b brain init`:
 * the seeder is idempotent and merge-safe, so the ignore half of the
 * remediation is one command (the untracking is git's, named in the
 * finding because no verb performs it).
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { DERIVED_STORE_DIR } from "../path-constants.ts";
// The exact ignore line is the seeder's own constant, re-exported here
// for this module's test consumers: a remediation message that says
// "add the exact line" must quote the line the guard actually writes,
// not a second composition of it.
import { GITIGNORE_GUARD_IGNORE_LINE } from "../gitignore-guard.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorCheck, DoctorCheckContext, DoctorFindings } from "./check.ts";
import { GIT_TRACKED_DERIVED_STATE_CODE } from "../../paths/index.ts";
import type { DerivedStoreGitState, DoctorHost } from "./host.ts";

/** How many tracked paths one finding names before it counts the rest. */
const NAMED_PATH_LIMIT = 5;

export { GITIGNORE_GUARD_IGNORE_LINE };

/**
 * Measure the store's git state, or `null` when the row must stay
 * silent: store directory absent, not a worktree, or a git that cannot
 * answer any of its questions.
 */
export function probeDerivedStoreGitState(
  vault: string,
  host: Pick<DoctorHost, "derivedStoreGitState">,
): DerivedStoreGitState | null {
  if (!existsSync(join(vault, DERIVED_STORE_DIR))) return null;
  return host.derivedStoreGitState(vault, DERIVED_STORE_DIR);
}

/**
 * `value` wrapped in single quotes with embedded single quotes escaped
 * the shell-standard way (close, escaped quote, reopen): the command is
 * pasted verbatim, and double quotes would leave `$`, backticks and `\`
 * live in the vault path.
 */
function shellSingleQuoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function trackedMessage(vault: string, tracked: ReadonlyArray<string>): string {
  // ONE complete, location-independent command: `rm -r` on the store
  // directory covers every tracked path (a real store tracks
  // brain.sqlite with -wal and -shm, audit shards and ledgers - far past
  // any per-path cap), and `-C <vault>` makes it runnable from any
  // directory, a parent repository's root included - vault-relative
  // pathspecs fatal there. Single-quoted, so the paste is inert. The
  // tracked paths below are EVIDENCE ONLY: quoted for readability, capped
  // with the remainder counted, never hidden.
  const command = `git -C ${shellSingleQuoted(resolve(vault))} rm -r --cached -- ${DERIVED_STORE_DIR}`;
  const evidence = tracked.slice(0, NAMED_PATH_LIMIT).map((p) => `"${p}"`);
  const remainder = tracked.length - evidence.length;
  return (
    `${tracked.length} path(s) under ${DERIVED_STORE_DIR}/ are tracked by git: derived runtime ` +
    "state (search database, checkpoints, ledgers, locks, secrets ciphertext) is in history and " +
    `every commit carries its churn. Untrack with ${command} (runnable from any directory)` +
    `${evidence.length > 0 ? `; the tracked paths: ${evidence.join(", ")}` : ""}` +
    `${remainder > 0 ? `, and ${remainder} more` : ""}; add the exact line ` +
    `${GITIGNORE_GUARD_IGNORE_LINE} to .gitignore at the vault root (o2b brain init seeds it ` +
    "idempotently); this check never edits anything"
  );
}

function unignoredMessage(): string {
  return (
    `the derived store ${DERIVED_STORE_DIR}/ is present but not git-ignored: the next ` +
    `\`git add -A\` commits the search database, checkpoints, ledgers and secrets ciphertext. ` +
    `Add the exact line ${GITIGNORE_GUARD_IGNORE_LINE} to .gitignore at the vault root ` +
    "(o2b brain init seeds it idempotently)"
  );
}

/** The git tracked-state row: fail-soft, read-only, silent when it cannot know. */
export const gitTrackedStateCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    const state = probeDerivedStoreGitState(ctx.vault, ctx.host);
    if (state === null) return;

    // Tracking dominates: an ignore line beside tracked paths changes
    // nothing about the history already committed.
    if (state.tracked.length > 0) {
      out.issues.push({
        severity: "error",
        code: GIT_TRACKED_DERIVED_STATE_CODE,
        path: ctx.vault,
        message: trackedMessage(ctx.vault, state.tracked),
      } satisfies DoctorIssue);
      return;
    }
    if (!state.ignored) {
      out.issues.push({
        severity: "warning",
        code: GIT_TRACKED_DERIVED_STATE_CODE,
        path: ctx.vault,
        message: unignoredMessage(),
      } satisfies DoctorIssue);
    }
  },
};
