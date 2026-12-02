/**
 * The projects of the pulse board (design D1, D4; spec `pulse-board`
 * "An item is named by a token", "A project is an association or a
 * repository, and everything else is outside projects").
 *
 * A project is the `pulse-project` record a project's first write
 * appends: its key (the name under the scoped-rule key rule), an id the
 * writer mints, its name, its origin and the letters its tokens carry.
 * The fold resolves the identity, so every machine shows the same result
 * from the same records:
 *
 *  - a project's canonical id is the `id` of the record first in record
 *    order for its key; every `id` a record of that key carries resolves
 *    to it, so two machines that mint one project before they sync end
 *    with one project;
 *  - letters are held by the first project, in record order, that claims
 *    them; a later project claiming letters already held takes
 *    {@link proposeLetters} of its name with every held set taken;
 *  - a rename (design D3) gives a project new letters when it still holds
 *    the ones it renames from and no other project holds or held the new
 *    ones; the old letters stay reserved to it, and of two renames of one
 *    project the first in record order holds. The letters the other one
 *    asked for were shown on the machine that wrote it, so they stay
 *    spellings of the project's items and reserved to it too, unless
 *    another project held them first.
 *
 * "Outside projects" has no record: its id is the fixed `outside` and its
 * letters are `q`, which no project takes.
 */

import type { PulseProjectOrigin } from "./constants.ts";

/** A project after the fold. */
export interface FoldedProject {
  /** The canonical id: the id of the first record of its key. */
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly origin: PulseProjectOrigin;
  /** The letters its tokens carry. */
  readonly letters: string;
  /**
   * The letters it held before, and the ones a rename of it asked for and
   * lost to another rename, oldest first (design D3): the former spellings
   * of its items, and reserved to it unless another project held them
   * first.
   */
  readonly former: ReadonlyArray<string>;
  /** The renames of it the fold did not apply, in record order: another rename held first. */
  readonly renamesNotApplied: ReadonlyArray<{ readonly letters: string; readonly was: string }>;
}

/** The fields of a valid `pulse-rename` body the fold reads. */
export interface RenameRecordBody {
  readonly project_id: string;
  readonly letters: string;
  readonly was: string;
}

/** A project as the fold builds it: its letters change with each rename applied. */
interface ProjectAcc {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly origin: PulseProjectOrigin;
  letters: string;
  readonly former: string[];
  readonly renamesNotApplied: Array<{ readonly letters: string; readonly was: string }>;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const VOWELS: ReadonlySet<string> = new Set("aeiou");
/** The letters that replace a taken proposal's last letter, in order (design D1). */
const LAST_LETTERS = "xzvwj";
/** The proposal of a name that holds no ASCII letter: the first letters of "project". */
const NO_LETTERS = "pr";
const MIN_LETTERS = 2;
const MAX_LETTERS = 4;

/** The words of a name: its runs of ASCII letters, marks dropped, lower-cased. */
function wordsOf(name: string): string[] {
  const folded = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return folded.split(/[^a-z]+/).filter((w) => w !== "");
}

/**
 * The first proposal for a name: the initials of its words, three when it
 * has three words or more, else two; one word is padded from its own
 * letters, the first consonant after its first letter first, then the
 * next letter, then `x`.
 */
function firstProposal(name: string): string {
  const words = wordsOf(name);
  if (words.length === 0) return NO_LETTERS;
  const length = words.length >= 3 ? 3 : MIN_LETTERS;
  let out = words
    .slice(0, length)
    .map((w) => w[0]!)
    .join("");
  if (out.length < MIN_LETTERS) {
    const rest = words[0]!.slice(1).split("");
    const pad = rest.find((c) => !VOWELS.has(c)) ?? rest[0] ?? "x";
    out += pad;
  }
  return out.slice(0, MAX_LETTERS);
}

/**
 * Every candidate after the first proposal, in order: its last letter
 * replaced by each of `x`, `z`, `v`, `w`, `j`; each pair of its first
 * letter and a letter `a` to `z`, skipping `q`; then, so the list never
 * runs out, every pair, then every set of three and of four letters in
 * lexical order.
 */
function* candidatesOf(proposal: string): Generator<string> {
  yield proposal;
  for (const c of LAST_LETTERS) yield proposal.slice(0, -1) + c;
  const first = proposal[0]!;
  for (const c of ALPHABET) if (c !== "q") yield first + c;
  for (let length = MIN_LETTERS; length <= MAX_LETTERS; length++) {
    const total = ALPHABET.length ** length;
    for (let i = 0; i < total; i++) {
      let out = "";
      for (let rest = i, k = 0; k < length; k++, rest = Math.floor(rest / ALPHABET.length)) {
        out = ALPHABET[rest % ALPHABET.length]! + out;
      }
      yield out;
    }
  }
}

/**
 * The letters proposed for a project named `name` when the letters in
 * `taken` are held (design D1): the first candidate not taken. A pure
 * function, used by the write path for a project's first record and by
 * the fold for a project whose claimed letters another project holds.
 */
export function proposeLetters(name: string, taken: Iterable<string>): string {
  const held = new Set(taken);
  for (const candidate of candidatesOf(firstProposal(name))) {
    if (!held.has(candidate)) return candidate;
  }
  // Unreachable: no board holds every set of two to four letters.
  throw new Error("every set of letters is taken");
}

/** The fields of a valid `pulse-project` body the fold reads. */
export interface ProjectRecordBody {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly origin: PulseProjectOrigin;
  readonly letters: string;
}

/**
 * The projects of the board as their records are folded, in record order:
 * project records and renames (design D1, D3). Every set of letters a
 * project holds or held is reserved to it: a later project that claims
 * one takes {@link proposeLetters} of its name with every reserved set
 * taken, and a rename to one is not applied.
 */
export class PulseProjects {
  readonly #byKey = new Map<string, ProjectAcc>();
  readonly #byId = new Map<string, ProjectAcc>();
  /** Every set of letters a project holds or held, with the key of that project. */
  readonly #owner = new Map<string, string>();

  /**
   * Fold one valid project record. Returns why it is rejected (its id
   * already names a project of another key), or `null`.
   */
  add(body: ProjectRecordBody): string | null {
    const named = this.#byId.get(body.id);
    if (named !== undefined && named.key !== body.key) {
      return `repeats the id ${body.id} of project ${named.key}`;
    }
    const known = this.#byKey.get(body.key);
    if (known !== undefined) {
      this.#byId.set(body.id, known);
      return null;
    }
    const letters = this.#owner.has(body.letters)
      ? proposeLetters(body.name, this.#owner.keys())
      : body.letters;
    const project: ProjectAcc = {
      id: body.id,
      key: body.key,
      name: body.name,
      origin: body.origin,
      letters,
      former: [],
      renamesNotApplied: [],
    };
    this.#byKey.set(body.key, project);
    this.#byId.set(body.id, project);
    this.#owner.set(letters, body.key);
    return null;
  }

  /**
   * Fold one valid rename (design D3): applied when its project still
   * holds the letters it renames from and no other project holds or held
   * the new ones. Returns why it is not applied, or `null`; one that names
   * a project the board holds is also kept on that project as not applied.
   */
  rename(body: RenameRecordBody): string | null {
    const project = this.#byId.get(body.project_id);
    if (project === undefined) return `names an unknown project ${body.project_id}`;
    const notApplied = (reason: string): string => {
      project.renamesNotApplied.push({ letters: body.letters, was: body.was });
      return reason;
    };
    if (project.letters !== body.was) {
      // It lost to another rename of the project: the machine that wrote it
      // showed the project's items by these letters, so they stay spellings
      // of those items, and reserved to the project unless another project
      // held them first (design D3).
      if (!this.#owner.has(body.letters)) this.#owner.set(body.letters, project.key);
      if (body.letters !== project.letters && !project.former.includes(body.letters)) {
        project.former.push(body.letters);
      }
      return notApplied(
        `renames project ${project.key} from ${body.was}, which it no longer holds (its letters are ${project.letters})`,
      );
    }
    const owner = this.#owner.get(body.letters);
    if (owner !== undefined && owner !== project.key) {
      return notApplied(
        `gives project ${project.key} the letters ${body.letters}, which project ${owner} holds or held`,
      );
    }
    // Never written: a rename to the letters a project holds records nothing.
    if (body.letters === project.letters) return "renames a project to the letters it holds";
    if (!project.former.includes(project.letters)) project.former.push(project.letters);
    project.letters = body.letters;
    this.#owner.set(body.letters, project.key);
    return null;
  }

  /** The project an id names, any id of its key. */
  byId(id: string): FoldedProject | undefined {
    const found = this.#byId.get(id);
    return found === undefined ? undefined : shownProject(found);
  }

  /** The project of a key. */
  byKey(key: string): FoldedProject | undefined {
    const found = this.#byKey.get(key);
    return found === undefined ? undefined : shownProject(found);
  }

  /** Every id a project record carried, mapped to its project's canonical id. */
  ids(): ReadonlyMap<string, string> {
    return new Map([...this.#byId].map(([id, project]) => [id, project.id] as const));
  }

  /** Every project, in the order of its first record. */
  list(): ReadonlyArray<FoldedProject> {
    return [...this.#byKey.values()].map(shownProject);
  }
}

/** A project as the fold shows it at this point: its letters, and its former ones but the ones it holds again. */
function shownProject(p: ProjectAcc): FoldedProject {
  return {
    id: p.id,
    key: p.key,
    name: p.name,
    origin: p.origin,
    letters: p.letters,
    former: p.former.filter((l) => l !== p.letters),
    renamesNotApplied: [...p.renamesNotApplied],
  };
}
