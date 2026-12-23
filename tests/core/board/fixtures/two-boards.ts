/**
 * Two brains with a board on one machine, each with its own configuration,
 * vault and store: `own`, which an operation is given, and `other`, which
 * the process environment names. An operation on the first may leave no byte
 * in the second and show none of it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openInstall } from "../../../../src/core/install/index.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { changedPaths, treeEntries } from "../../../helpers/vault-digest.ts";
import { switchDevice } from "../../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import {
  card,
  cardCreate,
  milestone,
  obligation,
  pledge,
  topic,
  writeBoard,
  writeSource,
} from "./projection.ts";

const { bootstrapBrain } = await openInstall().brain();

export interface BoardBrain {
  readonly dir: string;
  readonly vault: string;
  readonly config: string;
  readonly storeRoot: string;
  readonly storeId: string;
  /** What this brain's board holds: a card, a pledge, an obligation and a milestone; a further card is quiet. */
  readonly items: {
    readonly card: string;
    readonly pledge: string;
    readonly obligation: string;
    readonly milestone: string;
  };
}

export interface TwoBoards {
  readonly env: StoreEnv;
  readonly own: BoardBrain;
  readonly other: BoardBrain;
  /** Every file of `brain`, its state on this device included, with its digest. */
  readonly files: (brain: BoardBrain) => Map<string, string>;
  /** Make the process environment name `brain`. */
  readonly name: (brain: BoardBrain) => void;
}

/** A word every text of `brain` holds and no text of the other. */
export const wordOf = (name: string): string => `zq${name}zq`;

function makeBrain(env: StoreEnv, name: string, switched: boolean, day: string): BoardBrain {
  const dir = join(env.parent, name);
  const vault = join(dir, "vault");
  const storeRoot = join(dir, "store");
  const config = join(dir, "config.yaml");
  mkdirSync(vault, { recursive: true });
  writeFileSync(
    config,
    `vault: ${vault}\nstore_root: ${storeRoot}\ndevice_id: dev-a\nagent_name: agent-${name}\n`,
  );
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
  if (!switched) bootstrapBrain(vault);
  initStore({ root: storeRoot, partitions: ["shared", "private"] });
  writeSource(vault);
  if (switched) switchDevice(storeRoot);
  const word = wordOf(name);
  const owner = topic(`House ${word}`, "personal");
  milestone(owner, "m1", `First step ${word}`);
  // The same pledge and obligation in both: a close that reached the wrong brain would find them.
  const slug = pledge(vault, "Send the draft", day);
  const recurring = obligation(vault, "Water the garden", "weekly", day);
  pledge(vault, `Pledge ${word}`, day);
  const quiet = cardCreate(`Quiet ${word}`);
  writeBoard(vault, [quiet]);
  const proposal = { card: String(quiet.body["card"]), proposal: "quiet", seen: {} };
  writeBoard(vault, [{ kind: "card-proposal", body: proposal }], "queue");
  return {
    dir,
    vault,
    config,
    storeRoot,
    storeId: openStore({ root: storeRoot, device: "dev-a" }).storeId,
    items: {
      card: card(vault, `Card ${word}`),
      pledge: `pledge:${slug}`,
      obligation: `obligation:${recurring}@${day}`,
      milestone: `milestone:${owner}/m1`,
    },
  };
}

/** The two brains, served from the store or keeping their pages, their items due on `day`. */
export function makeTwoBoards(options: {
  readonly switched: boolean;
  readonly day: string;
}): TwoBoards {
  const env = makeStoreEnv("o2b-two-boards-", { legacyTree: false, partitions: [] });
  // Each configuration names its own store and device.
  delete process.env[STORE_ROOT_ENV];
  delete process.env["O2B_DEVICE_ID"];
  try {
    const own = makeBrain(env, "own", options.switched, options.day);
    const other = makeBrain(env, "other", options.switched, options.day);
    return {
      env,
      own,
      other,
      files: (brain) =>
        new Map(
          [...treeEntries(env.parent)].filter(
            ([path]) =>
              path.startsWith(`${brain.dir.slice(env.parent.length + 1)}/`) ||
              path.includes(brain.storeId),
          ),
        ),
      name: (brain) => {
        process.env["OPEN_SECOND_BRAIN_CONFIG"] = brain.config;
      },
    };
  } catch (err) {
    env.cleanup();
    throw err;
  }
}

/** The files of `brain` that `call` changed. */
export async function changedIn(
  two: TwoBoards,
  brain: BoardBrain,
  call: () => unknown,
): Promise<string[]> {
  const before = two.files(brain);
  await call();
  return changedPaths(before, two.files(brain));
}
