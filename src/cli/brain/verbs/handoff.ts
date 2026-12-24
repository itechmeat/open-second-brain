/**
 * `o2b brain handoff <session-file>` (Agent Surface Suite, t_28afa4d2):
 * render an operator-readable handoff note from a recorded session.
 */

import { existsSync } from "node:fs";
import { basename } from "node:path";

import { resolveAgentName } from "../../../core/config.ts";
import { writeHandoffNote } from "../../../core/delivery/handoff.ts";
import { detectAdapterFromHead, getAdapter } from "../../../core/brain/sessions/registry.ts";
import { isSessionAdapterId } from "../../../core/paths/index.ts";
import { readSessionDetectHead } from "../../../core/paths/index.ts";
import type { SessionTurn } from "../../../core/paths/index.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { normalizeFlagString } from "../../helpers.ts";

export async function cmdBrainHandoff(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    format: { type: "string" },
    "session-id": { type: "string" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length < 1) return fail("brain handoff requires a <session-file> argument");
  const sessionPath = positional[0]!;
  if (!existsSync(sessionPath)) return fail(`session file does not exist: ${sessionPath}`);

  const { config, vault } = brainVerbContext(flags);
  const agent = normalizeFlagString(flags["agent"]) ?? resolveAgentName(config);
  const sessionId = normalizeFlagString(flags["session-id"]) ?? basename(sessionPath);

  // CLI error boundary: read/parse/write failures land as fail(...)
  // (controlled exit), never an uncaught exception.
  try {
    const formatRaw = flags["format"] as string | undefined;
    let adapter;
    if (formatRaw !== undefined && formatRaw !== "auto") {
      if (!isSessionAdapterId(formatRaw)) return fail(`unknown --format: ${formatRaw}`);
      adapter = getAdapter(formatRaw);
    } else {
      adapter = detectAdapterFromHead(readSessionDetectHead(sessionPath));
      if (adapter === null) {
        return fail(`could not autodetect session format for ${sessionPath}; pass --format`);
      }
    }

    const turns: SessionTurn[] = [];
    for await (const turn of adapter.iterate(sessionPath)) turns.push(turn);

    const result = writeHandoffNote(vault, { turns, sessionId, agent });
    if (flags["json"]) {
      okJson({ ok: true, path: result.path, scope: result.scope, turns: turns.length });
      return 0;
    }
    ok(`handoff note written: ${result.path} (${turns.length} turns)`);
    return 0;
  } catch (err) {
    return fail((err as Error).message ?? String(err));
  }
}
