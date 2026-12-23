/**
 * The two steps an automatic pass of the human view takes from its caller,
 * bound to this process: the import of what machines on an earlier release
 * still wrote, and the collection after it. The entry that starts the pass
 * loads the import before the pass begins, which is synchronous.
 */

import { requireMembers } from "../paths/index.ts";
import { collectBetweenSteps } from "../runtime/collect-garbage.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";
import { processFacts } from "../runtime/process-identity.ts";
import type { PreferenceBodies, StoreMigrationGroupsOf } from "../store-migration/index.ts";
import type { ViewPassSteps } from "../view/index.ts";

/** The import of late legacy writes and what it takes of the rules module, as an entry loads them. */
export interface TransitionImport extends StoreMigrationGroupsOf<"transition"> {
  readonly preferenceText: PreferenceBodies;
}

/** The steps of a pass around `given`; a member it lacks is refused by name here, before the pass. */
export function viewPassSteps(given: TransitionImport): ViewPassSteps {
  requireMembers(given, ["runAutoTransition"], "the steps of a view pass");
  const { preferenceText, runAutoTransition } = given;
  requireMembers(
    preferenceText,
    ["preferencePageBody", "withPreferenceProse"],
    "the steps of a view pass",
  );
  return {
    importLateWrites: (input) =>
      runAutoTransition({
        ...input,
        at: { dirs: processDirsEnv(), ...processFacts() },
        preferenceText,
      }),
    collectGarbage: collectBetweenSteps,
  };
}
