/**
 * The command manifest of the `o2b` CLI.
 *
 * Each planned module registers its commands in its own file under
 * `./registrations/`, with each command's original position among its
 * siblings; `./registrations/compose.ts` builds the tree from them. This
 * file keeps the root, the exports every consumer imports, and the
 * queries over the composed tree.
 */

import {
  addInheritedFlags,
  composeCommands,
  INHERITED_JSON_FLAG,
  type CliCommandManifest,
  type CliFlagManifest,
  type CliRootManifest,
} from "./registrations/compose.ts";
import { COMMAND_OWNERS } from "./registrations/owners.ts";

export type {
  CliCommandManifest,
  CliFlagManifest,
  CliRootManifest,
} from "./registrations/compose.ts";
export { INHERITED_JSON_FLAG } from "./registrations/compose.ts";

/**
 * The root synonym for `o2b version`. It is declared here and not only
 * handled in `main.ts` because the completion scripts and `o2b help
 * --json` are built from this manifest: a flag the manifest never heard
 * of is a flag no shell offers.
 */
export const ROOT_VERSION_FLAG: CliFlagManifest = Object.freeze({
  name: "version",
  type: "boolean",
});

export const CLI_COMMAND_MANIFEST: CliRootManifest = Object.freeze({
  command: "o2b",
  flags: [INHERITED_JSON_FLAG, ROOT_VERSION_FLAG],
  commands: composeCommands(COMMAND_OWNERS.flat()),
});

export function manifestForJson(): CliRootManifest {
  return addInheritedFlags(CLI_COMMAND_MANIFEST);
}

export function commandNames(manifest: CliRootManifest = CLI_COMMAND_MANIFEST): string[] {
  return manifest.commands.map((item) => item.name);
}

export function nestedCommandNames(parent: string): string[] {
  const node = CLI_COMMAND_MANIFEST.commands.find((item) => item.name === parent);
  return node?.commands?.map((item) => item.name) ?? [];
}

/**
 * Every root command that models nested subcommands, paired with them.
 *
 * The completion renderer used to hand-list the three roots it knew about,
 * so a fourth that grew subcommands was offered by no shell and nothing
 * anywhere said so. Deriving the groups from the manifest is what makes
 * the completion surface follow the manifest rather than trail it.
 */
export function nestedCommandGroups(
  manifest: CliRootManifest = CLI_COMMAND_MANIFEST,
): Array<{ parent: string; children: string[] }> {
  // Every depth, not only the first. Shell completion keys off the word
  // immediately before the cursor, so a verb two levels down is reachable
  // by its own parent's name and needs no path context - which is what
  // makes a flat, recursively-collected map the right shape here.
  const byParent = new Map<string, string[]>();
  const visit = (items: ReadonlyArray<CliCommandManifest>): void => {
    for (const item of items) {
      const children = item.commands ?? [];
      if (children.length === 0) continue;
      const merged = byParent.get(item.name) ?? [];
      for (const child of children) {
        if (!merged.includes(child.name)) merged.push(child.name);
      }
      byParent.set(item.name, merged);
      visit(children);
    }
  };
  visit(manifest.commands);
  return [...byParent].map(([parent, children]) => ({ parent, children }));
}

/** One modelled subcommand, e.g. `nestedCommand("search", "query")`. */
export function nestedCommand(parent: string, child: string): CliCommandManifest | undefined {
  const node = CLI_COMMAND_MANIFEST.commands.find((item) => item.name === parent);
  return node?.commands?.find((item) => item.name === child);
}

export function allFlagNames(manifest: CliRootManifest = manifestForJson()): string[] {
  const names = new Set<string>();
  for (const flagSpec of manifest.flags) names.add(flagSpec.name);
  const visit = (items: ReadonlyArray<CliCommandManifest>): void => {
    for (const item of items) {
      for (const flagSpec of item.flags ?? []) names.add(flagSpec.name);
      if (item.commands) visit(item.commands);
    }
  };
  visit(manifest.commands);
  return [...names].toSorted();
}
