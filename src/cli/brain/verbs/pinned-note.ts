import { existsSync, readFileSync } from "node:fs";

import { brainPinnedPath } from "../../../core/brain/paths.ts";
import { noteOwnerOf } from "../../../core/brain/record-origin.ts";
import { callerLinkConfigPaths, readDeviceId } from "../../../core/config.ts";
import {
  configuredStore,
  lookAtConfiguredStore,
  readEntitiesOf,
} from "../../../core/store/read/store-entities.ts";
import { isStoreOnly } from "../../../core/store/store-only.ts";
import { ulidTime } from "../../../core/store/ulid.ts";
import { brainVerbContext, parse, usageError } from "../helpers.ts";
import { ok, okJson } from "../../output.ts";

const USAGE = "brain pinned-note takes one form: show [--shared] [--vault <path>] [--json]";
const SHOW_SHARED = "`o2b brain pinned-note show --shared`";

/**
 * `o2b brain pinned-note show`: the pinned note of the project of the
 * working folder, an ended one included.
 * With `--shared` the note of an earlier version, which belonged to no
 * project: no session gets it, and it stays where it is until 2.7.1 clears
 * it. Both forms only read.
 */
export async function cmdBrainPinnedNote(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub !== "show") return usageError(USAGE);
  const { flags, positional } = parse(rest, {
    shared: { type: "boolean" },
    vault: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length > 0) return usageError(USAGE);
  const { vault } = brainVerbContext(flags, { vault: "optional" });
  const json = flags["json"] === true;
  return flags["shared"] === true ? showShared(vault, json) : await showProject(vault, json, argv);
}

const INCOMPLETE_LINE =
  "A part of the brain store cannot be read now, so a note, or a newer text of one, may be " +
  "missing here: `o2b brain doctor` names the files.";

const day = (iso: string): string => iso.slice(0, 10);

/** Whether a record of a note may have been missed: none found is then no proof that there is none. */
function mayMissNotes(): boolean {
  const store = configuredStore();
  if (store === null) return lookAtConfiguredStore() === "damaged";
  return readEntitiesOf(store).pinnedProjects.missed.size > 0;
}

async function showProject(
  vault: string | null,
  json: boolean,
  argv: ReadonlyArray<string>,
): Promise<number> {
  const owner = noteOwnerOf(process.cwd(), vault, callerLinkConfigPaths(), readDeviceId() ?? "");
  const onStore = vault === null || isStoreOnly({ vault });
  const note = onStore && owner?.certain === true ? projectNote(owner.key) : null;
  const incomplete = mayMissNotes();
  if (json) {
    okJson({
      project: owner?.certain === true ? owner.key.project : null,
      partition: note?.partition ?? null,
      content: note?.content ?? "",
      expires_at: note?.expiresAt ?? null,
      ended: note?.ended ?? null,
      ...(note !== null ? {} : { reason: whyNone(onStore, owner, incomplete) }),
      ...(incomplete ? { incomplete } : {}),
    });
    return 0;
  }
  if (note !== null) {
    const when = `${note.ended ? "ended" : "ends"} on ${day(note.expiresAt)}`;
    ok(`Pinned note of ${note.project}, ${when}:\n\n${note.content}`);
  } else if (!onStore && !incomplete) {
    ok(
      "This machine does not keep its brain in the store yet, and a pinned note is kept there only.",
    );
    const { emitNextStep } = await import("../../advisory-rail.ts");
    emitNextStep("migration-available", {
      command: "brain",
      argv: ["pinned-note", ...argv],
      jsonRequested: json,
    });
  } else if (owner === null) {
    ok("This folder belongs to no project, so it has no pinned note.");
  } else if (!owner.certain) {
    ok("The git remote of this project is no certain address, so it has no pinned note.");
  } else if (!incomplete) {
    ok(`The project ${owner.key.project} has no pinned note.`);
  }
  if (incomplete) ok(INCOMPLETE_LINE);
  if (sharedNotes(vault).length > 0) {
    ok(`A shared note of an earlier version is kept, for no session: ${SHOW_SHARED} prints it.`);
  }
  return 0;
}

/** Why `show` has no note to print, for a program that reads its answer. */
function whyNone(
  onStore: boolean,
  owner: ReturnType<typeof noteOwnerOf>,
  incomplete: boolean,
): string {
  if (!onStore && !incomplete) return "not_on_store";
  if (owner === null) return "no_project";
  if (!owner.certain) return "ambiguous_project";
  return incomplete ? "incomplete_read" : "no_note";
}

interface ShownNote {
  readonly project: string;
  readonly partition: string;
  readonly content: string;
  readonly expiresAt: string;
  readonly ended: boolean;
}

/** The note as a session of the project gets it (`ProjectNotes.held`). */
function projectNote(key: {
  readonly project: string;
  readonly origin: string | null;
}): ShownNote | null {
  const store = configuredStore();
  if (store === null) return null;
  const held = readEntitiesOf(store).pinnedProjects.held(["private", "shared"], key);
  if (held === null || held.current.text === null) return null;
  const { text, ended } = held.current;
  return {
    project: key.project,
    partition: held.partition,
    content: text.content.trimEnd(),
    expiresAt: text.expiresAt,
    ended,
  };
}

/** One place the note of an earlier version stands in, a partition of the store or the file. */
type SharedNote =
  | {
      readonly partition: string;
      readonly authority: string;
      readonly written_at: string;
      readonly content: string;
    }
  | { readonly file: string; readonly content: string };

function sharedNotes(vault: string | null): SharedNote[] {
  const store = configuredStore();
  const held: SharedNote[] = [];
  if (store !== null) {
    const { pinned } = readEntitiesOf(store);
    for (const partition of ["shared", "private"] as const) {
      const fold = pinned.get(partition);
      const content = (fold?.content ?? "").trimEnd();
      const entry = fold?.history.find(({ record }) => record.id === fold.winner);
      if (content === "" || entry === undefined) continue;
      const written_at = new Date(ulidTime(entry.record.id)).toISOString();
      held.push({ partition, authority: entry.authority, written_at, content });
    }
  }
  const file = vault === null ? null : brainPinnedPath(vault);
  if (file !== null && existsSync(file)) {
    const content = readFileSync(file, "utf8").trimEnd();
    if (content !== "") held.push({ file, content });
  }
  return held;
}

function showShared(vault: string | null, json: boolean): number {
  const notes = sharedNotes(vault);
  const incomplete = mayMissNotes();
  if (json) {
    okJson({ notes, ...(incomplete ? { incomplete } : {}) });
    return 0;
  }
  if (incomplete) ok(INCOMPLETE_LINE);
  if (notes.length === 0) {
    if (!incomplete) ok("No shared note of an earlier version is kept.");
    return 0;
  }
  const texts = notes.map((note) => {
    const where =
      "file" in note
        ? `file ${note.file}`
        : `partition ${note.partition}, written by ${note.authority} on ${day(note.written_at)}`;
    return `Shared note of an earlier version, ${where}:\n\n${note.content}`;
  });
  ok(texts.join("\n\n"));
  return 0;
}
