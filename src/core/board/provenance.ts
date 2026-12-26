/**
 * Provenance of an Inbox candidate's evidence (change task-board, WP8;
 * design D7.1, D7.2): where a quote stands in its source, and which
 * sources and quotes are text Open Second Brain generated.
 *
 *  - **Turns.** {@link readSessionTurns} reads a session transcript on this
 *    machine through the session adapters (`src/core/brain/sessions/`), so
 *    every host format the import reads is read the same way here. A turn's
 *    index is its position in the adapter's order, from 0, and its role is
 *    the adapter's. The shipped adapters leave a tool's output out of the
 *    turns they give (a Claude tool result is a user line with no text; the
 *    other formats skip it), so a quote copied from tool output is found in
 *    no turn; a turn whose role is `tool` is generated text wherever one is
 *    given. A turn the adapter marks `inserted` (a user line the host or a
 *    model wrote: a command's expansion, a skill's body, a compaction's
 *    summary, an environment envelope) keeps the mark.
 *  - **Spans.** {@link locateQuote} checks a quote with the pledge intake's
 *    normalised match (`normalizeForQuoteComparison` and the word-boundary
 *    rule of `src/core/sources/distill/quote-spans.ts`) and gives its offsets
 *    in the normalised turn: one contiguous span, the quote itself. An
 *    ellipsis is matched as written, never as a gap between fragments
 *    (review of WP8, finding 3). A quote that differs from the turn only in
 *    line breaks, spacing and emphasis markers is found. A quote holds at
 *    least {@link QUOTE_LEAST_WORDS} word segments ({@link quoteWordCount}).
 *  - **Sub-agents.** A turn the adapter marks `sidechain` or with an
 *    `agentId` keeps the marks ({@link isDelegatedTurn}): its user-role line
 *    is the prompt another agent wrote, never the user's own turn. Only the
 *    adapters of {@link DELEGATION_MARKING_ADAPTERS} read a format that
 *    marks them; {@link readSessionTurns} names the adapter that read the
 *    turns, and a session read by any other adapter has an unknown lineage
 *    root for the corroboration ({@link marksDelegation}).
 *  - **Generated text.** A quote holding a board identity (a card's `c-`
 *    and eight characters of the key alphabet, `pledge:`, `obligation:` or
 *    `milestone:` followed by its id) is a board an assistant copied into
 *    its prose ({@link quoteHoldsBoardIdentity}). A source that is a file of
 *    the board family in the view folder (decided by `isBoardFamilyPath`),
 *    or that lies in this device's board state folder, where the HTML page
 *    and its stamp are written, is generated ({@link generatedSourceReason});
 *    a note is judged by its name and by its real path, so a link to a page
 *    of the family is generated too, and a real path that cannot be read
 *    fails closed.
 *
 * Nothing here writes anything.
 */

import { realpathSync } from "node:fs";
import { join, posix, relative } from "node:path";

import { normalizeForQuoteComparison, quoteHaystack } from "../sources/distill/quote-spans.ts";
import {
  MissingOperationError,
  readSessionDetectHead,
  requireSessionHost,
  requireViewTargetHost,
  SESSION_ADAPTER_ID,
  type SessionHost,
  type ViewTargetHost,
} from "../paths/index.ts";
import { isPathInside, isPathInsideResolved } from "../store/store-paths.ts";
import { isBoardFamilyPath } from "./board-names.ts";
import { BOARD_STREAM } from "./constants.ts";
import { inVault } from "../fs/index.ts";

/** One turn of a session transcript, as the session adapters give it. */
export interface SourceTurn {
  /** Its position in the adapter's order, from 0. */
  readonly index: number;
  readonly role: "user" | "assistant" | "system" | "tool" | "meta";
  /** The turn's flat text; empty when the turn has none. */
  readonly text: string;
  /** The host or a model wrote this text into the turn (`SessionTurn.inserted`); absent otherwise. */
  readonly inserted?: true;
  /** A sub-agent's turn (`SessionTurn.sidechain`); absent otherwise. */
  readonly sidechain?: true;
  /** The sub-agent that wrote the turn (`SessionTurn.agentId`); absent otherwise. */
  readonly agentId?: string;
}

/**
 * Whether `turn` is a sub-agent's: its user-role line is the prompt another
 * agent wrote. An empty or blank `agentId` names no agent, as the session
 * adapters drop it (review of the WP8 fixes, point 1).
 */
export function isDelegatedTurn(turn: SourceTurn): boolean {
  return turn.sidechain === true || (turn.agentId ?? "").trim() !== "";
}

/** A quote's offsets in the normalised text it was found in. */
export interface QuoteLocation {
  readonly start: number;
  readonly end: number;
}

/**
 * The session adapters whose formats mark a sub-agent's turns, by id (lead
 * ruling on the report of WP10, part A point 2). Today the Claude format
 * alone does (`isSidechain`, `agentId`); the opencode spool, Codex rollouts,
 * Hermes transcripts and Grok updates carry no such mark, so a sub-agent's
 * session there cannot be told from the user's own. The corroboration
 * counts only a session read by one of these.
 */
export const DELEGATION_MARKING_ADAPTERS: ReadonlySet<string> = new Set([
  SESSION_ADAPTER_ID.claude,
]);

/**
 * Whether `adapter`, the name of the adapter that read a session's turns,
 * reads a format that marks a sub-agent's turns. Absent, `null` or any
 * other name (one a caller made up included) marks nothing: the session's
 * lineage root is then unknown for the corroboration.
 */
export function marksDelegation(adapter: string | null | undefined): boolean {
  return adapter !== undefined && adapter !== null && DELEGATION_MARKING_ADAPTERS.has(adapter);
}

/**
 * The id of the session adapter that recognises the head of the transcript
 * at `path`, read synchronously (the intake is synchronous); `null` with no
 * path, when no shipped adapter recognises any line of the head, or when
 * the file cannot be read. The head is the bounded detection head
 * (`readSessionDetectHead`), so a transcript that opens with the metadata
 * lines current Claude Code writes is recognised. The adapter that counts
 * for the corroboration is this one, never a name a caller passes (review
 * of WP11, ruling 3).
 */
export function detectedSessionAdapter(
  path: string | undefined,
  sessions: SessionHost,
): string | null {
  const host = requireSessionHost(sessions, "detectedSessionAdapter", ["detectAdapterFromHead"]);
  if (path === undefined) return null;
  // A regular file only: a FIFO is never opened for a read (review of WP12, ruling 5).
  return host.detectAdapterFromHead(readSessionDetectHead(path))?.id ?? null;
}

/** The turns of a session transcript and the id of the adapter that read them. */
export interface SessionTurnsRead {
  readonly adapter: string;
  readonly turns: ReadonlyArray<SourceTurn>;
  /** The read was stopped (`part.stop`): turns may follow the ones here. */
  readonly cut?: true;
}

/**
 * The turns of the session transcript at `path`, read through the session
 * adapter that recognises its head, with that adapter's id; `null` when no
 * adapter does, or the file cannot be read or parsed. A host that lacks
 * the detection is refused by its name: it is no unreadable transcript.
 * With `part.until` nothing after that turn is read; with `part.stop` the
 * read ends before the first turn it answers `true` at and gives the turns
 * before it, marked `cut` (a read of a file already in memory lets no timer
 * run, so a bound on it is asked here).
 */
export async function readSessionTurns(
  path: string,
  sessions: SessionHost,
  part: {
    readonly until?: number;
    readonly stop?: () => boolean;
    /** Filled turn by turn, for a caller that may not wait for the end of the read. */
    readonly into?: SourceTurn[];
  } = {},
): Promise<SessionTurnsRead | null> {
  const host = requireSessionHost(sessions, "readSessionTurns", ["detectAdapterFromHead"]);
  try {
    const adapter = host.detectAdapterFromHead(readSessionDetectHead(path));
    if (adapter === null) return null;
    const turns = part.into ?? [];
    for await (const turn of adapter.iterate(path)) {
      if (part.stop?.() === true) return { adapter: adapter.id, turns, cut: true };
      turns.push({
        index: turns.length,
        role: turn.role,
        text: turn.text ?? "",
        ...(turn.inserted === true ? { inserted: true as const } : {}),
        ...(turn.sidechain === true ? { sidechain: true as const } : {}),
        ...(turn.agentId !== undefined ? { agentId: turn.agentId } : {}),
      });
      if (part.until !== undefined && turns.length > part.until) break;
    }
    return { adapter: adapter.id, turns };
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return null;
  }
}

/** The least number of word segments a quote holds (review of WP8, finding 2). */
export const QUOTE_LEAST_WORDS = 2;

/** Word segmentation by the Unicode rules, as the quote match uses it (dictionary-based for scripts written without spaces). */
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * The word segments of `quote` in its normalised form: the segments
 * `Intl.Segmenter` marks word-like, so punctuation and spaces count for
 * nothing, and a script written without spaces is cut by its dictionary.
 * No word list: the measure is the same in every language.
 */
export function quoteWordCount(quote: string): number {
  const normal = normalizeForQuoteComparison(quote, { lineMarkers: false });
  let words = 0;
  for (const segment of WORD_SEGMENTER.segment(normal)) {
    if (segment.isWordLike === true) words += 1;
  }
  return words;
}

/** `text` as the quote match reads it: without the marks of lists, quoted lines and emphasis. */
export function quoteForm(text: string): string {
  return normalizeForQuoteComparison(text);
}

/**
 * Where `quote` stands in `text`, both compared in the normalised form of
 * the pledge intake: one contiguous span of the normalised text whose two
 * ends fall on word boundaries; `null` when it does not occur there. An
 * ellipsis in the quote is matched as written, never as a gap between
 * fragments (review of WP8, finding 3), so the span is the quote itself.
 */
export function locateQuote(quote: string, text: string): QuoteLocation | null {
  const haystack = quoteHaystack(normalizeForQuoteComparison(text));
  const needle = normalizeForQuoteComparison(quote, { lineMarkers: false });
  if (needle.length === 0) return null;
  const fits = (at: number): boolean =>
    haystack.isWordBoundary(at) && haystack.isWordBoundary(at + needle.length);
  let at = haystack.normalized.indexOf(needle);
  while (at !== -1 && !fits(at)) at = haystack.normalized.indexOf(needle, at + 1);
  return at === -1 ? null : { start: at, end: at + needle.length };
}

/** A card's short identity: `c-` and eight characters of the card key alphabet. */
const CARD_IDENTITY_IN_TEXT_RE = /(?<![\p{L}\p{N}_-])c-[0-9a-hjkmnp-tv-z]{8}(?![\p{L}\p{N}_])/iu;

/** A projected item's identity: its kind, a colon and the id, with no space between. */
const PROJECTED_IDENTITY_IN_TEXT_RE = /(?<![\p{L}\p{N}_-])(?:pledge|obligation|milestone):\S/iu;

/** Whether `quote` holds a board identity, the mark of a board copied into prose (design D7.2). */
export function quoteHoldsBoardIdentity(quote: string): boolean {
  const text = quote.normalize("NFC");
  return CARD_IDENTITY_IN_TEXT_RE.test(text) || PROJECTED_IDENTITY_IN_TEXT_RE.test(text);
}

/** A vault-relative path in POSIX form, or `null` when it leaves the vault or is absolute. */
export function vaultRelativePath(path: string): string | null {
  const posixPath = path.replaceAll("\\", "/");
  if (posixPath.startsWith("/") || /^[A-Za-z]:/.test(posixPath)) return null;
  const normal = posix.normalize(posixPath).replace(/\/+$/, "");
  if (normal === "" || normal === "." || normal === ".." || normal.startsWith("../")) return null;
  return normal;
}

/** Where the generated-source check looks: the vault, its machine config and this device's state. */
export interface GeneratedSourceScope {
  readonly vault: string | null;
  readonly configPath?: string;
  /** This device's state folder of the store, where the board's HTML page lives; `null` with no store. */
  readonly deviceStateDir: string | null;
}

/**
 * Why the note at the vault-relative `note`, or the file at the absolute
 * `path`, is text Open Second Brain generated; `null` when it is not. The
 * view folder is placed as the vault guard places it; when the machine
 * config cannot be read, a note is judged generated (fail closed: a
 * rendered page cannot be told apart).
 */
export function generatedSourceReason(
  source: { readonly note?: string; readonly path?: string },
  scope: GeneratedSourceScope,
  viewTargets: ViewTargetHost,
): string | null {
  const viewHost = requireViewTargetHost(viewTargets, "generatedSourceReason", [
    "configuredViewTargetDir",
  ]);
  const stateBoard =
    scope.deviceStateDir === null ? null : join(scope.deviceStateDir, BOARD_STREAM);
  if (
    source.path !== undefined &&
    stateBoard !== null &&
    isPathInsideResolved(source.path, stateBoard, process.platform)
  ) {
    return `${source.path} is in this device's board folder, where the board's HTML page is written`;
  }
  if (scope.vault === null) return null;
  // A file given by its path that lies in the vault is judged as the note it is.
  const note =
    source.note ??
    (source.path !== undefined && isPathInsideResolved(source.path, scope.vault, process.platform)
      ? vaultRelativePath(relative(scope.vault, source.path))
      : null);
  if (note === null || note === undefined) return null;
  let viewDir: string | null;
  try {
    viewDir = viewHost.configuredViewTargetDir(scope.configPath);
  } catch (err) {
    return (
      `the machine config cannot be read, so ${note} cannot be told apart from a ` +
      `rendered board page (${err instanceof Error ? err.message : String(err)})`
    );
  }
  const viewRel = inVault(scope.vault, viewDir);
  if (viewRel !== null && isBoardFamilyPath(viewRel, note)) {
    return `${note} is a page of the rendered board`;
  }
  return realPathReason(note, scope.vault, viewDir, stateBoard);
}

/**
 * Why the note `note` is generated by where it really is (review of WP8,
 * finding 7): a link whose target is a file of the board family in the view
 * folder, or lies in this device's board folder. A note that does not
 * exist reads nothing and is left to the read; a real path that cannot be
 * read otherwise fails closed.
 */
function realPathReason(
  note: string,
  vault: string,
  viewDir: string | null,
  stateBoard: string | null,
): string | null {
  let real: string;
  try {
    real = realpathSync(join(vault, ...note.split("/")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    return (
      `the real path of ${note} cannot be read, so it cannot be told apart from a ` +
      `rendered board page (${err instanceof Error ? err.message : String(err)})`
    );
  }
  if (stateBoard !== null && isPathInsideResolved(real, stateBoard, process.platform)) {
    return `${note} leads into this device's board folder, where the board's HTML page is written`;
  }
  if (viewDir === null) return null;
  let realView = viewDir;
  try {
    realView = realpathSync(viewDir);
  } catch {
    // A view folder that does not exist holds no page.
  }
  if (!isPathInside(real, realView, process.platform)) return null;
  const rel = relative(realView, real).replaceAll("\\", "/");
  return isBoardFamilyPath("", rel)
    ? `${note} leads to ${rel}, a page of the rendered board`
    : null;
}
