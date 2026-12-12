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

const copy = (physical: number, at: string, fields: Record<string, unknown>, moved = "agent") =>
  rec({
    device: "dev-a",
    physical,
    kind: "preference-set",
    body: {
      authority: "product",
      preference: "p1",
      fields,
      moved: { authority: moved, agent: "dream", at },
      repair: { ...REPAIR, target: "pref:p1" },
    },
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
});
