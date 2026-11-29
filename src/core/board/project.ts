/**
 * Project keys of the board (change task-board, design D4 "Project
 * identity", Context 15).
 *
 * A project is a project key: the `scopedRuleKey` of a name, the rule a
 * linked directory is keyed by, never a folder path or a text as a caller
 * typed it. The board keys projects with `scopedRuleKey` itself and
 * imports nothing about topic scopes (Context 22), so a later change of
 * the topic scope rules does not reach it.
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import { BOARD_PROJECT_NAME_MAX_CHARS } from "./constants.ts";

/**
 * The key of an explicit project name: `null` when the name is not one
 * line of at most {@link BOARD_PROJECT_NAME_MAX_CHARS} characters or keys
 * to nothing (only punctuation). The empty name, the explicit "no
 * project", is handled by the callers; here it keys to nothing.
 */
export function boardProjectKey(name: string): string | null {
  if (/[\r\n\u2028\u2029]/u.test(name)) return null;
  if ([...name].length > BOARD_PROJECT_NAME_MAX_CHARS) return null;
  return scopedRuleKey(name);
}

/**
 * Whether two project keys name the same project: the only project
 * comparison of the board. Two absent projects are equal.
 */
export function sameProject(a: string | null, b: string | null): boolean {
  return (a ?? null) === (b ?? null);
}
