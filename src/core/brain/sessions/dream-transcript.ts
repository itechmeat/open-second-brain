/**
 * Whose words a session holds: whether a transcript belongs to a dream
 * session, and what of a turn the miners may take for the person's. Both
 * stand in this one file because the live capture asks both on the route of
 * a hook, where one more file is one too many.
 *
 * Whether a host transcript is a dream session's (change
 * `dream-launched-agent`, design D2): its first user message begins with
 * the session line. Read by both capture seams through the capture
 * boundary; the batch import has no environment of the session to read,
 * so the transcript's own first message is what marks it.
 *
 * Reads until the first user turn and stops. Fails soft to "not a dream
 * session": a transcript that cannot be read is judged by the boundary
 * as before.
 */

import { existsSync } from "node:fs";

import { beginsWithDreamSessionLine } from "../../paths/index.ts";
import { readSessionDetectHead } from "../../paths/index.ts";
import { hideCredentials, stripSignInSecrets } from "../../redactor.ts";
import { personWords } from "../../text/index.ts";
import { detectAdapterFromHead, getAdapter } from "./registry.ts";
import type { SessionAdapterId, SessionTurn } from "../../paths/index.ts";

/** Whether the transcript at `path` opens with the dream session line. */
export async function isDreamSessionTranscript(
  path: string | undefined,
  format?: SessionAdapterId,
): Promise<boolean> {
  if (path === undefined || !existsSync(path)) return false;
  try {
    const adapter =
      format !== undefined
        ? getAdapter(format)
        : detectAdapterFromHead(readSessionDetectHead(path));
    if (!adapter) return false;
    for await (const turn of adapter.iterate(path)) {
      if (turn.role !== "user") continue;
      return beginsWithDreamSessionLine(turn.text);
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * What the miners read of one text the person sent, or null when nothing of
 * it is the person's: the text without host blocks, its credentials and
 * sign-in secrets hidden, private regions in place. The secrets are hidden
 * first, block by block, so a text that waited with its secrets hidden
 * gives the same words, and the same content hashes, as the text itself.
 */
export function minedPrompt(text: string): string | null {
  const hidden = hideCredentials(text);
  const words = personWords(hidden);
  if (words === null || words === hidden) return words;
  // With a block gone, a label and its value can stand side by side.
  return hideCredentials(words);
}

/**
 * What the miners read of one turn, or null. A user turn the host or a model
 * wrote, or one of a delegated agent, whose briefs another agent wrote, holds
 * nothing of the person's. A turn of another role is read whole.
 */
export function minedWords(
  turn: Pick<SessionTurn, "role" | "text" | "inserted" | "sidechain" | "agentId">,
): string | null {
  if (turn.text === undefined || turn.text === "") return null;
  if (turn.role !== "user") return stripSignInSecrets(turn.text);
  if (turn.inserted === true || turn.sidechain === true || turn.agentId !== undefined) return null;
  return minedPrompt(turn.text);
}
