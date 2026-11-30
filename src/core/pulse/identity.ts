/**
 * Where a board record comes from (design D4; spec `pulse-board` "A
 * session's group is its project, with no setup", "One key rule names
 * every group", "The server stamps where an item comes from").
 *
 * The group of a caller is resolved from its working directory, the first
 * step that gives a key:
 *
 *  1. the linked project: the folder holding the nearest pointer that
 *     names the serving vault (`resolveProjectScope`);
 *  2. the repository: the name of its root folder, the main repository's
 *     for a linked worktree, found by reading files (`repositoryRootName`);
 *  3. the folder: the name of the working directory.
 *
 * Steps 2 and 3 are keyed by `scopedRuleKey`, which already keys step 1,
 * so a linked project and an unlinked repository or folder of one name
 * are one group. No key at all is no group.
 */

import { basename, resolve } from "node:path";

import { writerSessionKey } from "../agent-context/session-identity.ts";
import { repositoryRootName } from "../brain/git/repo-root.ts";
import { resolveProjectScope } from "../brain/scope-identity.ts";
import { scopedRuleKey } from "../brain/scoped-rule-key.ts";

/** The group key of a caller in `dir` serving `vault`, or `null` for no group. */
export function pulseGroupOf(dir: string | null, vault: string | null): string | null {
  if (dir === null || dir.trim() === "") return null;
  if (vault !== null) {
    const linked = resolveProjectScope(dir, vault);
    if (linked !== null) return linked;
  }
  const repository = repositoryRootName(dir);
  const fromRepository = repository === null ? null : scopedRuleKey(repository);
  if (fromRepository !== null) return fromRepository;
  return scopedRuleKey(basename(resolve(dir)));
}

/**
 * The session stamp of a local caller: the session its host names in the
 * environment (`writerSessionKey`), or `null` when none.
 */
export function pulseSessionOf(
  env: Readonly<Record<string, string | undefined>>,
  harness: string | null,
): string | null {
  return writerSessionKey({ env, harness });
}
