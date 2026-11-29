/**
 * A recurring piece of work (change task-board; design D6.4.1; spec
 * board-capture "A retry or a repeat never makes a second card"): a held
 * retry key answers `duplicate` only while its card is open (Inbox, To do,
 * Doing, Waiting, deferred). Once the card is Done or in a history state,
 * a capture with no session (a person's `add`, or a tool call that names
 * none) makes a new card under the key's successor, whose own resend is a
 * duplicate of the new card; a capture in another session has another key
 * and makes a new card too. A resend inside the same session stays a
 * duplicate whatever the card's state.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { humanContext, ok } from "./fixtures/actions.ts";
import {
  agentCapture,
  capture,
  captured,
  cardOf,
  cards,
  humanCapture,
  one,
} from "./fixtures/capture.ts";
import { writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const setup = (prefix: string): StoreEnv => {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
};

/** A person's `add` of `title`: kind `manual`, no session, through the CLI. */
const add = (vault: string, title: string) =>
  one(capture(vault, [captured("manual", title)], humanCapture({ session: null })));

describe("a held retry key and a closed card", () => {
  test("an add of a title whose card is done makes a new card; its resend is a duplicate of the new one; a third add after that closes makes a third", () => {
    const e = setup("o2b-capture-recurring-done-");
    const first = add(e.vault, "Pay the rent");
    expect(first.result).toBe("created");
    ok(e.vault, { action: "close", id: first.identity!, reason: "done" }, humanContext());
    const second = add(e.vault, "Pay the rent");
    expect([second.result, second.state]).toEqual(["created", "todo"]);
    expect(second.identity).not.toBe(first.identity);
    const resend = add(e.vault, "Pay the rent");
    expect([resend.result, resend.identity, resend.state]).toEqual([
      "duplicate",
      second.identity,
      "todo",
    ]);
    ok(e.vault, { action: "close", id: second.identity!, reason: "done" }, humanContext());
    const third = add(e.vault, "Pay the rent");
    expect(third.result).toBe("created");
    expect([first.identity, second.identity]).not.toContain(third.identity);
    expect(cards().length).toBe(3);
    expect(cardOf(first.identity).state).toBe("done");
  });

  test("an add of a title whose card is cancelled makes a new card", () => {
    const e = setup("o2b-capture-recurring-cancelled-");
    const first = add(e.vault, "Book the dentist");
    ok(e.vault, { action: "close", id: first.identity!, reason: "cancelled" }, humanContext());
    const again = add(e.vault, "Book the dentist");
    expect(again.result).toBe("created");
    expect(again.identity).not.toBe(first.identity);
  });

  test("an add of a title whose card is open, deferred included, stays a duplicate", () => {
    const e = setup("o2b-capture-recurring-open-");
    const first = add(e.vault, "Renew the passport");
    expect(add(e.vault, "Renew the passport").result).toBe("duplicate");
    ok(e.vault, { action: "move", id: first.identity!, column: "doing" }, humanContext());
    expect(add(e.vault, "Renew the passport").state).toBe("doing");
    ok(
      e.vault,
      { action: "defer", id: first.identity!, condition: "after the trip" },
      humanContext(),
    );
    const deferred = add(e.vault, "Renew the passport");
    expect([deferred.result, deferred.identity, deferred.state]).toEqual([
      "duplicate",
      first.identity,
      "deferred",
    ]);
    expect(cards().length).toBe(1);
  });

  test("a tool capture that names no session makes a new card once the old one is done", () => {
    const e = setup("o2b-capture-recurring-tool-");
    const context = agentCapture({ session: null });
    const item = [captured("next-step", "Rotate the backups", "rotate the backups")];
    const first = one(capture(e.vault, item, context));
    ok(e.vault, { action: "close", id: first.identity!, reason: "done" }, humanContext());
    const again = one(capture(e.vault, item, context));
    expect(again.result).toBe("created");
    expect(one(capture(e.vault, item, context)).identity).toBe(again.identity);
  });

  test("a capture in another session makes a new card, through the tool and through the command", () => {
    const e = setup("o2b-capture-recurring-session-");
    const item = [captured("next-step", "Rotate the backups", "rotate the backups")];
    const first = one(capture(e.vault, item, agentCapture({ session: "s-1" })));
    ok(e.vault, { action: "close", id: first.identity!, reason: "done" }, humanContext());
    const tool = one(capture(e.vault, item, agentCapture({ session: "s-2" })));
    expect(tool.result).toBe("created");
    ok(e.vault, { action: "close", id: tool.identity!, reason: "done" }, humanContext());
    const command = one(capture(e.vault, item, humanCapture({ session: "s-3" })));
    expect(command.result).toBe("created");
    expect(new Set([first.identity, tool.identity, command.identity]).size).toBe(3);
  });

  test("a resend inside the same session stays a duplicate whatever the card's state", () => {
    const e = setup("o2b-capture-recurring-same-session-");
    const item = [captured("next-step", "Rotate the backups", "rotate the backups")];
    const context = agentCapture({ session: "s-1" });
    const first = one(capture(e.vault, item, context));
    ok(e.vault, { action: "close", id: first.identity!, reason: "cancelled" }, humanContext());
    const resend = one(capture(e.vault, item, context));
    expect([resend.result, resend.identity, resend.state]).toEqual([
      "duplicate",
      first.identity,
      "cancelled",
    ]);
    expect(cards().length).toBe(1);
  });
});
