/**
 * Brain note-authoring surface: `brain_create_note`.
 *
 * Distinct from `brain_note` (which appends one narrative line to the
 * daily log), this tool writes an actual vault note file - path,
 * frontmatter, and body - through the shared `createNote` primitive.
 * The primitive enforces the vault-scope, path-traversal, Brain-root,
 * write-binding, and no-clobber guards; this handler only coerces
 * arguments and maps the typed `CreateNoteError` onto an MCPError.
 *
 * That mapping splits on WHOSE fault the refusal is, not on which error
 * class arrived: a caller-input fault is an INVALID_PARAMS the caller can
 * act on, while a vault whose own config does not load is an
 * INTERNAL_ERROR, because no argument would have succeeded. Both carry
 * the typed `code`, and both carry the advisory registry spelling of that
 * code plus its next command when one is registered - see
 * {@link advisoryFields}.
 *
 * This module also hosts {@link noteWriteResult}, the ONE write-result
 * envelope all four note-write tools return through - the three here plus
 * `brain_write_batch`, which already imports this module's argument
 * parser and error mapper. It attaches the write-time page lint
 * (`core/brain/page-lint.ts`) as an additive key that is absent entirely
 * when the pages the call committed are clean.
 */

import type { FrontmatterCache } from "../../core/brain/artifact-ref-view.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { CREATE_NOTE_IF_EXISTS, CreateNoteError, ReadNoteError } from "../../core/paths/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { storedMemoryPageText } from "../../core/sources/provenance/reach-read.ts";
import { coerceStr, coerceStringOptional } from "../coerce.ts";
import { MCPError } from "../protocol.ts";
import { policyGroups } from "../rule-claims-operations.ts";
import type { ServerContext, ToolDefinition } from "../tool-contract.ts";
import { rethrowVaultUnreadable } from "../vault-unreachable.ts";
import { advisoryFields, rpcCodeFor } from "./notes-shared.ts";
import { EXPECTED_CHECKSUM_SCHEMA, NOTE_EDIT_SCHEMA } from "./notes-shared.ts";
import { deliveryView, shownAtReach } from "./reach-events.ts";
import { readableAtContextReachOrUndefined } from "./reach-readable.ts";
import {
  toolBrainAppendNote,
  toolBrainCreateNote,
  toolBrainUpdateNote,
} from "./notes-write-tools.ts";

export {
  advisoryFields,
  parseFrontmatterArg,
  EXPECTED_CHECKSUM_SCHEMA,
  NOTE_EDIT_SCHEMA,
  parseExpectedChecksumArg,
  parseFrontmatterChangesArg,
  parseNoteEditArg,
  writeBatchErrorToMcp,
} from "./notes-shared.ts";
export { callerView, loadWriteLint, noteWriteResult, partEditorFor } from "./notes-write-tools.ts";

const READ_TOOL = "brain_read_note";
/** The longest heading, or path of headings, a call may name. */
const SECTION_MAX_CHARS = 1000;

/** A positive whole number, or `undefined` when the argument is absent. */
function lineArgument(args: Record<string, unknown>, key: string): number | undefined {
  const raw = args[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1) {
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a positive integer`);
  }
  return raw;
}

/** What the arguments ask for; two ways to name the part exclude each other. */
async function askedPart(args: Record<string, unknown>) {
  const { parseLinePointer, formatLinePointer } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .lines();
  const path = coerceStr(args, "path", true)!;
  const lineStart = lineArgument(args, "line_start");
  const lineCount = lineArgument(args, "line_count");
  const section = coerceStringOptional(args, "section", SECTION_MAX_CHARS);
  const pointer = path.toLowerCase().endsWith(".md") ? null : parseLinePointer(path);
  const named = [
    ...(pointer !== null ? ["the pointer in 'path'"] : []),
    ...(lineStart !== undefined || lineCount !== undefined ? ["'line_start' or 'line_count'"] : []),
    ...(section !== undefined ? ["'section'"] : []),
  ];
  if (named.length > 1) {
    throw new MCPError(INVALID_PARAMS, `${READ_TOOL}: ${named.join(" and ")} exclude each other`);
  }
  const part =
    pointer === null
      ? { path, lineStart, lineCount, section }
      : {
          path: pointer.path,
          lineStart: pointer.lineStart,
          lineCount: pointer.lineEnd - pointer.lineStart + 1,
        };
  return { part, formatLinePointer };
}

/**
 * `brain_read_note`: a part of a note, by lines, by the pointer of a search hit
 * or by a heading. Below local reach the caller is answered from the text it may
 * see (`pageFromAfar`), and only then are lines numbered and framed as stored
 * text, so no number, heading or checksum tells of a part that is withheld.
 */
async function toolBrainReadNote(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { part, formatLinePointer } = await askedPart(args);
  const { readNotePart } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .read();
  const { viewFolderRefusalWith } = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .gates();
  const cache: FrontmatterCache = new Map();
  try {
    const read = readNotePart(ctx.vault, {
      ...part,
      policy: { ...(await policyGroups("scope")), viewFolderRefusalWith },
      platformDirsEnv: processDirsEnv(),
      configPath: ctx.configPath ?? defaultConfigPath(),
      readable: readableAtContextReachOrUndefined(ctx),
      stored: (rel) => storedMemoryPageText(cache, ctx.vault, rel),
      ...shownAtReach(ctx),
    });
    const numbered = read.lines.map((line, i) => `[${read.lineStart + i}] ${line}`).join("\n");
    return {
      path: read.path,
      ...(read.section !== undefined ? { section: read.section } : {}),
      content: deliveryView(ctx).frame(numbered, read.path),
      line_start: read.lineStart,
      line_end: read.lineEnd,
      total_lines: read.totalLines,
      lines_before: read.lineStart - 1,
      lines_after: read.totalLines - read.lineEnd,
      ...(read.askedEnd !== undefined
        ? { next_line: read.lineEnd + 1, asked_end: read.askedEnd }
        : {}),
      ...(read.lines.length > 0
        ? { pointer: formatLinePointer(read.path, read.lineStart, read.lineEnd) }
        : {}),
      checksum: read.checksum,
    };
  } catch (err) {
    if (err instanceof CreateNoteError || err instanceof ReadNoteError) {
      throw new MCPError(rpcCodeFor(err.code), `${READ_TOOL}: ${err.message}`, {
        code: err.code,
        ...advisoryFields(err.code),
        ...(err instanceof ReadNoteError ? err.details : {}),
      });
    }
    rethrowVaultUnreadable(err);
    throw err;
  }
}

export const NOTES_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_create_note",
    kind: "write",
    description:
      "Create an actual vault note file (path + frontmatter + content), written atomically inside the vault. Distinct from brain_note, which only appends a log line. Refuses traversal, the Brain root, excluded paths, bad write bindings, default clobbering. An applied create claims a detached index refresh.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative target path; must end in .md and stay inside the vault.",
        },
        frontmatter: {
          type: "object",
          description:
            "Optional frontmatter map; values are strings, numbers, booleans, or string arrays.",
          additionalProperties: { type: ["string", "number", "boolean", "array"] },
        },
        content: {
          type: "string",
          description:
            "Optional Markdown body written below the frontmatter. Mutually exclusive with template.",
        },
        if_exists: {
          type: "string",
          enum: [...CREATE_NOTE_IF_EXISTS],
          description:
            "Occupied-target policy. Default refuse. skip leaves the note untouched and returns outcome=skipped, never created.",
        },
        strict: {
          type: "boolean",
          description:
            "Validate the document before writing (frontmatter present, size, control chars, declared type in page_types) and refuse with coded violations.",
        },
        template: {
          type: "string",
          description:
            "Body template instead of content. Two constructs: {{name}} substitution, and {{#name}}..{{/name}} presence sections / list iteration where {{.}} is the item.",
        },
        template_variables: {
          type: "object",
          description:
            "Values the template references; same domain as frontmatter. Unknown placeholders are left intact so a typo surfaces.",
          additionalProperties: { type: ["string", "number", "boolean", "array"] },
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    handler: toolBrainCreateNote,
  },
  {
    name: "brain_update_note",
    kind: "write",
    description:
      "Update an existing vault note: merge frontmatter keys and/or change the body, whole (content) or a part of it (edit), atomically. A missing target is refused, as are the paths a creation refuses: traversal, the Brain root, excluded ones, bad write bindings. An applied update claims an index refresh.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path of the existing note; must end in .md.",
        },
        frontmatter: {
          type: "object",
          description:
            "Frontmatter keys to merge into the note; values are strings, numbers, booleans, or string arrays; null removes a key.",
          additionalProperties: { type: ["string", "number", "boolean", "array", "null"] },
        },
        content: {
          type: "string",
          description: "Replacement Markdown body. Omit to keep the existing body.",
        },
        edit: NOTE_EDIT_SCHEMA,
        allow_empty: {
          type: "boolean",
          description:
            "Allow empty or whitespace-only content to clear the note, or an edit to remove a section or the last text. Default false: refused as an accidental clear.",
        },
        expected_checksum: EXPECTED_CHECKSUM_SCHEMA,
      },
      required: ["path"],
      additionalProperties: false,
    },
    handler: toolBrainUpdateNote,
  },
  {
    name: "brain_append_note",
    kind: "write",
    description:
      "Append Markdown text to an existing vault note's body, written atomically. A missing target is refused. Reuses the create-note safety envelope: traversal, the Brain root, excluded paths, and writes outside the declared write binding are refused. An applied append claims a detached index refresh.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path of the existing note; must end in .md.",
        },
        content: {
          type: "string",
          description: "Markdown text appended below the current body, separated by a blank line.",
        },
        expected_checksum: EXPECTED_CHECKSUM_SCHEMA,
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    handler: toolBrainAppendNote,
  },
  {
    name: "brain_read_note",
    kind: "read",
    description:
      "Read part of a vault note as the file stands now: lines from a start, the lines a search pointer names, or one section by its heading. Returns numbered lines, the lines before and after, and the page checksum. Needs no index. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Vault-relative path of the note, or the pointer of a search hit: `path.md:L12-L40`.",
        },
        line_start: {
          type: "integer",
          minimum: 1,
          description: "First line to read. Default 1.",
        },
        line_count: {
          type: "integer",
          minimum: 1,
          description: "How many lines. Default: to the end; a long answer is cut at `next_line`.",
        },
        section: {
          type: "string",
          description:
            "Heading of the section to read, with its subsections, or the end of its path: `Auth/Decisions`. Not with lines or a pointer.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    handler: toolBrainReadNote,
  },
]);
