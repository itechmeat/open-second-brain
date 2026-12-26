/**
 * What the writers of the board name in `seen`, beside what the generated
 * histories of the rule `observed` give their records: a history whose records
 * name more than the real ones do proves nothing about these.
 */
import { afterEach, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, humanContext, ok, run } from "./fixtures/actions.ts";
import { capture, captured, cards, privateBoard } from "./fixtures/capture.ts";
import { asked } from "./fixtures/observed-rule.ts";

let env: StoreEnv | undefined;
afterEach(() => env?.cleanup());

/** The groups a record names in `seen`. */
const groupsOf = ({ body }: StoreRecord): string[] =>
  Object.keys(body["seen"] as Record<string, unknown>).toSorted();

test("each write of a hand names what the generated histories say it does", () => {
  env = makeStoreEnv("o2b-seen-", { partitions: ["shared", "private"] });
  const { vault, storeRoot } = env;
  capture(vault, [captured("next-step", "write the page about the port")]);
  const id = cards()[0]!.identity;
  const last = (): StoreRecord => privateBoard(storeRoot).at(-1)!.record;
  const kinds = new Set<string>();
  /** The last record written, beside one the histories would hold for it. */
  const compare = (ofEdit = false): void => {
    const { kind, body } = last();
    const made = asked(1, "card", { kind, body }, ["head"], "worker", ofEdit);
    expect([kind, groupsOf(last())]).toEqual([kind, groupsOf(made)]);
    if (Object.hasOwn(made.body["seen"] as object, "lifecycle")) {
      expect((last().body["seen"] as { lifecycle: string[] }).lifecycle).not.toEqual([]);
    }
    kinds.add(kind);
  };
  const steps: ReadonlyArray<Omit<Parameters<typeof ok>[1], "id">> = [
    { action: "note", progress: "half" },
    { action: "undo" },
    { action: "claim" },
    { action: "release" },
    { action: "undo" },
    { action: "move", column: "waiting", waitingFor: "a word" },
    { action: "defer", condition: "after the release" },
    { action: "reopen" },
  ];
  for (const step of steps) {
    ok(vault, { ...step, id });
    compare();
  }
  // An agent's close without a ground is a proposal, which a person answers.
  run(vault, { action: "close", id, reason: "done" }, agentContext());
  ok(vault, { action: "ack", id }, humanContext());
  compare();
  ok(vault, { action: "edit", id, title: "Another title" });
  compare();
  ok(vault, { action: "undo", id });
  compare(true);
  // The undo of that undo names the lifecycle, as the undo of any undo does.
  ok(vault, { action: "undo", id });
  compare();
  expect([...kinds].toSorted()).toEqual([
    "board-undo",
    "card-ack",
    "card-claim",
    "card-defer",
    "card-edit",
    "card-move",
    "card-note",
    "card-release",
    "card-reopen",
  ]);
});
