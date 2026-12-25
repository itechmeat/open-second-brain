/**
 * `o2b brain note <text> [--agent <name>] [--topic <name>]` — CLI mirror of the MCP
 * `brain_note` tool. Writes one `Brain/log/<today>.md` entry under
 * the `note` event kind plus the JSONL sidecar. Intended for cron
 * jobs and shell scripts that cannot reach the MCP surface.
 */

import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import "../../../core/maintenance/board-dream-work.ts";
import { recordOriginOf, writerOrigin } from "../../../core/brain/record-origin.ts";
import { callerLinkConfigPaths, defaultConfigPath } from "../../../core/config.ts";
import type { NoteTopicOutcome } from "../../../core/topics/index.ts";
import { CliError } from "../../argparse.ts";
import { NO_VAULT_ERROR, normalizeFlagString } from "../../helpers.ts";
import { ok, okJson } from "../../output.ts";
import { parse, servedOptionalVault } from "../helpers.ts";

const USAGE_ERROR_EXIT = 2;

function usageError(message: string): number {
  process.stderr.write(`error: ${message}\n`);
  return USAGE_ERROR_EXIT;
}

export async function cmdBrainNote(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    agent: { type: "string" },
    topic: { type: "string" },
    json: { type: "boolean" },
  });

  if (positional.length === 0) {
    return usageError('brain note requires a text argument: o2b brain note "<text>"');
  }
  if (positional.length > 1) {
    return usageError("brain note takes exactly one positional argument — quote multi-word text");
  }
  const text = positional[0]!;
  // Pre-validate empty / whitespace-only text at the CLI surface so a
  // cron caller that forgot to interpolate `$VAR` gets the same exit-2
  // shape as a missing positional. The core would otherwise throw, and
  // the catch arm below maps to exit 1 — that drift is on the spec
  // (design §7.2: "Empty / whitespace only → exit 2").
  if (text.trim().length === 0) {
    return usageError('brain note requires non-empty text: o2b brain note "<text>"');
  }

  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  // No vault is fine on a store-only machine: the note is a store record.
  // An explicit `--vault ""` stays the usage error it always was.
  const vaultFlag = flags["vault"] as string | undefined;
  if (vaultFlag !== undefined && normalizeFlagString(vaultFlag) === null) {
    throw new CliError(NO_VAULT_ERROR);
  }
  const vault = servedOptionalVault(vaultFlag, config);
  const explicitAgent = normalizeFlagString(flags["agent"]);
  // The project of the directory the command runs in (`record-origin.ts`).
  const origin = {
    ...recordOriginOf(process.cwd(), vault, null, callerLinkConfigPaths()),
    ...writerOrigin({ env: process.env }),
  };
  // A named topic is checked before the note is written (change topics-by-project).
  const topicName = normalizeFlagString(flags["topic"]);
  // The topic operations load only for a note that names a topic.
  let attachToTopic: ((recordId: string | undefined, agent: string) => NoteTopicOutcome) | null =
    null;
  if (topicName !== null) {
    const { openTopics } = await import("../../../core/topics/index.ts");
    const { attachNoteToTopic, NoteTopicError, planNoteTopic } = await openTopics().note();
    try {
      const plan = planNoteTopic(topicName, origin.project ?? null, config, vault);
      attachToTopic = (recordId, agent) =>
        attachNoteToTopic(plan, recordId, { configPath: config, agent });
    } catch (exc) {
      if (exc instanceof NoteTopicError) return usageError(exc.message);
      throw exc;
    }
  }

  // The note writer, loaded where the command writes.
  const { appendBrainNote } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .log();
  let res;
  try {
    res = appendBrainNote({
      platformDirsEnv: processDirsEnv(),
      vault,
      text,
      ...(explicitAgent ? { agent: explicitAgent } : {}),
      configPath: config,
      origin,
    });
  } catch (exc) {
    process.stderr.write(`error: ${(exc as Error).message ?? String(exc)}\n`);
    return 1;
  }
  const topic = attachToTopic === null ? null : attachToTopic(res.record_id, res.agent);

  if (flags["json"]) {
    okJson({
      logged_at: res.logged_at,
      log_path: res.log_path,
      absolute_log_path: res.absolute_log_path,
      ...(res.record_id !== undefined ? { record_id: res.record_id } : {}),
      agent: res.agent,
      ...(topic !== null ? { topic } : {}),
    });
    return 0;
  }
  ok(`logged note at ${res.log_path}`);
  if (topic !== null) {
    ok(
      topic.attached
        ? `attached to topic ${topic.name} (${topic.title})`
        : `not attached to topic ${topic.name}: ${topic.reason}` +
            (topic.note !== undefined
              ? `; the note is ${topic.note}: assign it to the topic rather than writing it again`
              : ""),
    );
  }
  return 0;
}
