import { openDream } from "../../core/dream/index.ts";
import { machinePlace } from "../../core/config.ts";
/**
 * `o2b dream queue` (change `dream-work-queue`, design D8 item 3): the
 * queue of dream work that needs a model.
 *
 *  - `queue [--state <state>] [--json]`: counts by state, the oldest ready
 *    item, parked items with their reasons, and the items. Readable on
 *    any device; it shows only the partitions this device holds.
 *  - `queue retry <id>`: offer a parked item again, its attempts counted
 *    from zero.
 *  - `queue cancel <id> --reason <text>`: close an item.
 *  - `queue approve <id>`: apply a text answer held for review
 *    (`dream.apply_drafts: review`) at the next pass.
 *  - `queue reject <id> --reason <text>`: close such an item with the reason.
 *
 * Approve and reject are the owner's judgment of a text: their call alone
 * (`OWNER_VERBS`). All four pass the dream owner gate: refused on a device
 * that is not the owner.
 */

import { resolveVault } from "../../core/config.ts";
// The queue view reads from the registry who answers each item: the board
// registers when this file loads, the topics where the queue is read.
import "../../core/maintenance/board-dream-work.ts";
import { openTopics } from "../../core/topics/index.ts";
import { CliError, parseFlags, type ParsedArgs } from "../argparse.ts";
import { withConfigFile } from "../../core/paths/index.ts";
import { OWNER_CALL_HELP } from "../../core/store/constants.ts";
import { sortedReplacer } from "../sorted-replacer.ts";
import { restrictToOwner } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";

export const DREAM_QUEUE_USAGE = [
  "usage: o2b dream queue [--state <state>] [--vault <path>] [--config <file>] [--json]",
  "       o2b dream queue retry <id> [--vault <path>] [--config <file>] [--json]",
  "       o2b dream queue cancel <id> --reason <text> [--vault <path>] [--config <file>] [--json]",
  "       o2b dream queue approve <id> [--vault <path>] [--config <file>] [--json]",
  "       o2b dream queue reject <id> --reason <text> [--vault <path>] [--config <file>] [--json]",
].join("\n");

const EXIT = Object.freeze({ ok: 0, refused: 1 } as const);

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, sortedReplacer, 2)}\n`);
}

export async function cmdQueue(argv: ReadonlyArray<string>): Promise<number> {
  if (argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(`${DREAM_QUEUE_USAGE}\nOf approve and reject:\n${OWNER_CALL_HELP}`);
    return EXIT.ok;
  }
  const parsed = parseFlags(argv, {
    state: { type: "string" },
    reason: { type: "string" },
    vault: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  // Every read and write below, the default ones too, is of this config's brain.
  return withConfigFile(parsed.flags["config"] as string | undefined, () =>
    queueUnderConfig(parsed),
  );
}

async function queueUnderConfig({ flags, positional }: ParsedArgs): Promise<number> {
  const configPath = flags["config"] as string | undefined;
  const json = flags["json"] === true;
  const vault = (flags["vault"] as string | undefined) ?? resolveVault(configPath);
  const verb = positional[0];
  if (verb === undefined) {
    if (flags["reason"] !== undefined) throw new CliError("--reason belongs to `queue cancel`");
    return list(vault, configPath, flags["state"] as string | undefined, json);
  }
  if (verb !== "retry" && verb !== "cancel" && verb !== "approve" && verb !== "reject") {
    throw new CliError(`unknown queue verb: ${verb}`);
  }
  const id = positional[1];
  if (id === undefined) throw new CliError(`queue ${verb} needs an item id`);
  if (positional.length > 2) throw new CliError(`unexpected argument: ${positional[2]}`);
  const reason = (flags["reason"] as string | undefined)?.trim();
  if ((verb === "cancel" || verb === "reject") && (reason === undefined || reason === "")) {
    throw new CliError(`queue ${verb} needs --reason <text>`);
  }
  if ((verb === "retry" || verb === "approve") && reason !== undefined)
    throw new CliError("--reason belongs to `queue cancel` and `queue reject`");
  return change(vault, configPath, verb, id, reason ?? "", json);
}

async function list(
  vault: string | null,
  configPath: string | undefined,
  state: string | undefined,
  json: boolean,
): Promise<number> {
  const dream = await openDream().groups("operations", "queue", "queueStatus");
  const { DREAM_WORK_STATES } = dream;
  if (state !== undefined && !(DREAM_WORK_STATES as ReadonlyArray<string>).includes(state)) {
    throw new CliError(`--state must be one of ${DREAM_WORK_STATES.join(", ")}`);
  }
  await (await openTopics().work()).registerTopicWork();
  const place = machinePlace(configPath);
  const { decisions } = await dream.loadDreamStatusOperations();
  const status = dream.queueStatus(vault, {
    place,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    decisions,
  });
  const waiting = dream.waitingByOperation(status, {
    place,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    decisions,
  });
  if (json) {
    if (!status.available) writeJson(status);
    else
      writeJson({
        ...status,
        waiting,
        items: status.items.filter((i) => state === undefined || i.state === state),
      });
    return EXIT.ok;
  }
  const lines = dream.describeQueueStatus(status, waiting);
  if (status.available) {
    for (const item of status.items) {
      if (state !== undefined && item.state !== state) continue;
      lines.push(
        `${item.id}  ${item.state}${item.ready ? " (ready)" : ""}  ${item.operation}  ` +
          `${item.subject}  attempts ${item.attempts}${item.reason !== null ? `  ${item.reason}` : ""}`,
      );
      if (item.text !== undefined) {
        lines.push(`  by ${item.author!.agent} (${item.author!.model}):`);
        for (const line of item.text.split("\n")) lines.push(`    ${line}`);
      }
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  return EXIT.ok;
}

function refuse(message: string, json: boolean, code?: string): number {
  if (json) writeJson({ ok: false, error: message, ...(code !== undefined ? { code } : {}) });
  process.stderr.write(`error: ${message}\n`);
  return EXIT.refused;
}

async function change(
  vault: string | null,
  configPath: string | undefined,
  verb: "retry" | "cancel" | "approve" | "reject",
  id: string,
  reason: string,
  json: boolean,
): Promise<number> {
  const place = machinePlace(configPath);
  // The status view brings the rollup operation, as at every other reader.
  const dream = await openDream().groups("operations", "owner", "queue", "queueStatus");
  const topics = await openTopics().groups("work", "fold", "reads");
  await topics.registerTopicWork();
  const { foldTopics, readTopicsOf } = topics;
  const { DreamNotOwnerError, DreamQueueItemError, DreamQueueUnboundError } = dream;
  // An item is reread when it is offered or approved, a rollup of rule pages too.
  const { preferencePageProse } = await dream.loadDreamOperations();
  const opened = dream.openDreamOwnerStore(vault, place);
  if (opened.store === null) {
    return refuse(`there is no dream work queue here (${opened.reason})`, json);
  }
  const queue = dream.dreamQueueOn(opened.store, {
    vault,
    writer: "o2b",
    place,
    preferencePageProse,
    boardTopics: { foldTopics, readTopicsOf },
  });
  try {
    if (verb === "retry") dream.retryWork(queue, id);
    else if (verb === "approve") dream.approveWork(queue, id);
    else if (verb === "reject") dream.rejectWork(queue, id, reason);
    else dream.cancelWork(queue, id, reason);
  } catch (err) {
    if (
      err instanceof DreamNotOwnerError ||
      err instanceof DreamQueueUnboundError ||
      err instanceof DreamQueueItemError
    ) {
      const code =
        err instanceof DreamNotOwnerError || err instanceof DreamQueueUnboundError
          ? err.code
          : undefined;
      return refuse(err.message, json, code);
    }
    throw err;
  }
  const done = { retry: "retried", cancel: "cancelled", approve: "approved", reject: "rejected" }[
    verb
  ];
  if (json) writeJson({ ok: true, status: done, id });
  else {
    process.stdout.write(
      {
        retry: `Dream work ${id} is offered again.\n`,
        cancel: `Dream work ${id} is cancelled.\n`,
        approve: `Dream work ${id} is approved; the next dream pass applies it.\n`,
        reject: `Dream work ${id} is rejected; nothing is written.\n`,
      }[verb],
    );
  }
  return EXIT.ok;
}
