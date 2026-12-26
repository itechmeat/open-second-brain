/** The search focus bound to a session, for the tests of what its end takes away. */
import { processDirsEnv, restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { openSearch } from "../../../../src/core/search/index.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";

const { normalizeSessionFocus, readSessionFocus, resolveSearchConfig, writeSessionFocus } =
  await openSearch().groups("config", "focus");

const configOf = ({ vault, configPath }: StoreEnv) =>
  resolveSearchConfig({
    configPath,
    vault,
    protectToOwner: restrictToOwner,
    searchOperations,
    platformDirsEnv: processDirsEnv(),
  });

export function bindFocus(env: StoreEnv, session: string): void {
  writeSessionFocus(configOf(env), normalizeSessionFocus({ query: "mine" }, Date.now()), session);
}

export const hasFocus = (env: StoreEnv, session: string): boolean =>
  readSessionFocus(configOf(env), Date.now(), session) !== null;
