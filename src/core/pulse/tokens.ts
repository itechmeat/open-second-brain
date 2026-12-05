/**
 * Tokens of the pulse board (design D1; spec `pulse-board` "An item is
 * named by a token", "Numbers on one device are allocated under a lock").
 *
 * A token is a project's letters followed by a decimal number (`osb4`);
 * outside projects the letters are `q` (`q3`). The number is a counter
 * per project: a raise takes the largest number the fold holds for the
 * project, over every raise claim (open, closed, withdrawn and archived
 * items alike), plus one. The caller holds the board's write lock while
 * it decides and appends, so two processes of one machine never take one
 * number. Numbers are never reused, never reset, and carry no machine.
 *
 * A project's first raise also mints its project record: an id, and the
 * letters {@link proposeLetters} proposes from its name with every set
 * another project holds or held taken.
 */

import { PULSE_OUTSIDE_ID, PULSE_OUTSIDE_LETTERS } from "./constants.ts";
import type { PulseFold } from "./fold.ts";
import type { PulseProject } from "./identity.ts";
import { proposeLetters, type ProjectRecordBody } from "./projects.ts";

/** The token of number `n` under `letters`. */
export function formatToken(letters: string, n: number): string {
  return `${letters}${n}`;
}

/**
 * The tokens a change text may not hold (change pulse-spoken-text; spec
 * `pulse-board` "A change text is written for the ear"): the token of
 * every item on the board now, as the page shows it. The number of an
 * item 2.2.0 raised holds no letter, reads as a number and is none of
 * them; so is the token of an item that left the board.
 */
export function boardTokens(view: PulseFold): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const item of view.items.values())
    if (!item.archived && /[a-z]/i.test(item.number)) tokens.add(item.number);
  return tokens;
}

/** What a raise of a project takes: its project as {@link projectIdOf} gives it, and the token. */
export interface TokenTake extends ProjectTake {
  readonly n: number;
  readonly token: string;
}

/**
 * The token of the next raise of `project` on the board `view` folds,
 * minting the project's record (its id from `mint`) when it has none.
 */
export function nextToken(view: PulseFold, project: PulseProject, mint: () => string): TokenTake {
  const found = projectIdOf(view, project, mint);
  const n = (view.tokenMax.get(found.projectId) ?? 0) + 1;
  return { ...found, n, token: formatToken(found.letters, n) };
}

/** The id a record names `project` by, its letters, and its record when it has none yet. */
export interface ProjectTake {
  /** The canonical id, or `outside`; a fresh id when the project has no record yet. */
  readonly projectId: string;
  readonly letters: string;
  /** The project record to append before any record that names the id; `null` when one exists. */
  readonly project: ProjectRecordBody | null;
}

/**
 * The id of `project` on the board `view` folds, minting its record (its
 * id from `mint`, its letters from {@link proposeLetters}) when it has
 * none: outside projects is the fixed id `outside` with the letters `q`.
 */
export function projectIdOf(
  view: PulseFold,
  project: PulseProject,
  mint: () => string,
): ProjectTake {
  if (project === "outside") {
    return { projectId: PULSE_OUTSIDE_ID, letters: PULSE_OUTSIDE_LETTERS, project: null };
  }
  const known = view.projects.get(project.key);
  if (known !== undefined) return { projectId: known.id, letters: known.letters, project: null };
  // Every set of letters a project holds or held is reserved to it (design D3).
  const held = [...view.projects.values()].flatMap((p) => [p.letters, ...p.former]);
  const letters = proposeLetters(project.name, held);
  const id = mint();
  return {
    projectId: id,
    letters,
    project: { key: project.key, id, name: project.name, origin: project.origin, letters },
  };
}
