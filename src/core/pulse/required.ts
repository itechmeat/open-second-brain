/**
 * The check an entry of the board makes of the operations its caller
 * passes, before it reads, writes or starts anything.
 */

import { MissingOperationError } from "../paths/index.ts";

/** Refuse, by name, a `record` that is missing or lacks one of `members`. */
export function requireMembers<T extends object, K extends keyof T & string>(
  consumer: string,
  record: T | null | undefined,
  members: ReadonlyArray<K>,
): void {
  for (const member of members) {
    if (record === null || typeof record !== "object" || record[member] === undefined) {
      throw new MissingOperationError(`${consumer} requires ${member} from the caller`);
    }
  }
}
