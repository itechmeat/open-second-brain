/**
 * Shared fixtures of the session-log enumerator tests (task-board WP12
 * 12.1; review of WP12, rulings 5 to 7 and 13): a Claude Code log in the
 * runtime's own line shape, under a home folder's host root. Nothing here
 * keeps state between tests.
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { MARKER } from "./capture-health.ts";

/** The modification time of the first log. */
export const T0 = Date.parse("2026-11-01T00:00:00Z");

/** One line of a Claude Code log: the runtime's own shape (`parentUuid`, `sessionId`, `entrypoint`). */
export function claudeLine(session: string, cwd: string, text: string, i = 0) {
  return {
    parentUuid: i === 0 ? null : `u-${i - 1}`,
    sessionId: session,
    entrypoint: "cli",
    cwd,
    uuid: `u-${i}`,
    timestamp: "2026-11-01T00:00:00.000Z",
    type: "user",
    message: { role: "user", content: text },
  };
}

/**
 * One metadata line of the head current Claude Code writes first (`type` is
 * one of `session-owner`, `custom-title`, `tools-used`, `last-prompt`,
 * `mode`, `summary`). Synthetic shape: none of these lines holds the three
 * fields (`parentUuid`, `sessionId`, `entrypoint`) the message line carries,
 * so no adapter's first-line rule accepts one.
 */
export function metadataLine(kind: string) {
  return { type: kind, [kind === "session-owner" ? "owner" : "value"]: kind };
}

/** A Claude Code log whose head opens with the host's metadata lines, then the message line. */
export function claudeMetadataLog(
  home: string,
  session: string,
  cwd: string,
  minute: number,
  text = `please ${MARKER} rename the button`,
): string {
  const path = join(home, ".claude", "projects", "-p", `${session}.jsonl`);
  return writeLog(
    path,
    [
      ...["session-owner", "custom-title", "tools-used", "last-prompt", "mode", "summary"].map(
        metadataLine,
      ),
      claudeLine(session, cwd, text),
    ],
    minute,
  );
}

/** Write `lines` as the log at `path` with its mtime `minute` minutes after {@link T0}; the path. */
export function writeLog(path: string, lines: ReadonlyArray<unknown>, minute: number): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  const at = new Date(T0 + minute * 60_000);
  utimesSync(path, at, at);
  return path;
}

/** A Claude Code log of session `session` recorded in `cwd`, its mtime `minute` minutes after T0. */
export function claudeLog(
  home: string,
  session: string,
  cwd: string,
  minute: number,
  text = `please ${MARKER} rename the button`,
): string {
  const path = join(home, ".claude", "projects", "-p", `${session}.jsonl`);
  return writeLog(path, [claudeLine(session, cwd, text)], minute);
}
