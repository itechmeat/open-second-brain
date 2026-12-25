/**
 * The owner's commands of `o2b brain pulse` that change how the board
 * shows its projects, beside the item commands of `pulse.ts`:
 *
 *  - `order <project>...` and `order --clear`: the owner's order of the
 *    projects (change pulse-project-order, design D4);
 *  - `name <project> [--] <name>` and `name <project> --clear`: a
 *    project's display name; `--` ends the flags, so a name that starts
 *    with `-` is set and not read as one (change pulse-project-names,
 *    design D7);
 *  - `adopt <key> <project|q>`: the owner binds a 2.2.0 group key to a
 *    project, or allows its move into "Outside projects" (change
 *    pulse-project-names, design D10).
 *
 * Each names a project by {@link orderedProject}: `q` or `outside`, a
 * project's current letters, its folder name or one of its ids, never by a
 * display name (change pulse-project-names, design D2). Each writes with
 * human authority to the store the board was read from, is refused in a
 * child session, and exits 0 on success, 1 on a refusal, 2 on a usage
 * error.
 */

import { defaultConfigPath, resolveAgentName, resolveVault } from "../../../core/config.ts";
import {
  openPulse,
  type PulseFold,
  type PulseGroupsOf,
  type PulseNameWrite,
  type PulseOrderContext,
} from "../../../core/pulse/index.ts";
import {
  PULSE_HOST_FACTS,
  pulseSettingsOperations,
  pulseViewOperations,
} from "../../../core/maintenance/pulse-operations.ts";
import type { StoreHandle } from "../../../core/store/store-handle.ts";
import type { FlagsSchema } from "../../argparse.ts";
import { CliError } from "../../argparse.ts";
import { fail, ok, okJson } from "../../output.ts";
import { parse, usageError } from "../helpers.ts";

/** The members of the board the owner's commands use, loaded once their words are read. */
type OwnerBoard = PulseGroupsOf<"call" | "board" | "fold" | "listing" | "owner" | "order">;
const ownerBoard = (): Promise<OwnerBoard> =>
  openPulse().groups("call", "board", "fold", "listing", "owner", "order");

/** The fixed names of the groups an argument can name. */
type GroupNames = Pick<
  PulseGroupsOf<"listing">,
  "PULSE_OLD_ORDER_PREFIX" | "PULSE_OUTSIDE_ID" | "PULSE_OUTSIDE_LETTERS"
>;

const JSON_FLAG: FlagsSchema = { json: { type: "boolean" } };
const CLEAR_FLAGS: FlagsSchema = { ...JSON_FLAG, clear: { type: "boolean" } };

/** What a group named by an argument is. */
type NamedKind = "project" | "outside" | "old";

/** A group an argument names. */
interface NamedGroup {
  /** Its id in the order: a project's canonical id, `outside`, or `old:<key>`. */
  readonly id: string;
  readonly kind: NamedKind;
  /** A project's key, an old group's key; `null` for outside projects. */
  readonly key: string | null;
  readonly letters: string | null;
  /** A project's folder name, an old group's key, "Outside projects". */
  readonly name: string;
}

/**
 * The group an argument names (change pulse-project-order, design D4;
 * change pulse-project-names, design D2): `q` or `outside` for "Outside
 * projects", else a project's current letters, its folder name or one of
 * its ids, else a group 2.2.0 wrote and nobody adopted, by its key or its
 * order id `old:<key>`; `null` when none. A display name names nothing.
 */
export function orderedProject(names: GroupNames, fold: PulseFold, arg: string): NamedGroup | null {
  const { PULSE_OLD_ORDER_PREFIX, PULSE_OUTSIDE_ID, PULSE_OUTSIDE_LETTERS } = names;
  const lower = arg.toLowerCase();
  if (lower === PULSE_OUTSIDE_LETTERS || lower === PULSE_OUTSIDE_ID) {
    return {
      id: PULSE_OUTSIDE_ID,
      kind: "outside",
      key: null,
      letters: PULSE_OUTSIDE_LETTERS,
      name: "Outside projects",
    };
  }
  // An explicit `old:<key>` names the group 2.2.0 wrote and nothing else,
  // before any project word (closure review of change pulse-project-order,
  // finding 5): a project whose folder bears that name is not it.
  if (lower.startsWith(PULSE_OLD_ORDER_PREFIX))
    return oldGroupNamed(PULSE_OLD_ORDER_PREFIX, fold, lower.slice(PULSE_OLD_ORDER_PREFIX.length));
  const projects = [...fold.projects.values()];
  const canonical = fold.projectIds.get(arg);
  const found =
    projects.find((p) => p.letters === lower) ??
    projects.find((p) => p.name === arg) ??
    projects.find((p) => p.name.toLowerCase() === lower) ??
    (canonical === undefined ? undefined : projects.find((p) => p.id === canonical));
  if (found !== undefined) {
    return {
      id: found.id,
      kind: "project",
      key: found.key,
      letters: found.letters,
      name: found.name,
    };
  }
  // A group 2.2.0 wrote and nobody adopted, by its key.
  return oldGroupNamed(PULSE_OLD_ORDER_PREFIX, fold, lower);
}

/** The group 2.2.0 wrote under `key` that nobody adopted, as an argument names it; `null` for none. */
function oldGroupNamed(prefix: string, fold: PulseFold, key: string): NamedGroup | null {
  const shownOld = [...fold.groups.values()].some((g) => g.kind === "old" && g.project === key);
  return shownOld ? { id: prefix + key, kind: "old", key, letters: null, name: key } : null;
}

/** The parsed flags and words of a subcommand, or the exit code of its usage error. */
function parsed(
  sub: string,
  argv: ReadonlyArray<string>,
): { readonly flags: Record<string, unknown>; readonly positional: string[] } | number {
  try {
    return parse([...argv], CLEAR_FLAGS);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse ${sub}: ${err.message}; see \`o2b brain pulse --help\``);
  }
}

/** The store and the owner's write context of a subcommand. */
interface Owner {
  readonly store: StoreHandle;
  readonly ctx: Omit<PulseOrderContext, "settings">;
  /** Print a refusal (exit 1), as JSON with `--json`. */
  readonly refused: (reason: string, message: string) => number;
}

/** The owner of a write subcommand, or the exit code of its refusal (off the store, a child session). */
function owner(board: OwnerBoard, sub: string, json: boolean): Owner | number {
  const configPath = defaultConfigPath();
  const opened = board.openPulseStore(configPath, PULSE_HOST_FACTS);
  if (opened.store === null) return fail(`pulse ${sub}: ${opened.cause}`);
  const store = opened.store;
  const refused = (reason: string, message: string): number =>
    json
      ? (okJson({ status: "refused", reason, message }), 1)
      : fail(`pulse ${sub} refused: ${reason}: ${message}`);
  return {
    store,
    ctx: {
      vault: resolveVault(configPath),
      configPath,
      agent: resolveAgentName(configPath),
    },
    refused,
  };
}

const ORDER_USAGE = "usage: o2b brain pulse order <project>... | --clear [--json]";

/** `order <project>...` and `order --clear` (change pulse-project-order, design D4). */
export async function cmdPulseOrder(argv: ReadonlyArray<string>): Promise<number> {
  const args = parsed("order", argv);
  if (typeof args === "number") return args;
  const { flags, positional } = args;
  const clear = Boolean(flags["clear"]);
  const json = Boolean(flags["json"]);
  if (clear === positional.length > 0) return usageError(ORDER_USAGE);
  const board = await ownerBoard();
  const by = owner(board, "order", json);
  if (typeof by === "number") return by;
  const { store, ctx, refused } = by;
  const w = board.PULSE_STRINGS;
  // The owner's own word, as every write of the verb: a child session writes nothing.
  if (board.isChildSession(PULSE_HOST_FACTS.env())) return refused("child-session", w.childSession);
  const write = { ...ctx, settings: await pulseSettingsOperations(ctx) };
  if (clear) {
    if (board.clearPulseProjectOrder(store, write).kind === "other-store") {
      return refused("other-store", w.orderOtherStore);
    }
    if (json) okJson({ status: "ok", order: [] });
    else ok(w.orderCleared);
    return 0;
  }
  // A partial view of the board cannot name every project: nothing is resolved from it.
  const read = board.readPulseRecords(store);
  if (read.unreadable.length > 0) {
    return refused("incomplete-read", w.orderIncomplete(read.unreadable));
  }
  const fold = board.foldPulse(read.records, { now: Date.now() });
  const named: NamedGroup[] = [];
  for (const arg of positional) {
    const project = orderedProject(board, fold, arg);
    if (project === null) return refused("unknown-project", w.orderUnknown(arg));
    if (named.some((p) => p.id === project.id)) {
      return usageError(`pulse order: the order names ${project.name} twice; ${ORDER_USAGE}`);
    }
    named.push(project);
  }
  const done = board.writePulseProjectOrder(
    store,
    named.map((p) => p.id),
    write,
  );
  if (done.kind === "incomplete") return refused("incomplete-read", w.orderIncomplete(done.shards));
  if (done.kind === "other-store") return refused("other-store", w.orderOtherStore);
  const order = named.map((p) => ({ id: p.id, letters: p.letters, name: p.name }));
  if (json) okJson({ status: "ok", order });
  else ok(w.orderSet(named.map((p) => p.letters ?? p.name)));
  return 0;
}

const NAME_USAGE =
  "usage: o2b brain pulse name <project> [--] <name> | <project> --clear [--json] " +
  "(after `--` every word is the name, so a name that starts with `-` is set, not read as a flag)";

/**
 * `name <project> <name>` and `name <project> --clear` (change
 * pulse-project-names, design D7): the project resolved as `order`
 * resolves it, the name trimmed once and checked by the rule of a name,
 * then written by the board's writer of a name.
 */
export async function cmdPulseName(argv: ReadonlyArray<string>): Promise<number> {
  const args = parsed("name", argv);
  if (typeof args === "number") return args;
  const { flags, positional } = args;
  const clear = Boolean(flags["clear"]);
  const json = Boolean(flags["json"]);
  if (positional.length !== (clear ? 1 : 2)) return usageError(NAME_USAGE);
  const board = await ownerBoard();
  const by = owner(board, "name", json);
  if (typeof by === "number") return by;
  const { store, ctx, refused } = by;
  const w = board.PULSE_STRINGS;
  if (board.isChildSession(PULSE_HOST_FACTS.env())) return refused("child-session", w.childSession);
  const [arg, raw] = positional as [string, string | undefined];
  // The name's own rule first: it needs no board.
  const name = raw === undefined ? null : board.pulseTrimName(raw);
  if (name !== null) {
    const problem = board.pulseNameRefusal(name);
    if (problem !== null) return refused("invalid-name", w.nameInvalid(problem));
  }
  const read = board.readPulseRecords(store);
  if (read.unreadable.length > 0)
    return refused("incomplete-read", w.nameIncomplete(read.unreadable));
  const project = orderedProject(board, board.foldPulse(read.records, { now: Date.now() }), arg);
  if (project === null) return refused("unknown-project", w.nameUnknown(arg));
  if (project.kind !== "project" || project.key === null || project.letters === null) {
    return refused("not-a-project", w.nameNotAProject(arg));
  }
  const { key, letters } = project;
  const write = { ...ctx, settings: await pulseSettingsOperations(ctx) };
  const done: PulseNameWrite =
    name === null
      ? board.clearPulseProjectName(store, key, write)
      : board.writePulseProjectName(store, key, name, write);
  switch (done.kind) {
    case "invalid":
      return refused("invalid-name", w.nameInvalid(done.problem));
    case "incomplete":
      return refused("incomplete-read", w.nameIncomplete(done.shards));
    case "other-store":
      return refused("other-store", w.nameOtherStore);
    case "private":
      return refused("private_setting_value", done.message);
    case "busy":
      return refused(
        "busy",
        "another process holds the pulse board's lock; retry in a moment, or allow a longer " +
          "wait with OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
      );
    default: {
      const shown =
        done.kind === "saved" ? done.name : done.kind === "unchanged" ? done.name : null;
      if (json) okJson({ status: "ok", key, letters, name: shown });
      else ok(shown === null ? w.nameCleared(letters) : w.nameSet(letters, shown));
      return 0;
    }
  }
}

const ADOPT_USAGE = "usage: o2b brain pulse adopt <key> <project|q> [--json]";

/**
 * A target of `adopt` as the listing names it: a project's display name
 * or key, "Outside projects" for outside projects (design D10).
 */
function targetLabel(
  board: OwnerBoard,
  fold: PulseFold,
  id: string,
  store: StoreHandle,
): { readonly key: string; readonly label: string } {
  const strings = board.PULSE_STRINGS;
  if (id === board.PULSE_OUTSIDE_ID) {
    return {
      key: board.PULSE_OUTSIDE_ID,
      label: board.pulseGroupLabel(board.PULSE_OUTSIDE_GROUP, strings),
    };
  }
  const project = [...fold.projects.values()].find((p) => p.id === fold.projectIds.get(id));
  const key = project?.key ?? id;
  let names: ReadonlyMap<string, string> = new Map();
  try {
    const records = board.readSettingsRecords(store);
    if (records !== null) names = board.pulseProjectNamesOf(records);
  } catch {
    // the key names it
  }
  return { key, label: board.pulseGroupLabel(key, strings, names.get(key) ?? null) };
}

/**
 * `adopt <key> <project|q>` (change pulse-project-names, design D10): the
 * target resolved as `order` resolves a project, `q` or `outside` allowing
 * the move into "Outside projects"; one `pulse-adopt` with human authority.
 */
export async function cmdPulseAdopt(argv: ReadonlyArray<string>): Promise<number> {
  let args: ReturnType<typeof parse>;
  try {
    args = parse([...argv], JSON_FLAG);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse adopt: ${err.message}; see \`o2b brain pulse --help\``);
  }
  const { flags, positional } = args;
  const json = Boolean(flags["json"]);
  if (positional.length !== 2) return usageError(ADOPT_USAGE);
  const board = await ownerBoard();
  const by = owner(board, "adopt", json);
  if (typeof by === "number") return by;
  const { store, ctx, refused } = by;
  const w = board.PULSE_STRINGS;
  if (board.isChildSession(PULSE_HOST_FACTS.env())) return refused("child-session", w.childSession);
  const [rawKey, rawTarget] = positional as [string, string];
  const key = rawKey.toLowerCase();
  // A partial view cannot tell an unknown key or project from one in a shard not read.
  const read = board.readPulseRecords(store);
  if (read.unreadable.length > 0)
    return refused("incomplete-read", w.adoptIncomplete(read.unreadable));
  const fold = board.foldPulse(read.records, { now: Date.now() });
  if (!fold.legacyKeys.has(key)) return refused("unknown-group", w.adoptUnknownGroup(rawKey));
  const held = fold.adoptions.get(key);
  if (held !== undefined) {
    return refused(
      "already-adopted",
      w.adoptAlready(key, targetLabel(board, fold, held, store).label),
    );
  }
  const target = orderedProject(board, fold, rawTarget);
  if (target === null || target.kind === "old") {
    return refused("unknown-project", w.orderUnknown(rawTarget));
  }
  const done = board.adoptPulseGroup(store, key, target.id, ctx);
  switch (done.kind) {
    case "adopted": {
      const shown = targetLabel(board, fold, done.target, store);
      if (json) okJson({ status: "ok", key, target: shown.key, items: done.items });
      else ok(w.adoptDone(key, shown.label, done.items));
      return 0;
    }
    case "unknown-group":
      return refused("unknown-group", w.adoptUnknownGroup(rawKey));
    case "already-adopted":
      return refused(
        "already-adopted",
        w.adoptAlready(key, targetLabel(board, fold, done.target, store).label),
      );
    case "unknown-project":
      return refused("unknown-project", w.orderUnknown(rawTarget));
    case "incomplete":
      return refused("incomplete-read", w.adoptIncomplete(done.shards));
    case "busy":
      return refused(
        "busy",
        "another process holds the pulse board's lock; retry in a moment, or allow a longer " +
          "wait with OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
      );
  }
}

const MOVE_USAGE = "usage: o2b brain pulse move <token> <project> [--json]";

/**
 * `move <token> <project> [--json]` (change pulse-notices, design D10.1):
 * move one item (of this release or an unadopted 2.2.0 group) to another
 * project or Outside projects (`q`/`outside`) with human authority.
 */
export async function cmdPulseMove(argv: ReadonlyArray<string>): Promise<number> {
  let args: ReturnType<typeof parse>;
  try {
    args = parse([...argv], JSON_FLAG);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse move: ${err.message}; see \`o2b brain pulse --help\``);
  }
  const { flags, positional } = args;
  const json = Boolean(flags["json"]);
  if (positional.length !== 2) return usageError(MOVE_USAGE);
  const board = await ownerBoard();
  const by = owner(board, "move", json);
  if (typeof by === "number") return by;
  const { store, ctx, refused } = by;
  const w = board.PULSE_STRINGS;
  if (board.isChildSession(PULSE_HOST_FACTS.env())) return refused("child-session", w.childSession);
  const [rawToken, rawTarget] = positional as [string, string];
  const done = board.movePulseItem(store, rawToken, rawTarget, {
    ...ctx,
    view: await pulseViewOperations(),
  });
  switch (done.kind) {
    case "moved": {
      if (json) {
        okJson({
          status: "ok",
          outcome: "recorded",
          item: done.item,
          previous_token: done.previousToken,
          token: done.token,
          target: done.target.key ?? board.PULSE_OUTSIDE_ID,
          ...(done.boardError !== undefined ? { board_error: done.boardError } : {}),
        });
      } else {
        ok(`=${done.previousToken} move: ${w.moveRecorded(done.token)}`);
      }
      if (done.boardError !== undefined) process.stderr.write(`warning: ${done.boardError}\n`);
      return 0;
    }
    case "already-there": {
      const label = done.target.outside ? w.outsideProjects : done.target.name;
      const line = w.moveNothing(label);
      if (json) {
        okJson({
          status: "ok",
          outcome: "already_recorded",
          item: done.item,
          previous_token: done.token,
          token: done.token,
          target: done.target.key ?? board.PULSE_OUTSIDE_ID,
          message: line,
        });
      } else {
        ok(`=${done.token} move: ${line}`);
      }
      return 0;
    }
    case "invalid-token":
      return refused("invalid", w.moveInvalidToken(done.token));
    case "unknown-token":
      return refused("unknown-number", w.noSuchNumber(done.token));
    case "ambiguous-token": {
      const message = `${done.token} names more than one item: ${board.listSpellingItems(done.items)}`;
      if (json) {
        okJson({
          status: "refused",
          reason: "invalid",
          message,
          candidates: done.items.map((e) => e.item),
        });
        return 1;
      }
      return fail(`pulse move refused: invalid: ${message}`);
    }
    case "archived":
      return refused("archived", w.moveArchived(done.token));
    case "unknown-project":
      return refused("unknown-project", w.orderUnknown(done.target));
    case "incomplete":
      return refused("incomplete-read", w.moveIncomplete(done.shards));
    case "busy":
      return refused(
        "busy",
        "another process holds the pulse board's lock; retry in a moment, or allow a longer " +
          "wait with OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
      );
  }
}
