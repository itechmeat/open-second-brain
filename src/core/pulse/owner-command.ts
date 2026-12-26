/**
 * Exact owner commands carried by pulse board refusals and reads by
 * tokens (change pulse-notices, design D10.2 points 2 and 3).
 *
 * Whenever a board change is the owner's alone, the refusal carries the
 * exact command to type in `owner_command` and at the end of `message`,
 * and a read by tokens of another project's live item carries the `move`
 * command beside the item so an agent can hand it to the owner without
 * guessing. Each carries the owner's statement, so the line works where the
 * owner types it: at a terminal, and behind a host's own shell prefix, which
 * gives a command no terminal.
 */

import { OWNER_STATEMENT_FLAG } from "../store/constants.ts";
import { PULSE_OUTSIDE_GROUP, PULSE_OUTSIDE_LETTERS } from "./constants.ts";
import type { PulseFold } from "./fold.ts";
import { pulseNameRefusal } from "./name-rule.ts";

/**
 * Whether `value` is a plain word a POSIX shell needs no quoting for: one
 * run of letters, digits and a few punctuation marks that does not start
 * with `-` (so it can never be read as an option).
 */
export const isShellPlainWord = (value: string): boolean =>
  /^[A-Za-z0-9_.:=@%+,/-]+$/.test(value) && !value.startsWith("-");

/**
 * `value` as one argument of a POSIX shell command line: a plain word
 * ({@link isShellPlainWord}) stands as it is, anything else is wrapped in
 * single quotes with a single quote inside written as `'\''`, so no
 * `$()`, backtick or `$VAR` in it is ever read by the shell.
 */
export function shellArg(value: string): string {
  if (isShellPlainWord(value)) return value;
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * The target letters of the caller's project as `o2b brain pulse move`
 * accepts them: `q` for Outside projects, the project's current letters
 * when the project exists on the board, else `null`.
 */
export function callerProjectLetters(view: PulseFold, group: string | null): string | null {
  if (group === null) return null;
  if (group === PULSE_OUTSIDE_GROUP) return PULSE_OUTSIDE_LETTERS;
  return view.projects.get(group)?.letters ?? null;
}

/** The owner's command to end a notice from a terminal. */
export const ownerDoneCommand = (token: string): string =>
  `o2b brain pulse done ${token} ${OWNER_STATEMENT_FLAG}`;

/** The owner's command to move one item into the project of `letters`. */
export const ownerMoveCommand = (token: string, letters: string): string =>
  `o2b brain pulse move ${token} ${letters} ${OWNER_STATEMENT_FLAG}`;

/** The owner's command to adopt a 2.2.0 group key. */
export const ownerAdoptCommand = (key: string): string =>
  `o2b brain pulse adopt ${key} <project> ${OWNER_STATEMENT_FLAG}`;

/**
 * The owner's command to set a project's display name, or `null` when
 * `name` breaks the rule the name verb itself applies ({@link pulseNameRefusal}:
 * the rule of a display name, and a private region a shared board must
 * never hold). The name always stands in single quotes, even when it
 * would be a plain word: an unquoted `=word` is expanded by zsh and a
 * leading `~` by every POSIX shell, so quoting is the rule, not the
 * exception. `--` stands before the name so a leading `-` is never read
 * as an option, and the owner's statement before it: after it every word is
 * the name.
 */
export const ownerNameCommand = (project: string, name: string): string | null =>
  pulseNameRefusal(name) !== null
    ? null
    : `o2b brain pulse name ${project} ${OWNER_STATEMENT_FLAG} -- '${name.replaceAll("'", "'\\''")}'`;

/** The owner's command to clear a project's display name. */
export const ownerClearNameCommand = (project: string): string =>
  `o2b brain pulse name ${project} --clear ${OWNER_STATEMENT_FLAG}`;

/** The owner's command to rename a project's letters. */
export const ownerRenameCommand = (from: string, letters: string): string =>
  `o2b brain pulse rename ${from} ${letters} ${OWNER_STATEMENT_FLAG}`;

/**
 * Message and optional `owner_command` for an `other-project` refusal
 * (design D10.2 point 2): keeps the `!` reply rule and adds the `move`
 * command when the caller's project exists on the board and the item is
 * not archived. `insist` (default `true`) says whether the `!` reply can
 * insist: a `replaces` entry has no insistence path, so its refusal says
 * the sentence without it and keeps the `move` command.
 */
export function otherProjectRefusal(
  token: string,
  itemProject: string,
  callerLetters: string | null,
  archived = false,
  insist = true,
): { readonly message: string; readonly owner_command?: string } {
  const base = insist
    ? `item ${token} belongs to project ${itemProject} (the owner may insist with =${token} !).`
    : `item ${token} belongs to project ${itemProject}.`;
  if (callerLetters === null || archived) return { message: base };
  const owner_command = ownerMoveCommand(token, callerLetters);
  return {
    message: `${base} If the item belongs to this project, the owner moves it: ${owner_command}`,
    owner_command,
  };
}
