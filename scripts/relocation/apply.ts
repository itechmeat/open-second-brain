/**
 * The last step of a relocation command: the changes made in memory are
 * written to disk.
 *
 * Every target is checked before the first write, and a file is replaced
 * by a rename, so no file is ever left half written. A write that fails
 * all the same ends the run with the files written so far and the way
 * back.
 */

import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { posix } from "node:path";

import { EXIT_REFUSED, sortedUnique, type Refusal, type Report } from "./types.ts";
import { nativePath, type Operation, type Workspace } from "./workspace.ts";

/** Stands beside the target until the rename. */
const PENDING_SUFFIX = ".relocate-pending";

interface Outcome {
  readonly exitCode: number;
  readonly report: Report;
}

/** The nearest directory above `path` that stands. */
function standingDirectory(root: string, path: string): string {
  let dir = posix.dirname(path);
  while (dir !== "." && !existsSync(nativePath(root, dir))) dir = posix.dirname(dir);
  return nativePath(root, dir);
}

/** Why `operation` cannot be carried out, or `null`. */
function obstacle(root: string, { path }: Operation): string | null {
  const target = nativePath(root, path);
  try {
    if (existsSync(target)) accessSync(target, constants.W_OK);
    accessSync(standingDirectory(root, path), constants.W_OK | constants.X_OK);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

function perform(root: string, operation: Operation): void {
  const target = nativePath(root, operation.path);
  if (operation.kind === "delete") {
    rmSync(target);
    return;
  }
  mkdirSync(nativePath(root, posix.dirname(operation.path)), { recursive: true });
  const pending = `${target}${PENDING_SUFFIX}`;
  try {
    writeFileSync(pending, operation.bytes);
    if (existsSync(target)) chmodSync(pending, statSync(target).mode);
    renameSync(pending, target);
  } catch (error) {
    if (existsSync(pending) && statSync(pending).isFile()) rmSync(pending);
    throw error;
  }
}

/** The report of a run that wrote `done` and no more. */
function failure(report: Report, refusals: ReadonlyArray<Refusal>, done: Set<string>): Outcome {
  const written = sortedUnique([...done]);
  const wayBack =
    written.length === 0
      ? ["nothing was written"]
      : [
          ...written.map((path) => `written before the failure: ${path}`),
          "to finish, remove the cause and repeat the command; to go back, restore the files named above from the state before the run",
        ];
  return {
    exitCode: EXIT_REFUSED,
    report: {
      ...report,
      created: report.created.filter((path) => done.has(path)),
      removed: report.removed.filter((path) => done.has(path)),
      edited: report.edited.filter(({ path }) => done.has(path)),
      refusals,
      notes: [...wayBack, ...report.notes],
      followUp: [],
    },
  };
}

/** Write the changes of `workspace`; the report of the failure when that fails, otherwise `null`. */
export function applyChanges(workspace: Workspace, report: Report): Outcome | null {
  const { root, operations } = workspace;
  const blocked = operations.flatMap((operation): Refusal[] => {
    const detail = obstacle(root, operation);
    return detail === null ? [] : [{ from: operation.path, code: "write", detail }];
  });
  const done = new Set<string>();
  if (blocked.length > 0) return failure(report, blocked, done);
  for (const operation of operations) {
    try {
      perform(root, operation);
    } catch (error) {
      const detail = (error as Error).message;
      return failure(report, [{ from: operation.path, code: "write", detail }], done);
    }
    done.add(operation.path);
  }
  return null;
}
