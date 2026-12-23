import { openDream } from "../../core/dream/index.ts";
import { defaultConfigPath, machinePlace } from "../../core/config.ts";
/**
 * `o2b dream status [--vault <path>] [--config <file>] [--json]` (change
 * `dream-session-trigger`, design D7): the state of the dream day in one
 * place: whether automatic dream is on, whether this device is the owner,
 * today, whether the day is closed and why not, the last run with its
 * outcome and the retry time, then the replay and the queue summary.
 * Read-only: it writes nothing and starts nothing.
 */

import { resolveVault } from "../../core/config.ts";
// The queue view reads from the registry who answers each item: the board
// registers when this file loads, the topics where the queue is read.
import "../../core/upkeep/maintenance/board-dream-work.ts";
import { openTopics } from "../../core/topics/index.ts";
import { CliError, parseFlags, type ParsedArgs } from "../argparse.ts";
import { withConfigFile } from "../../core/paths/index.ts";
import { sortedReplacer } from "../helpers.ts";
import { restrictToOwner } from "../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../core/runtime/platform-dirs.ts";

export const DREAM_STATUS_USAGE =
  "usage: o2b dream status [--vault <path>] [--config <file>] [--json]";

export async function cmdStatus(argv: ReadonlyArray<string>): Promise<number> {
  const parsed = parseFlags(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  // Every read and write below, the default ones too, is of this config's brain.
  return withConfigFile(parsed.flags["config"] as string | undefined, () =>
    statusUnderConfig(parsed),
  );
}

async function statusUnderConfig({ flags, positional }: ParsedArgs): Promise<number> {
  if (positional.length > 0) throw new CliError(`unexpected argument: ${positional[0]}`);
  const configPath = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const place = machinePlace(configPath);
  const vault = (flags["vault"] as string | undefined) ?? resolveVault(configPath);
  const dream = await openDream().groups("operations", "dayStatus", "queueStatus", "replayStatus");
  await (await openTopics().work()).registerTopicWork();
  const { decisions, settings } = await dream.loadDreamStatusOperations();
  const day = dream.dreamDayStatus(vault, place, { settings });
  const queue = dream.queueStatus(vault, {
    place,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    decisions,
  });
  const waiting = dream.waitingByOperation(queue, {
    place,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    decisions,
  });
  const replay = dream.replayStatus(vault, { place, queue });
  if (flags["json"] === true) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          ...dream.dreamDayStatusJson(day),
          replay: dream.replayStatusJson(replay),
          queue: dream.queueSummaryJson(queue, waiting),
        },
        sortedReplacer,
        2,
      )}\n`,
    );
    return 0;
  }
  const lines = [
    ...dream.describeDreamDay(day),
    ...dream.describeReplayStatus(replay),
    ...dream.describeQueueStatus(queue, waiting),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}
