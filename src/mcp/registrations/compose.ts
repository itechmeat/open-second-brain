/**
 * Composition of the MCP tool table from per-owner registrations.
 *
 * Each planned module that contributes tools has one file under this
 * directory. A file registers each of its tools by name (`tool`), with
 * the array that holds the definition (`from`; absent for the inline
 * definitions `tools.ts` passes in at assembly) or a factory (`build`),
 * and its original position in the complete unfiltered table. The same
 * registration carries the tool's membership: the Brain subset, the
 * always-loaded writer set with its own position, and the windows of the
 * named profiles with the tool's position among each window's additions
 * after the writer set. Positions decide every order, so the order in
 * which owners are listed or loaded never does. It also states what a host
 * is told about the tool beyond its `kind`: whether a writing tool
 * replaces or only adds (`replaces`), and whether the tool can start a
 * program outside the product (`startsPrograms`). The composition puts
 * both on the definition it hands out.
 */

import type { ToolDefinition } from "../tool-contract.ts";

/** Builds a tool over the finished table it is part of. */
export type ToolFactory = (table: () => ReadonlyArray<ToolDefinition>) => ToolDefinition;

/** One tool an owner contributes. */
export interface ToolRegistration {
  /** The tool's name; the definition found in `from` must carry it. */
  readonly tool: string;
  /** The original zero-based position in the complete unfiltered table. */
  readonly position: number;
  /** The array that holds the definition; absent for an inline definition. */
  readonly from?: ReadonlyArray<ToolDefinition>;
  /** A factory that builds the definition once per table, instead of `from`. */
  readonly build?: ToolFactory;
  /**
   * Every writing tool states it and no reading one does: `true` when any
   * form of the tool can delete or replace content the product does not keep
   * readable, and in doubt; `false` when it only adds. A view, an index, a
   * cache or a snapshot of the same day that the product derives itself is
   * no such content.
   */
  readonly replaces?: boolean;
  /** The tool can start a program outside the product (`ToolDefinition.startsPrograms`). */
  readonly startsPrograms?: true;
  /** A member of `BRAIN_TOOLS`. */
  readonly brain?: true;
  /** The position in the always-loaded writer set; absent outside it. */
  readonly writer?: number;
  /** The position among the additions of each named window the tool joins. */
  readonly windows?: Readonly<Record<string, number>>;
}

/** A registration in table order, with its definition or its factory. */
export interface ComposedTool {
  readonly registration: ToolRegistration;
  readonly definition: ToolDefinition | null;
}

function isPosition(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/** Records `tool` at `position` of one sequence, refusing a tie. */
function place(
  seen: Map<number, string>,
  tool: string,
  position: number,
  where: (position: number) => string,
): void {
  const other = seen.get(position);
  if (other !== undefined)
    throw new Error(`tools "${other}" and "${tool}" share ${where(position)}`);
  seen.set(position, tool);
}

/**
 * Checks every registration and returns them in table order.
 *
 * Throws, naming the tool and the sequence and position, on a name
 * registered twice, a position that is not a nonnegative integer, a tie
 * within the table, the writer set or one window, a writer that also
 * joins a window (every window starts with the writer set), a factory
 * that also names an array, and a built tool in the writer set.
 */
function ordered(registrations: ReadonlyArray<ToolRegistration>): ToolRegistration[] {
  const names = new Set<string>();
  const table = new Map<number, string>();
  const writers = new Map<number, string>();
  const windows = new Map<string, Map<number, string>>();
  for (const registration of registrations) {
    const { tool, position, writer, build } = registration;
    if (names.has(tool)) throw new Error(`tool "${tool}" is registered twice`);
    names.add(tool);
    if (!isPosition(position)) {
      throw new Error(`tool "${tool}" has an invalid table position ${String(position)}`);
    }
    place(table, tool, position, (at) => `table position ${at}`);
    if (build !== undefined && registration.from !== undefined) {
      throw new Error(`tool "${tool}" names both an array and a factory`);
    }
    if (writer !== undefined) {
      if (!isPosition(writer)) {
        throw new Error(`tool "${tool}" has an invalid writer position ${String(writer)}`);
      }
      if (build !== undefined) throw new Error(`the built tool "${tool}" cannot be a writer`);
      place(writers, tool, writer, (at) => `writer position ${at}`);
    }
    for (const [window, at] of Object.entries(registration.windows ?? {})) {
      if (!isPosition(at)) {
        throw new Error(
          `tool "${tool}" has an invalid position ${String(at)} in window "${window}"`,
        );
      }
      if (writer !== undefined) {
        throw new Error(`tool "${tool}" is in the writer set and again in window "${window}"`);
      }
      const seen = windows.get(window) ?? new Map<number, string>();
      place(seen, tool, at, (where) => `position ${where} in window "${window}"`);
      windows.set(window, seen);
    }
  }
  return registrations.toSorted((a, b) => a.position - b.position);
}

/**
 * `definition` with what its registration states for the host, itself when
 * that is nothing. Throws, naming the tool, on a writing tool that does not
 * state `replaces` and on a reading one that does.
 */
function marked(registration: ToolRegistration, definition: ToolDefinition): ToolDefinition {
  const { tool, replaces, startsPrograms } = registration;
  const reads = definition.kind === "read";
  if (reads && replaces !== undefined) {
    throw new Error(`the reading tool "${tool}" states \`replaces\``);
  }
  if (!reads && replaces === undefined) {
    throw new Error(`the writing tool "${tool}" does not state \`replaces\``);
  }
  if (replaces === undefined && startsPrograms === undefined) return definition;
  return {
    ...definition,
    ...(replaces === undefined ? {} : { replaces }),
    ...(startsPrograms === undefined ? {} : { startsPrograms }),
  };
}

/** The one definition of `registration` in its array or in `inline`, marked. */
function definitionOf(
  registration: ToolRegistration,
  inline: ReadonlyArray<ToolDefinition>,
): ToolDefinition {
  const pool = registration.from ?? inline;
  const matches = pool.filter((definition) => definition.name === registration.tool);
  if (matches.length === 0) throw new Error(`no definition of tool "${registration.tool}"`);
  if (matches.length > 1) {
    throw new Error(`${matches.length} definitions of tool "${registration.tool}"`);
  }
  return marked(registration, matches[0]!);
}

/** Every registration in table order with its resolved definition. */
export function composeTools(
  registrations: ReadonlyArray<ToolRegistration>,
  inline: ReadonlyArray<ToolDefinition>,
): ComposedTool[] {
  return ordered(registrations).map((registration) => ({
    registration,
    definition: registration.build === undefined ? definitionOf(registration, inline) : null,
  }));
}

/**
 * The complete table. Each factory runs once and its getter answers the
 * finished table, the built tool included.
 */
export function instantiateTable(entries: ReadonlyArray<ComposedTool>): ToolDefinition[] {
  const table: ToolDefinition[] = [];
  for (const { registration, definition } of entries) {
    if (definition !== null) {
      table.push(definition);
      continue;
    }
    const built = registration.build!(() => table);
    if (built.name !== registration.tool) {
      throw new Error(`the factory of tool "${registration.tool}" built "${built.name}"`);
    }
    table.push(marked(registration, built));
  }
  return table;
}

/** The writer set's definitions in table order; no factory runs. */
export function writerTools(entries: ReadonlyArray<ComposedTool>): ToolDefinition[] {
  return entries
    .filter((entry) => entry.registration.writer !== undefined && entry.definition !== null)
    .map((entry) => entry.definition!);
}

/** The names of the writer set in its own order. */
export function writerSet(registrations: ReadonlyArray<ToolRegistration>): string[] {
  return ordered(registrations)
    .filter((registration) => registration.writer !== undefined)
    .toSorted((a, b) => a.writer! - b.writer!)
    .map((registration) => registration.tool);
}

/** The names a window adds after the writer set, in the window's order. */
export function windowTools(
  registrations: ReadonlyArray<ToolRegistration>,
  window: string,
): string[] {
  return ordered(registrations)
    .filter((registration) => Object.hasOwn(registration.windows ?? {}, window))
    .toSorted((a, b) => a.windows![window]! - b.windows![window]!)
    .map((registration) => registration.tool);
}

/** The Brain subset's definitions in table order. */
export function brainTools(registrations: ReadonlyArray<ToolRegistration>): ToolDefinition[] {
  return ordered(registrations)
    .filter((registration) => registration.brain === true)
    .map((registration) => definitionOf(registration, []));
}
