/**
 * The browser notification rule of the pulse page (design D14), as a pure
 * comparison of the board the page shows (`previous`) with the board it
 * receives (`next`).
 *
 * Two sets of change ids are formed, and every notification is tied to
 * one change id, so one change never raises two:
 *
 *  1. Needed: the newest change id of every item that comes to need the
 *     owner, and of every item that starts blocking.
 *  2. Changed: the newest change id of every item whose newest change
 *     differs from the one `previous` held, unless that change is a close,
 *     a withdrawal or an archive.
 *
 * The first load (no `previous`) raises nothing, and a board equal to the
 * one shown raises nothing because both sets are empty, so a reconnect or
 * a change of work lines alone raises none. The notifications come in
 * token order; an id of Needed is titled "<project> needs you", an id of
 * Changed alone "<project>: <op>". The body is the change entry's text as
 * stored; the token and the summary are not repeated.
 *
 * The page's script (`web/shell.html`) carries the same rule in plain
 * script; `tests/core/pulse/web-shell.test.ts` proves the two agree.
 */

import type { PulseWebBoard, PulseWebChangeOp, PulseWebGroup, PulseWebItem } from "./web-page.ts";

/** One notification the page raises. */
export interface PulseWebNotification {
  /** The change id the notification is tied to. */
  readonly change: string;
  /** The item the notification brings the tab to. */
  readonly item: string;
  readonly token: string;
  readonly title: string;
  readonly body: string;
  /** The notification's tag: a later one for the same change replaces it on screen. */
  readonly tag: string;
}

/** The product's name at the head of every title. */
export const PULSE_NOTIFY_PRODUCT = "Open Second Brain";

/** The fixed English name of the "Outside projects" group. */
export const PULSE_WEB_OUTSIDE_NAME = "Outside projects";

/** Changes that raise no notification of their own (D14.2). */
const SILENT_OPS: ReadonlySet<PulseWebChangeOp> = new Set(["closed", "withdrawn", "archived"]);

/** A token's runs of digits and of other characters. */
const runs = (s: string): string[] => s.match(/\d+|\D+/g) ?? [];

/**
 * Natural order of tokens: runs of digits compare by value, other runs by
 * code unit, so `osb9` comes before `osb10`.
 */
export function compareTokens(a: string, b: string): number {
  const ra = runs(a);
  const rb = runs(b);
  for (let i = 0; i < Math.min(ra.length, rb.length); i += 1) {
    const x = ra[i] ?? "";
    const y = rb[i] ?? "";
    if (x === y) continue;
    const digits = /^\d/.test(x) && /^\d/.test(y);
    if (digits) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff < 0 ? -1 : 1;
      return x.length < y.length ? -1 : 1;
    }
    return x < y ? -1 : 1;
  }
  if (ra.length !== rb.length) return ra.length < rb.length ? -1 : 1;
  return 0;
}

/** The name a group carries in a title: its display name when it has one (change pulse-project-names, D6). */
function projectName(group: PulseWebGroup): string {
  if (group.kind === "outside") return PULSE_WEB_OUTSIDE_NAME;
  return typeof group.display_name === "string" && group.display_name !== ""
    ? group.display_name
    : group.name;
}

/** Every item of a board with its group. */
function itemsOf(board: PulseWebBoard): Array<{ item: PulseWebItem; group: PulseWebGroup }> {
  return board.groups.flatMap((group) => group.items.map((item) => ({ item, group })));
}

/** The notifications to raise when the page goes from `previous` to `next`. */
export function pulseNotifications(
  previous: PulseWebBoard | null,
  next: PulseWebBoard,
): PulseWebNotification[] {
  if (previous === null) return [];
  const before = itemsOf(previous);
  const needsOwner = new Set(before.filter((e) => e.item.needs_owner).map((e) => e.item.id));
  const blocked = new Set(before.filter((e) => e.item.blocked).map((e) => e.item.id));
  const last = new Map(before.map((e) => [e.item.id, e.item.last_change?.id ?? null]));

  const needed = new Set<string>();
  const raised = new Map<string, { item: PulseWebItem; group: PulseWebGroup }>();
  for (const entry of itemsOf(next)) {
    const { item } = entry;
    const id = item.last_change?.id;
    if (id === undefined) continue;
    const comesToNeed = item.needs_owner && !needsOwner.has(item.id);
    const startsBlocking = item.blocked && !blocked.has(item.id);
    if (comesToNeed || startsBlocking) {
      needed.add(id);
      raised.set(id, entry);
      continue;
    }
    const op = item.last_change?.op;
    if (id !== last.get(item.id) && op !== undefined && !SILENT_OPS.has(op) && !raised.has(id)) {
      raised.set(id, entry);
    }
  }

  return [...raised.entries()]
    .map(([id, { item, group }]) => ({
      change: id,
      item: item.id,
      token: item.token,
      title: needed.has(id)
        ? `${PULSE_NOTIFY_PRODUCT}: ${projectName(group)} needs you`
        : `${PULSE_NOTIFY_PRODUCT}: ${projectName(group)}: ${item.last_change?.op ?? ""}`,
      body: item.last_change?.text ?? "",
      tag: id,
    }))
    .toSorted((a, b) => compareTokens(a.token, b.token));
}
