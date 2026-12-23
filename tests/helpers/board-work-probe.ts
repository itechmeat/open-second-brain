/**
 * What an entry answers before and after the work of the task board is
 * registered. The registration is state of a process and other test files
 * load it, so the question is only meaningful in a process of its own:
 *
 *   bun tests/helpers/board-work-probe.ts inputs|digest
 *
 * prints one line of JSON, {@link BoardWorkAnswers}.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** One answer: the class and the text of what was thrown, or neither. */
export interface BoardWorkAnswer {
  readonly error: string | null;
  readonly message: string;
}

export interface BoardWorkAnswers {
  readonly before: BoardWorkAnswer;
  readonly after: BoardWorkAnswer;
}

/** Ask in a new process. */
export function boardWorkAnswers(entry: "inputs" | "digest"): BoardWorkAnswers {
  const child = spawnSync(process.execPath, [import.meta.path, entry], { encoding: "utf8" });
  if (child.status !== 0) throw new Error(`the probe failed: ${child.stderr}`);
  return JSON.parse(child.stdout) as BoardWorkAnswers;
}

async function answerOf(call: () => unknown): Promise<BoardWorkAnswer> {
  const { MissingOperationError } = await import("../../src/core/paths/index.ts");
  try {
    await call();
    return { error: null, message: "" };
  } catch (error) {
    const name = error instanceof MissingOperationError ? "MissingOperationError" : "other";
    return { error: name, message: (error as Error).message };
  }
}

async function inputsCall(): Promise<() => unknown> {
  const { openUpkeep } = await import("../../src/core/upkeep/index.ts");
  const { boardDreamInputs } = await openUpkeep().dreamSteps();
  const host = {} as Parameters<typeof boardDreamInputs>[0];
  const source = {} as Parameters<typeof boardDreamInputs>[1];
  return async () => {
    const inputs = await boardDreamInputs(host, source);
    if (inputs.boardHost !== host || inputs.source !== source) {
      throw new Error("the inputs are not the caller's");
    }
  };
}

async function digestCall(): Promise<() => unknown> {
  const { renderDigest } = await import("../../src/core/delivery/digest.ts");
  const { openDream } = await import("../../src/core/dream/index.ts");
  const { openTopics } = await import("../../src/core/topics/index.ts");
  const { loadTopicReviewOperations, ...sections } = await openTopics().review();
  const { dreamWorkOperation } = await openDream().queue();
  const missingVault = join(import.meta.dir, "no-such-vault");
  // The window is refused right after the check, so a call that passes it reads no vault either.
  const options = {
    topicReview: { ...sections, ...(await loadTopicReviewOperations()), dreamWorkOperation },
    since: new Date(Number.NaN),
  } as unknown as Parameters<typeof renderDigest>[1];
  return () => renderDigest(missingVault, options, join(missingVault, "config.yaml"));
}

if (import.meta.main) {
  const call = process.argv[2] === "digest" ? await digestCall() : await inputsCall();
  const before = await answerOf(call);
  const { openMaintenance } = await import("../../src/core/maintenance/index.ts");
  await openMaintenance().board();
  const after = await answerOf(call);
  process.stdout.write(JSON.stringify({ before, after } satisfies BoardWorkAnswers));
}
