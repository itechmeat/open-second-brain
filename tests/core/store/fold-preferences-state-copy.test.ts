/**
 * The preference fold reads a state copy of the content repair
 * `rule-states-follow-rules`: it ranks as the record it copies, stands at
 * that record's clock, offers only the rule's state, never ranks as the
 * owner, and is read as never written once the owner's undo voids it.
 */
import { describe, expect, test } from "bun:test";

import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { authored, rec } from "./fixtures/fold-records.ts";

const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const REPAIR = { rule: "rule-states-follow-rules", version: "2.6.4", run: "r1", key: "k1" };

const set = (physical: number, authority: "human" | "agent", fields: Record<string, unknown>) =>
  rec({
    device: "dev-a",
    physical,
    kind: "preference-set",
    body: authored(authority, { preference: "p1", fields }),
  });

const copy = (
  physical: number,
  at: string,
  fields: Record<string, unknown>,
  moved = "agent",
  device = "dev-a",
) =>
  rec({
    device: "dev-a",
    physical,
    kind: "preference-set",
    body: {
      authority: "product",
      preference: "p1",
      fields,
      moved: { authority: moved, agent: "dream", at, device },
      repair: { ...REPAIR, target: "pref:p1" },
    },
  });

/** A record of `p1` from `device` at exactly `physical`.0. */
const at = (
  device: string,
  physical: number,
  kind: "preference-set" | "preference-remove",
  fields?: Record<string, unknown>,
) =>
  rec({
    device,
    physical,
    kind,
    body: authored("agent", { preference: "p1", ...(fields !== undefined ? { fields } : {}) }),
  });

describe("a state copy in the preference fold", () => {
  test("stands at the clock of the record it copies: a later change beats it", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const retire = set(T + 10, "agent", { status: "retired" });
    const restore = set(T + 20, "agent", { status: "confirmed" });
    // Written after the restore, at the retirement's clock.
    const c = copy(T + 30, retire.hlc, { status: "retired" });
    const fold = foldPreferences([shown, c, restore]).preferences.get("p1")!;
    expect(fold.fields["status"]).toBe("confirmed");
    // Without the restore, the copy wins where the retirement would.
    const alone = foldPreferences([shown, c]).preferences.get("p1")!;
    expect(alone.fields["status"]).toBe("retired");
  });

  test("offers only the state fields", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const c = copy(T + 30, set(T + 10, "agent", {}).hlc, {
      status: "retired",
      principle: "Another text.",
    });
    const fold = foldPreferences([shown, c]).preferences.get("p1")!;
    expect(fold.fields["principle"]).toBe("Answer briefly.");
    expect(fold.fields["status"]).toBe("retired");
  });

  test("never ranks as the owner", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const c = copy(T + 30, set(T + 10, "agent", {}).hlc, { status: "retired" }, "human");
    const fold = foldPreferences([shown, c]);
    expect(fold.preferences.get("p1")!.fields["status"]).toBe("confirmed");
    expect(fold.rejected.map((r) => r.id)).toContain(c.id);
  });

  test("is read as never written once the owner's undo voids it", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const c = copy(T + 30, set(T + 10, "agent", {}).hlc, { status: "retired" });
    const undo = rec({
      device: "dev-a",
      physical: T + 40,
      kind: "repair-undo",
      body: {
        authority: "human",
        rule: REPAIR.rule,
        target: "pref:p1",
        voids: [c.id],
      },
    });
    expect(foldPreferences([shown, c, undo]).preferences.get("p1")!.fields["status"]).toBe(
      "confirmed",
    );
  });

  test("never brings back a rule a removal forgot, and keeps no headless rule", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "unconfirmed" });
    const forget = at("dev-b", T + 10, "preference-remove");
    // The copy of a confirmation stamped after the forget, on another machine.
    const c = copy(T + 40, set(T + 20, "agent", {}).hlc, { status: "confirmed" });
    const fold = foldPreferences([shown, forget, c]).preferences.get("p1")!;
    expect(fold.exists).toBe(false);
    expect(fold.removed).toBe(true);
  });

  test("never outranks a record that beat its original at the same clock", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    // Two machines write at the same clock; the store order puts dev-b's last.
    const original = at("dev-a", T + 10, "preference-set", { status: "retired" });
    const later = at("dev-b", T + 10, "preference-set", { status: "confirmed" });
    const c = copy(T + 30, original.hlc, { status: "retired" });
    const whole = foldPreferences([shown, original, later, c]).preferences.get("p1")!;
    expect(whole.fields["status"]).toBe("confirmed");
    // `shared` alone (the original sits in private) agrees with the whole store.
    const shared = foldPreferences([shown, later, c]).preferences.get("p1")!;
    expect(shared.fields["status"]).toBe("confirmed");
  });

  test("never outranks a removal that beat its original at the same clock", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const original = at("dev-a", T + 10, "preference-set", { status: "retired" });
    const forget = at("dev-b", T + 10, "preference-remove");
    const c = copy(T + 30, original.hlc, { status: "retired" });
    expect(foldPreferences([shown, forget, c]).preferences.get("p1")!.exists).toBe(false);
  });

  test("stands where its original stands against a record its original beat at the same clock", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const earlier = at("dev-0", T + 10, "preference-set", { status: "confirmed" });
    const original = at("dev-a", T + 10, "preference-set", { status: "retired" });
    const c = copy(T + 30, original.hlc, { status: "retired" });
    expect(
      foldPreferences([shown, earlier, original]).preferences.get("p1")!.fields["status"],
    ).toBe("retired");
    expect(foldPreferences([shown, earlier, c]).preferences.get("p1")!.fields["status"]).toBe(
      "retired",
    );
  });

  test("never replaces its own original in the whole store", () => {
    const shown = set(T, "agent", { principle: "Answer briefly.", status: "confirmed" });
    const original = set(T + 10, "agent", { status: "retired" });
    const c = copy(T + 30, original.hlc, { status: "retired" });
    const fold = foldPreferences([shown, original, c]).preferences.get("p1")!;
    expect(fold.fieldWinners["status"]).toBe(original.id);
    expect(fold.existenceWinner).not.toBe(c.id);
  });
});
