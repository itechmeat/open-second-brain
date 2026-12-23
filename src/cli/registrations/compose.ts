/**
 * Composition of the command manifest from per-owner registrations.
 *
 * Each planned module that contributes commands has one file under this
 * directory. A file lists its commands as registrations: the full path of
 * the parent (`""` for the root, `"brain"`, `"brain topic"`), the
 * original zero-based position among the parent's children, and the
 * node. A node that holds its own children is an intact subtree and keeps
 * them in their written order; a node without children may receive
 * children from registrations that name its path. Positions decide the
 * order of siblings, so the order in which owners are listed or loaded
 * never does, and no position reaches the composed tree.
 */

export interface CliFlagManifest {
  readonly name: string;
  readonly type: "boolean" | "string" | "string-array";
  readonly inherited?: boolean;
}

export interface CliCommandManifest {
  readonly name: string;
  readonly summary: string;
  readonly flags?: ReadonlyArray<CliFlagManifest>;
  readonly commands?: ReadonlyArray<CliCommandManifest>;
  /**
   * Set on a command with subcommands that also runs by itself, with no
   * subcommand (`o2b mcp`, `o2b dream queue`, `o2b search <query>`). A
   * command with subcommands and no `runnable` is a namespace: run bare,
   * it answers with its usage. `tests/cli/manifest-runnable.test.ts` runs
   * every such command bare and holds this field to what it does.
   */
  readonly runnable?: true;
}

export interface CliRootManifest {
  readonly command: "o2b";
  readonly flags: ReadonlyArray<CliFlagManifest>;
  readonly commands: ReadonlyArray<CliCommandManifest>;
}

/** One command an owner contributes at one place of the tree. */
export interface CliRegistration {
  /** The full path of the parent, words separated by one space; `""` is the root. */
  readonly parent: string;
  /** The original zero-based position among the parent's children. */
  readonly position: number;
  readonly node: CliCommandManifest;
}

export const INHERITED_JSON_FLAG: CliFlagManifest = Object.freeze({
  name: "json",
  type: "boolean",
  inherited: true,
});

/**
 * The root synonym for `o2b version`. It is declared beside the inherited
 * flag and not only handled in `main.ts` because the completion scripts
 * and `o2b help --json` are built from the manifest: a flag the manifest
 * never heard of is a flag no shell offers. It lies in this import-free
 * file and not in `command-manifest.ts`, so the version forms read it
 * without loading the registrations of every module.
 */
export const ROOT_VERSION_FLAG: CliFlagManifest = Object.freeze({
  name: "version",
  type: "boolean",
});

export function command(
  name: string,
  summary: string,
  flags: ReadonlyArray<CliFlagManifest> = [],
  commands: ReadonlyArray<CliCommandManifest> = [],
): CliCommandManifest {
  return Object.freeze({
    name,
    summary,
    ...(flags.length > 0 ? { flags } : {}),
    ...(commands.length > 0 ? { commands } : {}),
  });
}

/** A command with subcommands that also runs by itself (see `runnable`). */
export function runnable(
  name: string,
  summary: string,
  flags: ReadonlyArray<CliFlagManifest> = [],
  commands: ReadonlyArray<CliCommandManifest> = [],
): CliCommandManifest {
  return Object.freeze({ ...command(name, summary, flags, commands), runnable: true as const });
}

export function flag(name: string, type: CliFlagManifest["type"]): CliFlagManifest {
  return Object.freeze({ name, type });
}

function childPath(parent: string, name: string): string {
  return parent === "" ? name : `${parent} ${name}`;
}

function describeParent(parent: string): string {
  return parent === "" ? "the root" : `"${parent}"`;
}

/** The paths of `node` and of every child it holds itself. */
function collectPaths(parent: string, node: CliCommandManifest, into: string[]): void {
  if (node.name === "")
    throw new Error(`a command under ${describeParent(parent)} has an empty name`);
  const path = childPath(parent, node.name);
  into.push(path);
  for (const child of node.commands ?? []) collectPaths(path, child, into);
}

/** `node` with `commands` as its children, its own fields in manifest order. */
function withChildren(
  node: CliCommandManifest,
  commands: ReadonlyArray<CliCommandManifest>,
): CliCommandManifest {
  return Object.freeze({
    name: node.name,
    summary: node.summary,
    ...(node.flags !== undefined ? { flags: node.flags } : {}),
    ...(commands.length > 0 ? { commands } : {}),
    ...(node.runnable === true ? { runnable: true as const } : {}),
  });
}

/**
 * The root's children, composed from every registration.
 *
 * Throws, naming the path or the parent and the position, on an empty
 * command name, a position
 * that is not a nonnegative integer, two registrations at one position of
 * one parent, a full path registered twice, a parent no registration
 * provides, or a node that holds children and also receives some.
 */
export function composeCommands(
  registrations: ReadonlyArray<CliRegistration>,
): CliCommandManifest[] {
  const byParent = new Map<string, CliRegistration[]>();
  const seenPaths = new Set<string>();
  for (const registration of registrations) {
    const { parent, position, node } = registration;
    if (!Number.isInteger(position) || position < 0) {
      throw new Error(
        `command registration "${childPath(parent, node.name)}" has an invalid position ${String(position)}`,
      );
    }
    const paths: string[] = [];
    collectPaths(parent, node, paths);
    for (const path of paths) {
      if (seenPaths.has(path)) throw new Error(`command "${path}" is registered twice`);
      seenPaths.add(path);
    }
    const siblings = byParent.get(parent) ?? [];
    const tied = siblings.find((other) => other.position === position);
    if (tied !== undefined) {
      throw new Error(
        `commands "${childPath(parent, tied.node.name)}" and "${childPath(parent, node.name)}" ` +
          `share position ${position} under ${describeParent(parent)}`,
      );
    }
    siblings.push(registration);
    byParent.set(parent, siblings);
  }
  const used = new Set<string>();
  const build = (parent: string): CliCommandManifest[] => {
    used.add(parent);
    const siblings = (byParent.get(parent) ?? []).toSorted((a, b) => a.position - b.position);
    return siblings.map(({ node }) => {
      const path = childPath(parent, node.name);
      if (!byParent.has(path)) return node;
      if (node.commands !== undefined) {
        throw new Error(`command "${path}" holds its own children and also receives children`);
      }
      return withChildren(node, build(path));
    });
  };
  const commands = build("");
  for (const parent of byParent.keys()) {
    if (!used.has(parent)) {
      throw new Error(`no registration provides the parent "${parent}"`);
    }
  }
  return commands;
}

export function addInheritedFlags(root: CliRootManifest): CliRootManifest {
  return {
    ...root,
    commands: root.commands.map((item) => addInheritedFlagsToCommand(item)),
  };
}

function addInheritedFlagsToCommand(commandSpec: CliCommandManifest): CliCommandManifest {
  const ownFlags = commandSpec.flags ?? [];
  const hasJson = ownFlags.some((item) => item.name === INHERITED_JSON_FLAG.name);
  return {
    ...commandSpec,
    flags: hasJson ? ownFlags : [...ownFlags, INHERITED_JSON_FLAG],
    ...(commandSpec.commands
      ? {
          commands: commandSpec.commands.map((item) => addInheritedFlagsToCommand(item)),
        }
      : {}),
  };
}
