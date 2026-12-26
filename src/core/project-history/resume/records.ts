/**
 * The two records a session leaves behind, as the block reads them: the page
 * of a handoff (`core/delivery` `handoff.ts` writes it) and the payload of a
 * session digest (`core/brain` `session-summary.ts`). Both reach this device
 * from others, so every value is checked before it is taken.
 */

import type { CheckoutState } from "../../audit/lineage/git-identity.ts";
import { sessionKey } from "../../text/index.ts";
import type { ResumeRecord } from "./facts.ts";

type Fields = Readonly<Record<string, unknown>>;

const WORKSPACE_KEYS = ["repository", "branch", "commit", "device"] as const;
const NOTHING = "(none captured)";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => text(v) !== null) : [];
}

function sessionOf(value: unknown): string | null {
  const id = text(value);
  return id === null ? null : sessionKey(id);
}

/** The state a record keeps under `prefix`, `null` when it keeps none. */
function workspaceOf(fields: Fields, prefix = ""): CheckoutState | null {
  const state = Object.fromEntries(
    WORKSPACE_KEYS.flatMap((key) => {
      const value = text(fields[`${prefix}${key}`]);
      return value === null ? [] : [[key, value]];
    }),
  );
  return Object.keys(state).length === 0 ? null : state;
}

/** What stands between the heading `from` and the last heading `to`, or the end. */
function between(body: string, from: string, to: string | null): string {
  const start = from === "Request" ? body.indexOf(`\n## ${from}\n`) : lastHeading(body, from);
  if (start < 0) return "";
  const begin = body.indexOf("\n", start + 1);
  const end = to === null ? body.length : lastHeading(body, to);
  return end <= begin ? "" : body.slice(begin, end).trim();
}

/** The last heading of the name: the request before it is the user's text and may hold one too. */
function lastHeading(body: string, name: string): number {
  return body.lastIndexOf(`\n## ${name}\n`);
}

function items(section: string): string[] {
  return section
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2));
}

/** A handoff page as a record, `null` when it carries no time. */
export function handoffRecord(page: {
  readonly fields: Fields;
  readonly text: string;
  readonly private: boolean;
}): ResumeRecord | null {
  const { fields } = page;
  const at = text(fields["created_at"]);
  if (at === null) return null;
  const body = `\n${page.text.replaceAll("\r\n", "\n")}\n`;
  const request = between(body, "Request", "Completed work");
  return {
    kind: "handoff",
    at,
    session: sessionOf(fields["session_id"]),
    agent: text(fields["agent"]),
    project: text(fields["project"]),
    workspace: workspaceOf(fields, "workspace_"),
    private: page.private,
    request: request === NOTHING ? null : text(request),
    nextSteps: items(between(body, "Next steps", null)),
    files: items(between(body, "Files changed", "Learned context")),
  };
}

/** A session digest as a record, `null` for a row that is none. */
export function digestRecord(row: unknown): ResumeRecord | null {
  if (typeof row !== "object" || row === null) return null;
  const { kind, createdAt, payload, private: hidden } = row as Fields;
  const at = text(createdAt);
  if (kind !== "session_summary_digest" || at === null) return null;
  if (typeof payload !== "object" || payload === null) return null;
  const fields = payload as Fields;
  const workspace = fields["workspace"];
  return {
    kind: "digest",
    at,
    session: sessionOf(fields["session_id"]),
    agent: text(fields["host"]),
    project: text(fields["project"]),
    workspace:
      typeof workspace === "object" && workspace !== null ? workspaceOf(workspace as Fields) : null,
    private: hidden === true,
    request: text(fields["request"]),
    nextSteps: texts(fields["next_steps"]),
    files: [],
  };
}
