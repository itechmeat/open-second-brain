/**
 * Pure planning of `o2b brain pulse move <token> <project>` (change
 * pulse-notices, design D10.1): resolves the item by any spelling, checks
 * that it is not archived, resolves the target project by letters, folder
 * name, id or `q`/`outside` (never by display name and never an unadopted
 * 2.2.0 group), checks whether the item already belongs to that project,
 * and plans the `pulse-move` record claiming the target project's next
 * number.
 */

import { PULSE_MOVE_KIND, PULSE_OUTSIDE_ID, PULSE_OUTSIDE_LETTERS } from "./constants.ts";
import type { PulseFold } from "./fold.ts";
import { PULSE_OLD_ORDER_PREFIX } from "./group-order.ts";
import {
  buildSpellingIndex,
  parseSpelling,
  resolveSpelling,
  type SpellingEntry,
} from "./resolver.ts";
import { formatToken } from "./tokens.ts";

/** Target project of a move: a project of this release or Outside projects. */
export interface MoveTarget {
  readonly id: string;
  readonly key: string | null;
  readonly letters: string;
  readonly name: string;
  readonly outside: boolean;
}

/** What a move plan resolves to; nothing is written unless `kind === "move"`. */
export type MovePlan =
  | {
      readonly kind: "move";
      readonly item: string;
      readonly previousToken: string;
      readonly token: string;
      readonly n: number;
      readonly target: MoveTarget;
      readonly record: {
        readonly kind: typeof PULSE_MOVE_KIND;
        readonly body: {
          readonly item: string;
          readonly project_id: string;
          readonly claim: { readonly n: number };
          readonly authority: "human";
        };
      };
    }
  | {
      readonly kind: "already-there";
      readonly item: string;
      readonly token: string;
      readonly target: MoveTarget;
    }
  | { readonly kind: "invalid-token"; readonly token: string }
  | { readonly kind: "unknown-token"; readonly token: string }
  | {
      readonly kind: "ambiguous-token";
      readonly token: string;
      readonly items: ReadonlyArray<SpellingEntry>;
    }
  | { readonly kind: "archived"; readonly item: string; readonly token: string }
  | { readonly kind: "unknown-project"; readonly target: string };

/**
 * Resolve a target project argument as `adopt` and `order` resolve one:
 * `q` or `outside`, a project's current letters, its folder name, or one
 * of its ids. Display names and unadopted 2.2.0 groups resolve to `null`.
 */
export function resolveMoveTarget(fold: PulseFold, arg: string): MoveTarget | null {
  const lower = arg.toLowerCase();
  if (lower === PULSE_OUTSIDE_LETTERS || lower === PULSE_OUTSIDE_ID) {
    return {
      id: PULSE_OUTSIDE_ID,
      key: null,
      letters: PULSE_OUTSIDE_LETTERS,
      name: "Outside projects",
      outside: true,
    };
  }
  if (lower.startsWith(PULSE_OLD_ORDER_PREFIX)) return null;
  const projects = [...fold.projects.values()];
  const canonical = fold.projectIds.get(arg);
  const found =
    projects.find((p) => p.letters === lower) ??
    projects.find((p) => p.name === arg) ??
    projects.find((p) => p.name.toLowerCase() === lower) ??
    (canonical === undefined ? undefined : projects.find((p) => p.id === canonical));
  if (found === undefined) return null;
  return {
    id: found.id,
    key: found.key,
    letters: found.letters,
    name: found.name,
    outside: false,
  };
}

/** Plan moving `rawToken` into `rawTarget` against `fold`. */
export function planMove(fold: PulseFold, rawToken: string, rawTarget: string): MovePlan {
  if (parseSpelling(rawToken) === null) return { kind: "invalid-token", token: rawToken };
  const found = resolveSpelling(rawToken, buildSpellingIndex(fold));
  if (found.kind === "unknown") return { kind: "unknown-token", token: rawToken };
  if (found.kind === "several") {
    return { kind: "ambiguous-token", token: rawToken, items: found.items };
  }
  const item = fold.items.get(found.items[0]!.item)!;
  if (item.archived) return { kind: "archived", item: item.id, token: item.number };
  const target = resolveMoveTarget(fold, rawTarget);
  if (target === null) return { kind: "unknown-project", target: rawTarget };
  if (item.projectId === target.id) {
    return { kind: "already-there", item: item.id, token: item.number, target };
  }
  const n = (fold.tokenMax.get(target.id) ?? 0) + 1;
  const token = formatToken(target.letters, n);
  return {
    kind: "move",
    item: item.id,
    previousToken: item.number,
    token,
    n,
    target,
    record: {
      kind: PULSE_MOVE_KIND,
      body: {
        item: item.id,
        project_id: target.id,
        claim: { n },
        authority: "human",
      },
    },
  };
}
