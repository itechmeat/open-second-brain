/**
 * `o2b search properties` and `o2b search comments`: which frontmatter keys
 * and values a search can filter by, and which notes carry an HTML comment.
 * Both read the notes of the index and write nothing.
 */

import { CliError, parseFlags, type FlagsSchema } from "../../argparse.ts";
import {
  flagBoolean,
  flagString,
  flagStrings,
  isIntegerWithin,
  resolveConfig,
  terminalLine,
  VAULT_FLAGS,
  type SearchVerbFlags,
} from "../helpers.ts";
import { CLI_TRANSPORT_REACH } from "../../transport-reach.ts";

/** The flags both listings take: whose view of the notes, and which part of the list. */
export const LIST_FLAGS: FlagsSchema = Object.freeze({
  ...VAULT_FLAGS,
  visibility: { type: "string-array" },
  "agent-scope": { type: "string", blank: true },
  "session-scope": { type: "string" },
  "project-scope": { type: "string" },
  limit: { type: "string" },
  cursor: { type: "string" },
  json: { type: "boolean" },
});

export async function cmdSearchProperties(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    ...LIST_FLAGS,
    key: { type: "string" },
    "min-count": { type: "string" },
  });
  refusePositional(positional);
  const key = flagString(flags, "key");
  const minCount = wholeNumber(flags, "min-count", 1);
  const input = listInput(flags);
  const cfg = await resolveConfig(flags);
  const { listProperties } = await annotations();
  const listing = await listProperties(cfg, {
    ...input,
    ...(key !== undefined ? { key } : {}),
    ...(minCount !== undefined ? { minCount } : {}),
  });
  if (flagBoolean(flags, "json")) {
    return printJson({
      properties: listing.properties.map((p) => ({
        key: p.key,
        pages: p.pages,
        types: p.types,
        values: p.values,
        more_values: p.moreValues,
      })),
      total: listing.total,
      next_cursor: cursorText(listing.nextOffset),
    });
  }
  const lines = listing.properties.flatMap((p) => [
    `${terminalLine(p.key)}${p.types.length === 0 ? "" : ` (${p.types.join(", ")})`}, pages: ${p.pages}`,
    ...p.values.map((v) => `  ${v.count}  ${terminalLine(v.value)}`),
    ...(key === undefined && p.moreValues > 0
      ? [
          `  values not shown: ${p.moreValues} (--key ${terminalLine(p.key)}` +
            `${minCount === undefined ? "" : " without --min-count"})`,
        ]
      : []),
  ]);
  return printLines(lines, "no properties", listing.nextOffset);
}

export async function cmdSearchComments(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, { ...LIST_FLAGS, text: { type: "string" } });
  refusePositional(positional);
  const text = flagString(flags, "text");
  const input = listInput(flags);
  const cfg = await resolveConfig(flags);
  const { listComments } = await annotations();
  const listing = await listComments(cfg, { ...input, ...(text !== undefined ? { text } : {}) });
  if (flagBoolean(flags, "json")) {
    return printJson({
      comments: listing.comments,
      total: listing.total,
      next_cursor: cursorText(listing.nextOffset),
    });
  }
  return printLines(
    listing.comments.map((c) => `${terminalLine(c.path)}:${c.line}: ${terminalLine(c.text)}`),
    "no comments",
    listing.nextOffset,
  );
}

async function annotations() {
  return (await import("../../../core/search/index.ts")).openSearch().annotations();
}

function listInput(flags: SearchVerbFlags) {
  const visibility = flagStrings(flags, "visibility");
  const agentScope = flagString(flags, "agent-scope");
  const session = flagString(flags, "session-scope");
  const project = flagString(flags, "project-scope");
  const limit = wholeNumber(flags, "limit", 1);
  const offset = wholeNumber(flags, "cursor", 0);
  return {
    transportReach: CLI_TRANSPORT_REACH,
    ...(visibility.length > 0 ? { visibility } : {}),
    ...(agentScope !== undefined ? { agentScope } : {}),
    ...(session !== undefined || project !== undefined
      ? {
          scope: {
            ...(session !== undefined ? { session } : {}),
            ...(project !== undefined ? { project } : {}),
          },
        }
      : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {}),
  };
}

/** A flag that takes digits only, refused by its name otherwise. */
function wholeNumber(flags: SearchVerbFlags, name: string, min: 0 | 1): number | undefined {
  const raw = flagString(flags, name);
  if (raw === undefined) return undefined;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!isIntegerWithin(value, { min, max: Number.MAX_SAFE_INTEGER })) {
    throw new CliError(
      `--${name} must be ${min === 1 ? "a positive whole number" : "a whole number, 0 or more"}`,
    );
  }
  return value;
}

function refusePositional(positional: ReadonlyArray<string>): void {
  if (positional.length > 0) throw new CliError(`unexpected argument: ${positional[0]}`);
}

function cursorText(offset: number | null): string | null {
  return offset === null ? null : String(offset);
}

function printJson(answer: Readonly<Record<string, unknown>>): number {
  process.stdout.write(JSON.stringify(answer) + "\n");
  return 0;
}

function printLines(lines: ReadonlyArray<string>, none: string, next: number | null): number {
  const more = next === null ? [] : [`more: the same command with --cursor ${next}`];
  process.stdout.write([...(lines.length > 0 ? lines : [none]), ...more].join("\n") + "\n");
  return 0;
}
