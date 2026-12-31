/**
 * When a place is at rest. A hook may leave a worker behind that goes on
 * after the host has its answer; it must neither run into the next sample
 * nor write into a folder that was removed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { VAULT, type Place } from "./place.ts";

/** Who started the live process `pid`, or null when it has ended. */
function parentOf(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // The name of the program stands in brackets and may hold any character.
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
  } catch {
    return null;
  }
}

function startedHere(pid: number): boolean {
  for (let at: number | null = pid; at !== null && at > 1; at = parentOf(at)) {
    if (at === process.pid) return true;
  }
  return false;
}

/**
 * The processes of a place nobody waits for, by their home, which the place
 * gives to every process and each hands on. One the caller still holds, a
 * server for example, is not among them. Only Linux shows a process's
 * environment; elsewhere none is found.
 */
export function leftBehind({ outside }: Place): number[] {
  if (process.platform !== "linux") return [];
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => {
      try {
        const environment = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
        return environment.includes(`HOME=${outside}`) && !startedHere(pid);
      } catch {
        // It has ended, or is another user's.
        return false;
      }
    });
}

const QUIET_MS = 250;
const SETTLE_SECONDS = 30;

/** The size and age of every file the product writes in a place. */
function traces(place: Place): string {
  const seen: string[] = [];
  for (const folder of [".local/state", ".cache", VAULT]) {
    const root = join(place.outside, folder);
    for (const name of existsSync(root) ? readdirSync(root, { recursive: true }) : []) {
      const found = statSync(join(root, String(name)), { throwIfNoEntry: false });
      if (found?.isFile() === true) seen.push(`${name} ${found.size} ${found.mtimeMs}`);
    }
  }
  return seen.join("\n");
}

/**
 * Waits until every process the place left behind has ended and nothing in
 * it has changed for a while; the second is all another platform can see.
 */
export async function settle(place: Place): Promise<void> {
  const look = () => ({ left: leftBehind(place).length, traces: traces(place) });
  const end = Date.now() + SETTLE_SECONDS * 1000;
  for (let before = look(); ;) {
    await Bun.sleep(QUIET_MS);
    const now = look();
    if (before.left + now.left === 0 && now.traces === before.traces) return;
    if (Date.now() > end) throw new Error(`the place did not come to rest: ${place.outside}`);
    before = now;
  }
}
