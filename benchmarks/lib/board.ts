/**
 * Reads the pulse board as a session left it, with the build's own
 * command. Only the answer that a number is unknown ends the listing. Any
 * other failure is tried again and then thrown, because a board that
 * cannot be read is not a board without a notice.
 */
import type { BoardItemFact } from "./facts.ts";
import type { RunResult } from "./place.ts";

const TRIES = 4;
const PAUSE_MS = 1000;
/** More items than any scenario leads to; a listing that gets here is broken. */
const MOST_ITEMS = 200;

export interface BoardProject {
  readonly name: string;
  /** What its tokens begin with. */
  readonly letters: string;
}

interface Answer {
  readonly status?: string;
  readonly reason?: string;
  readonly items?: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

function parse(text: string): Answer {
  try {
    return (JSON.parse(text) as Answer | null) ?? {};
  } catch {
    return {};
  }
}

const words = (value: unknown): string => (typeof value === "string" ? value : "");

/** The items of one token, or `null` when there is no such number. */
async function readToken(
  show: (token: string) => Promise<RunResult>,
  { name, letters }: BoardProject,
  number: number,
  pause: number,
): Promise<BoardItemFact[] | null> {
  const token = `${letters}${number}`;
  let last: RunResult | undefined;
  for (let tries = 0; tries < TRIES; tries += 1) {
    // oxlint-disable-next-line no-await-in-loop -- a failed read is tried again after a pause
    if (tries > 0) await Bun.sleep(pause * tries);
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    last = await show(token);
    const { status, reason, items } = parse(last.stdout);
    if (status === "refused" && reason === "unknown-number") return null;
    if (status !== "ok" || !Array.isArray(items) || items.length === 0) continue;
    return items.map((item) => ({
      id: words(item["id"]),
      token: words(item["token"]),
      project: name,
      kind: words(item["kind"]),
      state: words(item["state"]),
      summary: words(item["summary"]),
      details: words(item["details"]),
    }));
  }
  const said = `${last?.stdout ?? ""} ${last?.stderr ?? ""}`.trim().slice(0, 200);
  throw new Error(`the board cannot be read at ${token}: ${said || "no answer"}`);
}

/** Every item of `projects`, in the order of their numbers. */
export async function readBoard(
  show: (token: string) => Promise<RunResult>,
  projects: readonly BoardProject[],
  pause: number = PAUSE_MS,
): Promise<BoardItemFact[]> {
  const found: BoardItemFact[] = [];
  for (const project of projects) {
    for (let number = 1; ; number += 1) {
      if (number > MOST_ITEMS) throw new Error(`the board of ${project.name} has no end`);
      // oxlint-disable-next-line no-await-in-loop -- the next number is known only after this one
      const items = await readToken(show, project, number, pause);
      if (items === null) break;
      found.push(...items);
    }
  }
  return found;
}
