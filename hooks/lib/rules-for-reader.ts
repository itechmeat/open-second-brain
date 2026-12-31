/**
 * The rules one receiver of a start text gets (change lighter-faster-context,
 * design D13): the choice of `core/rules`, bound to the project of the working
 * folder and to who reads the text. The session start, the subagent carrier and
 * the brief about a counterparty take it from here.
 */

import { callerLinkConfigPaths, defaultConfigPath } from "../../src/core/config.ts";
import { projectKeyOf } from "../../src/core/brain/project-identity.ts";
import { openRules } from "../../src/core/rules/index.ts";
import type { RuleReader, RuleReceiver } from "../../src/core/rules/index.ts";
import type { AssembleOptions } from "./active-context.ts";

export interface RulesForReader {
  readonly chooseRules: NonNullable<AssembleOptions["chooseRules"]>;
  /** The rules among `ids` this receiver does not get. */
  readonly leftOut: (ids: ReadonlyArray<string>) => ReadonlySet<string>;
  /** What a kept copy of the chosen text is bound to (`delivery/inject-failopen.ts`). */
  readonly copy: RuleReader & { readonly choiceVersion: number };
}

export async function rulesForReader(
  vault: string,
  workspaceDir: string,
  receiver: RuleReceiver,
): Promise<RulesForReader> {
  const { chooseDigestRules, rulesLeftOut, RULE_CHOICE_VERSION } =
    await openRules().groups("choice");
  const reader: RuleReader = { project: projectOf(workspaceDir, vault), receiver };
  return {
    chooseRules: (bodies) => chooseDigestRules(bodies, reader, defaultConfigPath()),
    leftOut: (ids) => rulesLeftOut(ids, reader, defaultConfigPath()),
    copy: { ...reader, choiceVersion: RULE_CHOICE_VERSION },
  };
}

/** The key of the folder's project; `undefined`, not known, when it cannot be asked for. */
function projectOf(workspaceDir: string, vault: string): string | null | undefined {
  try {
    return projectKeyOf(workspaceDir, vault, { configPaths: callerLinkConfigPaths() });
  } catch {
    return undefined;
  }
}
