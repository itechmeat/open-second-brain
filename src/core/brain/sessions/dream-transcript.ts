/**
 * Whose words a session holds: whether a transcript belongs to a dream
 * session, what of a turn the miners may take for the person's, and what of
 * it a card may show. They stand in this one file because the live capture
 * asks on the route of a hook, where one more file is one too many.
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
import {
  hideCredentials,
  PRIVATE_REGION_PLACEHOLDER,
  stripPrivateRegions,
  stripSignInSecrets,
} from "../../redactor.ts";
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

/** Whether a user turn is the host's or a model's, or one of a delegated agent. */
const writtenByOthers = (turn: Pick<SessionTurn, "inserted" | "sidechain" | "agentId">): boolean =>
  turn.inserted === true || turn.sidechain === true || turn.agentId !== undefined;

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
  if (writtenByOthers(turn)) return null;
  return minedPrompt(turn.text);
}

/** How often each line stands in `lines`. */
function countsOf(lines: ReadonlyArray<string>): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/**
 * The lines of a request a card may show, each in the parts its private
 * regions leave. A line that held a secret is left out whole, not shown with
 * the secret hidden, and so is one a longer secret runs through, wherever else
 * the same line stands. Nothing is
 * shown of a turn the person did not write, nor of a message `leavesOut`, the
 * capture boundary's judgement of the text as received, takes out.
 */
export function shownLines(
  turn: Pick<SessionTurn, "role" | "text" | "inserted" | "sidechain" | "agentId">,
  leavesOut: (text: string) => boolean,
): string[][] {
  if (turn.role !== "user" || turn.text === undefined) return [];
  if (writtenByOthers(turn)) return [];
  const words = personWords(turn.text);
  if (words === null || leavesOut(turn.text)) return [];
  const received = stripPrivateRegions(words).split(/\r?\n/u);
  const [before, after] = [
    received,
    stripPrivateRegions(hideCredentials(words)).split(/\r?\n/u),
  ].map(countsOf);
  return received
    .filter((line) => after!.get(line) === before!.get(line) && hideCredentials(line) === line)
    .map((line) => line.split(PRIVATE_REGION_PLACEHOLDER));
}

/** A text beside the request, such as a commit's subject, as a card may show it. */
export const shownText = (text: string): string => stripPrivateRegions(hideCredentials(text));
