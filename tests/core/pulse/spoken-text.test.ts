/**
 * A change text written for the ear (change pulse-spoken-text; spec
 * `pulse-board` "A change text is written for the ear", "A write that
 * changes the work lines carries a sentence"; spec `pulse-trigger` "A line
 * change carries the sentence of its write").
 *
 * The owner's phone reads a change's `text` aloud, so the rule refuses
 * what reads badly (the acceptance tables, one case per row, and the rows
 * the first, the second and the third review of the change brought after
 * them, the last two of which made the rule refuse less), both sentences
 * are held to 140 code points on a new write while a longer one already
 * stored still folds, and a write that changes the session's work lines carries
 * `lines.change_text`, stored on its record and carried by the snapshot,
 * the queue and the payload. What releases before wrote is read with
 * `text` `null`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { sessionKey } from "../../../src/core/text/index.ts";
import {
  PULSE_CHANGE_TEXT_MAX,
  PULSE_LINES_SESSION_KIND,
  PULSE_SPOKEN_TEXT_MAX,
  PULSE_RAISE_KIND,
  PULSE_STREAM,
  PULSE_TRANSITION_KIND,
} from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { pulseV2BodyRejection } from "../../../src/core/pulse/records.ts";
import {
  pulseSnapshotPath,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { withChangeText, withSpokenText } from "./fixtures/change-text.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/change-context.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import {
  NO_TOKENS,
  changeTextProblem,
  firstSentence,
  spokenSummaryOf,
  spokenTextProblem,
} from "../../../src/core/pulse/text-shape.ts";
import { boardTokens } from "../../../src/core/pulse/tokens.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  astralLetters,
  ideographs,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";
import {
  foldOn,
  itemOf,
  machines,
  putRecords,
  recordsOfKind,
  recordsOn,
  snapshotOn,
  writeOn as writeOnRaw,
  writeOnBare,
  type Machine,
} from "./fixtures/machines.ts";
import {
  claimAndItem,
  closeRec,
  DAY,
  projectRec,
  raiseRec,
  ref,
  renameRec,
  renumberRec,
  sessionLinesRec,
  T0,
  transitionRec,
} from "./fixtures/records.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";
import { linesSessionRejection240 } from "./fixtures/lines-record-240-reader.ts";
import { repoProject } from "./fixtures/project.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/** The tokens of the board the refusal table is run against. */
const TOKENS: ReadonlySet<string> = new Set(["o2b4", "bc15"]);

/** What the ear rule refuses in `text`, as its message; `null` when the text passes. */
const refusalOf = (text: string): string | null => changeTextProblem(text, TOKENS)?.message ?? null;

/** One row of the refusal table: the text, what the refusal names, the fragment it quotes. */
type RefusedRow = readonly [text: string, names: string, fragment: string];

/**
 * The rows a scheme makes fail today's check, which names no fragment
 * (`:\/\//` was refused before this change).
 */
const BY_TODAYS_CHECK = new Set([
  "Détails sur https://github.com/example/repo",
  "Le fichier est sur ftp://example.org/file",
]);

const REFUSED: ReadonlyArray<RefusedRow> = [
  [
    "Détails sur https://github.com/example/repo",
    "holds no square bracket, no backtick and no address",
    "",
  ],
  [
    "Le fichier est sur ftp://example.org/file",
    "holds no square bracket, no backtick and no address",
    "",
  ],
  ["Écrivez à mailto:owner@example.org", "holds an address", "mailto:owner@example.org"],
  ["Rendez-vous sur www.example.org", "holds an address", "www.example.org"],
  ["Le site example.dev a été mis à jour", "holds a domain", "example.dev"],
  ["La fiche dev.example.org pointe vers un ancien serveur", "holds a domain", "dev.example.org"],
  [
    "Erreur dans src/core/pages/pulse/watch.ts",
    "holds a file path",
    "src/core/pages/pulse/watch.ts",
  ],
  ["Modification dans ~/.config/example", "holds a file path", "~/.config/example"],
  ["Le script ./scripts/release.sh a échoué", "holds a file path", "./scripts/release.sh"],
  ["Branche feat/pulse-notices prête", "holds a file path", "feat/pulse-notices"],
  ["Fichier watch.ts corrigé", "holds a file name", "watch.ts"],
  ["Réponse envoyée : owner@example.org", "holds an e-mail address", "owner@example.org"],
  ["Le point o2b4 est clos", "holds an item token", "o2b4"],
  ["Réponse =bc15 enregistrée", "holds an item token", "bc15"],
  ["Point O2B4 fermé", "holds an item token", "O2B4"],
  ["Le commit 3f9a2c1d est fusionné", "holds a hash", "3f9a2c1d"],
  ["La session sess_4f7ac00e est close", "holds an identifier", "sess_4f7ac00e"],
  [
    "Variable OPEN_SECOND_BRAIN_SESSION_ID définie",
    "holds an identifier",
    "OPEN_SECOND_BRAIN_SESSION_ID",
  ],
  ["La commande store.write() échoue", "holds a call", "store.write()"],
  ["Option --force retirée", "holds a command-line flag", "--force"],
  ["Lancez avec -rf", "holds a command-line flag", "-rf"],
  [
    "La clé 01JD3F5Q8Z0000000000000001 a expiré",
    "holds an identifier",
    "01JD3F5Q8Z0000000000000001",
  ],
  ["Le champ change_text est désormais obligatoire", "holds an identifier", "change_text"],
  [
    "Idea 550e8400-e29b-41d4-a716-446655440000 saved",
    "holds an identifier",
    "550e8400-e29b-41d4-a716-446655440000",
  ],
];

const ACCEPTED: ReadonlyArray<string> = [
  "Urgent, O2B, une question. La migration touche la vieille table des commandes : revenir en arrière ou changer le schéma ?",
  "Correctif des styles différés de la PR 149 vérifié : 12 sur 13 réussis.",
  "La version 2.4.0 est publiée, son installation vérifiée sur macOS, Ubuntu et Windows.",
  "BrainCall entend maintenant le tableau par le Wi-Fi.",
  "Serveur passé à Node.js 22 à 14:30, 2026-12-05.",
  "La version v2.5.0 est prête à sortir.",
  "Le point sur la base de données est clos : nous prenons la deuxième option.",
  "La synchronisation a pris 47 secondes",
  "Les compilations ASP.NET et Vue.js passent.",
  "Le travail sur TCP/IP et CI/CD est fini, ou reste pour demain.",
  "Vérification de GPT-5.4 et de la RTX 4080 SUPER terminée.",
  "Point o2b9 clos",
  "Release 2.5.0 is out; the old table stays.",
  "Prêt - les contrôles sont au vert, un des agents attend une réponse.",
];

describe("a change text is written for the ear: what is refused", () => {
  test.each(REFUSED.map((row) => [row[0], row] as const))(
    "%s",
    (_text, [text, names, fragment]) => {
      const problem = changeTextProblem(text, TOKENS);
      expect(problem).not.toBeNull();
      expect(problem!.field).toBe("change_text");
      expect(problem!.message).toContain(`change_text ${names}`);
      if (fragment !== "") expect(problem!.message).toContain(`(${fragment})`);
      // Every refusal of the ear rule says what to put in words instead.
      if (!BY_TODAYS_CHECK.has(text)) expect(problem!.message).toMatch(/: .* in words$/);
    },
  );
});

describe("a change text is written for the ear: what passes", () => {
  test.each(ACCEPTED)("%s", (text) => {
    expect(changeTextProblem(text, TOKENS)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The rows of the rework: what the review of the change found
// ---------------------------------------------------------------------------

/**
 * The rows the first review of the change brought: the rule as it was
 * first written refused or accepted each of them wrongly.
 */
const REWORK_REFUSED: ReadonlyArray<RefusedRow> = [
  // A file name is known by its extension, whatever the case of either.
  ["Le fichier Watch.ts est corrigé.", "holds a file name", "Watch.ts"],
  // A bare domain: whatever the case of its name, of one letter, with a long last label.
  ["La fiche Example.org est à jour.", "holds a domain", "Example.org"],
  ["Le site x.org est à jour.", "holds a domain", "x.org"],
  ["Le site example.technology est mis à jour.", "holds a domain", "example.technology"],
  // A common directory and a backslash make a path of two names.
  ["Dossier src/core corrigé", "holds a file path", "src/core"],
  ["Le dossier src\\core a été déplacé.", "holds a file path", "src\\core"],
  // A product is one only as a whole dotted word.
  ["Voir Socket.IO.example.com", "holds a domain", "Socket.IO.example.com"],
  // A dotted chain a call ends is the call's.
  ["Un appel à store.cache.write() échoue.", "holds a call", "store.cache.write()"],
];

const REWORK_ACCEPTED: ReadonlyArray<string> = [
  // A run made only of digits is a date or a fraction.
  "Échéance du 05/12/2026 confirmée",
  "Rapport pour 1/2 journée.",
  // Names with capitals are words round a slash.
  "Tests Linux/macOS/Windows passés.",
  // Three lower-case names round slashes are words too: the first review
  // took this row for a path, the second turned it (no clause counts names).
  "La compilation ios/android/web a échoué",
  // A product, however it is written.
  "La compilation de express.js passe.",
  "Nous avons comparé Node.js vs. Deno.js.",
  // An abbreviation and a version are no domain.
  "Prêt : e.g. la base, i.e. un index, 9 a.m.",
  "La version 2.5.0.1 est sortie.",
];

describe("the rows of the rework", () => {
  test.each(REWORK_REFUSED.map((row) => [row[0], row] as const))(
    "refused: %s",
    (_text, [text, names, fragment]) => {
      const problem = changeTextProblem(text, TOKENS)!;
      expect(problem.field).toBe("change_text");
      expect(problem.message).toContain(`change_text ${names} (${fragment}): `);
      expect(problem.message).toMatch(/ in words$/);
    },
  );

  test.each(REWORK_ACCEPTED)("passes: %s", (text) => {
    expect(changeTextProblem(text, TOKENS)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The rows of the second review: fewer false refusals
// ---------------------------------------------------------------------------

/**
 * The rows the second review of the change brought: the rule of the first
 * review refused each row that must pass here wrongly. A false refusal
 * blocks an agent's write, while a miss only makes the phone read a slash
 * or a dot, so where the rule is in doubt the text passes.
 */
const SECOND_REVIEW_REFUSED: ReadonlyArray<RefusedRow> = [
  // A path is known by its directory and by its extension, with no clause counting names.
  ["Erreur dans le dossier src/core/pulse", "holds a file path", "src/core/pulse"],
  ["Erreur : core/pages/pulse/watch.ts", "holds a file path", "core/pages/pulse/watch.ts"],
  // A bare domain: a last label of two letters or more.
  ["x.org", "holds a domain", "x.org"],
  ["Example.org", "holds a domain", "Example.org"],
  ["example.technology", "holds a domain", "example.technology"],
  // A label before the last that holds a letter makes no version.
  ["1password.com", "holds a domain", "1password.com"],
];

const SECOND_REVIEW_ACCEPTED: ReadonlyArray<string> = [
  // A hyphen counts in the names after the first only.
  "Wi-Fi/Bluetooth",
  "GPT-5.4/Claude",
  // No clause counts the names.
  "La compilation web/desktop/mobile a échoué.",
  "dev/stage/prod",
  "km/m/mm",
  // A last label of one letter is no domain: no top-level domain has one.
  "Shipped to the U.S. market.",
  "Ph.D.",
  "a.k.a.",
  "J.R.",
  "X.Y.Z",
  // Digits before the last label make a version.
  "La version 2.5.0.beta est assemblée.",
  "Version 1.2.rc prête.",
];

describe("the rows of the second review", () => {
  test.each(SECOND_REVIEW_REFUSED.map((row) => [row[0], row] as const))(
    "refused: %s",
    (_text, [text, names, fragment]) => {
      const problem = changeTextProblem(text, TOKENS)!;
      expect(problem.field).toBe("change_text");
      expect(problem.message).toContain(`change_text ${names} (${fragment}): `);
      expect(problem.message).toMatch(/ in words$/);
    },
  );

  test.each(SECOND_REVIEW_ACCEPTED)("passes: %s", (text) => {
    expect(changeTextProblem(text, TOKENS)).toBeNull();
  });
});

/** The boundary of each clause the second review changed, with inputs round the rows it named. */
describe("what the second review changed in the rule", () => {
  test("a hyphen makes a path in a name after the first only: in the first name it is a word", () => {
    // The first name is often a product.
    for (const text of [
      "Le tableau passe par Wi-Fi/Bluetooth.",
      "Nous avons comparé GPT-5.4/Claude.",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // After the first name a hyphen is a path, while the first name is not all capitals.
    expect(refusalOf("Branche releases/pulse-notices prête")).toBe(
      "change_text holds a file path (releases/pulse-notices): name the file in words",
    );
    expect(changeTextProblem("A TCP/IP-based fix.", TOKENS)).toBeNull();
    // An underscore in the first name still makes a path.
    expect(refusalOf("Mise à jour de my_module/lib")).toContain(
      "holds a file path (my_module/lib)",
    );
  });

  test("no clause counts the names: a path is known by how it opens, a backslash, a directory or an extension", () => {
    for (const text of ["png/jpg/webp", "a/b/c", "client/server", "ios/android/web"])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // Three names are a path by their first one, two by the extension of the last.
    expect(refusalOf("Erreur dans le dossier src/core/pulse")).toBe(
      "change_text holds a file path (src/core/pulse): name the file in words",
    );
    expect(refusalOf("Erreur : core/pages/pulse/watch.ts")).toBe(
      "change_text holds a file path (core/pages/pulse/watch.ts): name the file in words",
    );
    // A path that starts from here or home is one of any two names.
    expect(refusalOf("Corrigé dans ./notes")).toContain("holds a file path (./notes)");
  });

  test("a bare domain needs a last label of two letters or more: no top-level domain has one letter", () => {
    // One letter passes, bare and in a sentence, whatever its case.
    for (const text of ["x.o", "U.S.A.", "P.S. terminé", "The build ships to the U.S. market."])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // Two letters are a domain, whatever stands before them.
    expect(refusalOf("Le site x.org est à jour")).toBe(
      "change_text holds a domain (x.org): name the site in words",
    );
    expect(refusalOf("x.uk")).toBe("change_text holds a domain (x.uk): name the site in words");
    // A last label of one letter is no domain, but a file extension still: a file name is looked up first.
    expect(refusalOf("Fichier main.c corrigé")).toBe(
      "change_text holds a file name (main.c): name the file in words",
    );
  });

  test("digits before the last label make a version, never a domain; a letter among them makes a name", () => {
    for (const text of ["Construit en 12.rc.", "La 2.5.0.BETA est sortie."])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    expect(refusalOf("1password.com")).toBe(
      "change_text holds a domain (1password.com): name the site in words",
    );
  });

  test("no list of abbreviations stands: etc. and vs. never make a dotted name, and a one-letter label passes by the rule", () => {
    // `etc.` and `vs.` close with their only dot, and a dotted name has a label after a dot.
    for (const text of [
      "etc.",
      "Tests, compilation, etc.",
      "vs.",
      "Node.js vs. Deno.js",
      "A vs. B.",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // `e.g.`, `i.e.`, `a.m.` and `p.m.` end in a label of one letter.
    for (const text of ["e.g.", "E.g.", "i.e.", "I.e.", "9 a.m.", "5 p.m.", "10 A.M."])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The rows of the third review: initials and the dot of a sentence
// ---------------------------------------------------------------------------

/**
 * The rows the third review of the change brought: the rule of the second
 * review took a set of initials for a file name (`J.C.`, `D.C.`, `M.H.`),
 * and the dot that closes a sentence hid the extension of a path's last
 * name, so the path was reported as a file name and quoted with the dot.
 */
const THIRD_REVIEW_REFUSED: ReadonlyArray<RefusedRow> = [
  // The dot that closes the sentence is no part of the path: it is named whole, without it.
  ["Correction de core/pages/pulse/watch.ts.", "holds a file path", "core/pages/pulse/watch.ts"],
  ["Erreur dans le dossier src/core/pulse.", "holds a file path", "src/core/pulse"],
  // A file is still a file: initials are single capital letters, each closed by a dot.
  ["Fichier main.c corrigé.", "holds a file name", "main.c"],
  ["Le fichier Watch.ts est corrigé.", "holds a file name", "Watch.ts"],
  ["Note ajoutée au fichier README.md.", "holds a file name", "README.md"],
];

const THIRD_REVIEW_ACCEPTED: ReadonlyArray<string> = [
  // A set of initials is never a file name.
  "Release approved by J.C. Smith.",
  "Shipped to Washington, D.C.",
  "Convenu avec J.C. et M.H.",
];

describe("the rows of the third review", () => {
  test.each(THIRD_REVIEW_REFUSED.map((row) => [row[0], row] as const))(
    "refused: %s",
    (_text, [text, names, fragment]) => {
      const problem = changeTextProblem(text, TOKENS)!;
      expect(problem.field).toBe("change_text");
      expect(problem.message).toContain(`change_text ${names} (${fragment}): `);
      expect(problem.message).toMatch(/ in words$/);
    },
  );

  test.each(THIRD_REVIEW_ACCEPTED)("passes: %s", (text) => {
    expect(changeTextProblem(text, TOKENS)).toBeNull();
  });
});

/** The boundary of each clause the third review changed, with inputs round the rows it named. */
describe("what the third review changed in the rule", () => {
  test("initials are single capital letters, each closed by a dot of the text: never a file name, a site or a path", () => {
    // The last letter may be a file extension (`c` of `J.C.`, `h` of `M.H.`) or none (`U.S.`).
    for (const text of [
      "Shipped to the U.S. market.",
      "Convenu avec le bureau U.S.A. ce matin.",
      // At the end of the sentence the dot closes both.
      "La version est approuvée par J.C.",
      "Convenu : J.C., M.H. et le groupe.",
      // A run they close is no path by its extension.
      "Convenu avec J.C./M.H.",
      "Fichier utils/J.C. vérifié",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // Without the closing dot, in lower case, or with a longer name it is a file.
    for (const [text, name] of [
      // The same names without the dot are files, as before: in a run too, each name for its own.
      ["Mise à jour de utils/M.H", "utils/M.H"],
      ["Fichiers M.H/J.C vérifiés", "M.H/J.C"],
      ["Fichiers M.H/J.C. vérifiés", "M.H/J.C"],
    ] as const)
      expect(refusalOf(text), text).toContain(`holds a file path (${name})`);
    for (const [text, name] of [
      ["Fichier J.C ajouté.", "J.C"],
      ["Le fichier j.c. est ajouté.", "j.c"],
      ["Le fichier J.c. est ajouté.", "J.c"],
      ["Le fichier A.c a été ajouté.", "A.c"],
      ["Fichier Readme.md ajouté.", "Readme.md"],
    ] as const)
      expect(refusalOf(text), text).toBe(
        `change_text holds a file name (${name}): name the file in words`,
      );
  });

  test("the dot that closes a sentence is no part of a path: the category and the fragment are the path's", () => {
    // The dot hid the extension, so the path was reported as a file name.
    expect(refusalOf("Correction de core/pages/pulse/watch.ts.")).toBe(
      "change_text holds a file path (core/pages/pulse/watch.ts): name the file in words",
    );
    expect(refusalOf("Correction de core/pulse/Node.js.")).toBe(
      "change_text holds a file path (core/pulse/Node.js): name the file in words",
    );
    // A path known by its directory was quoted with the dot.
    expect(refusalOf("Erreur dans le dossier src/core/pulse.")).toBe(
      "change_text holds a file path (src/core/pulse): name the file in words",
    );
    // Several dots close a sentence alike.
    expect(refusalOf("Erreur dans src/core...")).toBe(
      "change_text holds a file path (src/core): name the file in words",
    );
    // Only the end of a run is closed: a dot inside it stands in the name, as before.
    expect(refusalOf("Fichier a.ts./x vérifié")).toBe(
      "change_text holds a file name (a.ts): name the file in words",
    );
  });

  test("the dot that closes a sentence is no part of what is refused: no fragment ends in it, and every row refuses the same without it", () => {
    const refused = [
      ...REFUSED,
      ...REWORK_REFUSED,
      ...SECOND_REVIEW_REFUSED,
      ...THIRD_REVIEW_REFUSED,
      ...FOURTH_REVIEW_REFUSED,
    ];
    for (const [text] of refused) {
      const message = refusalOf(text)!;
      const fragment = /\(([^)]*)\): /.exec(message)?.[1];
      // A last name made of dots (`src/..`, `lib/.`) is the path's own and ends in a dot.
      const ownDots = fragment !== undefined && /[\\/]\.+$/.test(fragment);
      if (fragment !== undefined && !ownDots)
        expect(fragment.endsWith("."), `${text}: ${fragment}`).toBe(false);
      // The same sentence with its dot names the same fragment.
      if (!text.endsWith(".")) expect(refusalOf(`${text}.`), text).toBe(message);
    }
    const accepted = [
      ...ACCEPTED,
      ...REWORK_ACCEPTED,
      ...SECOND_REVIEW_ACCEPTED,
      ...THIRD_REVIEW_ACCEPTED,
      ...FOURTH_REVIEW_ACCEPTED,
    ];
    for (const text of accepted)
      if (!text.endsWith(".")) expect(changeTextProblem(`${text}.`, TOKENS), text).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The rows of the fourth review: a product round a slash, and a dot of the path
// ---------------------------------------------------------------------------

/**
 * The rows the fourth review of the change brought: the dot that closes a
 * sentence was taken off a run before its last name was looked at, so the
 * extension of a product (`Python/Node.js.`) made a path, and a last name
 * made of dots (`src/..`, `lib/.`) was cut off the path it closes.
 */
const FOURTH_REVIEW_REFUSED: ReadonlyArray<RefusedRow> = [
  // A file path is still a path: its last name holds a file extension.
  ["core/pages/pulse/watch.ts.", "holds a file path", "core/pages/pulse/watch.ts"],
  // A product behind two names is a file in a folder: a run of three names keeps its extension for a sign.
  ["core/pulse/Node.js.", "holds a file path", "core/pulse/Node.js"],
  // A last name made of dots is the path's own: the dot of the sentence does not take it off.
  ["Dossier src/.. vérifié avant le démarrage.", "holds a file path", "src/.."],
  ["Checked directory lib/. before restarting.", "holds a file path", "lib/."],
];

const FOURTH_REVIEW_ACCEPTED: ReadonlyArray<string> = [
  // Two names round a slash, one of them a product: a pair of technologies, not a path.
  "Prise en charge de Python/Node.js ajoutée.",
  "The integration supports Python/Node.js.",
  "Lien Python/Deno.js mis à jour.",
  "Python/Node.js",
];

describe("the rows of the fourth review", () => {
  test.each(FOURTH_REVIEW_REFUSED.map((row) => [row[0], row] as const))(
    "refused: %s",
    (_text, [text, names, fragment]) => {
      const problem = changeTextProblem(text, TOKENS)!;
      expect(problem.field).toBe("change_text");
      expect(problem.message).toContain(`change_text ${names} (${fragment}): `);
      expect(problem.message).toMatch(/ in words$/);
    },
  );

  test.each(FOURTH_REVIEW_ACCEPTED)("passes: %s", (text) => {
    expect(changeTextProblem(text, TOKENS)).toBeNull();
  });
});

/** The boundary of each clause the fourth review changed, with inputs round the rows it named. */
describe("what the fourth review changed in the rule", () => {
  test("a product is no sign of a path in a run of two names, whatever its place and case", () => {
    for (const text of [
      "Node.js/Python comparés.",
      "Nous avons comparé node.js/vue.js.",
      "Le serveur repose sur ASP.NET/Socket.IO.",
      "Wi-Fi/Node.js vérifiés.",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // Every other sign of a path stands: a directory, an opening slash, an underscore.
    for (const [text, path] of [
      ["Mise à jour de src/Node.js", "src/Node.js"],
      ["Le fichier /Node.js/Python est vérifié", "/Node.js/Python"],
      ["Branche my_mod/Node.js prête", "my_mod/Node.js"],
      // A run of three names holds a product for a file.
      ["Mise à jour de core/pulse/Node.js.", "core/pulse/Node.js"],
      ["Mise à jour de Python/Node.js/Deno.", "Python/Node.js/Deno"],
    ] as const)
      expect(refusalOf(text), text).toBe(
        `change_text holds a file path (${path}): name the file in words`,
      );
  });

  test("the dot that closes a sentence comes off a run only after a name that is not made of dots", () => {
    // The dots are the path's own, inside the sentence and at its end.
    expect(refusalOf("Dossier src/.. vérifié avant le démarrage.")).toBe(
      "change_text holds a file path (src/..): name the file in words",
    );
    expect(refusalOf("Checked directory lib/. before restarting.")).toBe(
      "change_text holds a file path (lib/.): name the file in words",
    );
    expect(refusalOf("Passage à ../lib/. fait")).toBe(
      "change_text holds a file path (../lib/.): name the file in words",
    );
    // After a name that is not made of dots the dot still comes off.
    for (const [text, path] of [
      ["Correction de core/pages/pulse/watch.ts.", "core/pages/pulse/watch.ts"],
      ["Erreur dans le dossier src/core/pulse.", "src/core/pulse"],
      ["Erreur dans src/core...", "src/core"],
    ] as const)
      expect(refusalOf(text), text).toBe(
        `change_text holds a file path (${path}): name the file in words`,
      );
  });
});

/**
 * What the third review found the change's documents saying wrongly. Each
 * test is the rule's answer, which the documents now state.
 */
describe("what the third review found in the documents", () => {
  test("a call is known by its parentheses: a dotted chain without them is a domain, not a call", () => {
    expect(refusalOf("Appel store.write en échec.")).toBe(
      "change_text holds a domain (store.write): name the site in words",
    );
    expect(refusalOf("La commande store.write() échoue.")).toBe(
      "change_text holds a call (store.write()): say what it does in words",
    );
  });

  test("a file is looked up before the exceptions that make no domain: a version or a last label of one letter", () => {
    expect(refusalOf("Fichier main.c corrigé.")).toBe(
      "change_text holds a file name (main.c): name the file in words",
    );
    expect(refusalOf("Le script 1.2.js est assemblé.")).toBe(
      "change_text holds a file name (1.2.js): name the file in words",
    );
    // The exceptions stand where the last label is no extension.
    for (const text of ["Le fichier main.x est ajouté.", "Le script 1.2.3 est construit."])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
  });

  test("an underscore makes a path while the first name is not all capitals, as a hyphen after the first does", () => {
    // Behind a first name of all capitals it is no path, and the identifier is named instead.
    expect(refusalOf("Compilation TCP/IP_based prête.")).toBe(
      "change_text holds an identifier (IP_based): name the thing in words",
    );
    expect(changeTextProblem("A TCP/IP_based fix.", TOKENS)?.message).toBe(
      "change_text holds an identifier (IP_based): name the thing in words",
    );
    expect(refusalOf("Mise à jour de my_module/lib")).toBe(
      "change_text holds a file path (my_module/lib): name the file in words",
    );
    expect(refusalOf("Branche feat/pulse-notices prête")).toBe(
      "change_text holds a file path (feat/pulse-notices): name the file in words",
    );
  });

  test("a directory name is compared as written, so its case tells a path from words", () => {
    expect(refusalOf("Dossier src/Core mis à jour")).toBe(
      "change_text holds a file path (src/Core): name the file in words",
    );
    expect(changeTextProblem("Dossier Src/core mis à jour", TOKENS)).toBeNull();
    // Whatever stands after it is not compared at all: the list holds the first name only.
    expect(changeTextProblem("Dossier x/src mis à jour", TOKENS)).toBeNull();
  });

  test("the exception of a set of initials is compared as written too: lower-case initials are a file name", () => {
    expect(changeTextProblem("Release approved by J.C. Smith.", TOKENS)).toBeNull();
    expect(changeTextProblem("Release approved by j.c. Smith.", TOKENS)?.message).toBe(
      "change_text holds a file name (j.c): name the file in words",
    );
  });
});

/** The common directory names a run of two names is a path by. */
const DIRECTORIES: ReadonlyArray<string> = [
  "src",
  "lib",
  "docs",
  "doc",
  "test",
  "tests",
  "scripts",
  "bin",
  "app",
  "apps",
  "packages",
  "config",
  "dist",
  "build",
  "node_modules",
  "etc",
  "usr",
  "var",
  "tmp",
  "home",
  "plugins",
  "skills",
  "hooks",
  "openspec",
];

/** The products a dotted name is neither a file name nor a domain as. */
const PRODUCTS: ReadonlyArray<string> = [
  "Node.js",
  "Vue.js",
  "Next.js",
  "Nuxt.js",
  "Express.js",
  "React.js",
  "Three.js",
  "D3.js",
  "Ember.js",
  "Chart.js",
  "Discord.js",
  "Deno.js",
  "ASP.NET",
  "Socket.IO",
];

describe("what the review found in the rule", () => {
  test("names round a slash: a date, a fraction and names with capitals are words", () => {
    for (const text of [
      "Échéance du 05/12/2026 confirmée",
      "Rapport pour 1/2 journée.",
      "Tests Linux/macOS/Windows passés.",
      "Travail vérifié sur macOS/Windows",
      "Total 12/13, la vitesse a gagné 3/4.",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
    // A run made only of digits is never a path, with or without a leading slash.
    expect(changeTextProblem("Point /05/12/2026 validé.", TOKENS)).toBeNull();
  });

  test("names round a slash: a common directory or a backslash make a path, and three lower-case names are words", () => {
    // No clause counts the names since the second review.
    expect(changeTextProblem("La compilation ios/android/web a échoué", TOKENS)).toBeNull();
    expect(refusalOf("Dossier src/core corrigé")).toBe(
      "change_text holds a file path (src/core): name the file in words",
    );
    expect(refusalOf("Le dossier src\\core a été déplacé.")).toBe(
      "change_text holds a file path (src\\core): name the file in words",
    );
    for (const directory of DIRECTORIES) {
      expect(refusalOf(`Dossier ${directory}/x mis à jour`), directory).toBe(
        `change_text holds a file path (${directory}/x): name the file in words`,
      );
    }
    // A name with an extension or with an underscore is a path.
    expect(refusalOf("Mise à jour de utils/strings.ts")).toContain(
      "holds a file path (utils/strings.ts)",
    );
    expect(refusalOf("Mise à jour de my_module/lib")).toContain(
      "holds a file path (my_module/lib)",
    );
  });

  test("names round a slash: a path of two names is known wherever it stands, and a hyphen counts after the first name only", () => {
    expect(refusalOf("Erreur (/etc/hosts) vérifiée")).toBe(
      "change_text holds a file path (/etc/hosts): name the file in words",
    );
    expect(refusalOf("Fichier /etc en cours de modification")).toBe(
      "change_text holds a file path (/etc): name the file in words",
    );
    expect(refusalOf("Le dossier C:\\Users\\name est lu")).toBe(
      "change_text holds a file path (C:\\Users\\name): name the file in words",
    );
    expect(refusalOf("Le dossier (C:\\Users\\name) est lu")).toContain(
      "holds a file path (C:\\Users\\name)",
    );
    // One name behind a slash is a path after white space or at the start only, as before.
    expect(changeTextProblem('Le mode "strict"/off est activé.', TOKENS)).toBeNull();
    // A hyphen in a name after the first is a path while the first name is not all capitals.
    expect(refusalOf("Branche feat/pulse-notices prête")).toContain(
      "holds a file path (feat/pulse-notices)",
    );
    expect(changeTextProblem("A TCP/IP-based fix; CI/CD-like steps.", TOKENS)).toBeNull();
  });

  test("a file name is known by its extension, whatever the case of either", () => {
    for (const name of ["Watch.ts", "WATCH.TS", "Config.YAML", "readme.Md"]) {
      expect(changeTextProblem(`Fichier ${name} corrigé.`, TOKENS)?.message, name).toBe(
        `change_text holds a file name (${name}): name the file in words`,
      );
    }
  });

  test("a product is neither a file name nor a domain: a whole dotted word, whatever its case", () => {
    for (const product of PRODUCTS)
      for (const spelling of [product, product.toLowerCase(), product.toUpperCase()])
        expect(changeTextProblem(`La compilation ${spelling} passe.`, TOKENS), spelling).toBeNull();
    // As part of a longer chain it is a domain, and the chain is named whole.
    expect(changeTextProblem("Voir Socket.IO.example.com", TOKENS)?.message).toBe(
      "change_text holds a domain (Socket.IO.example.com): name the site in words",
    );
    // A file of a product is a file.
    expect(changeTextProblem("Fichier three.min.js mis à jour", TOKENS)?.message).toContain(
      "holds a file name (three.min.js)",
    );
  });

  test("a bare domain: whatever the case of its name, of one letter, with a last label of two letters or more", () => {
    for (const [text, domain] of [
      ["La fiche Example.org est à jour.", "Example.org"],
      ["Le site x.org est à jour.", "x.org"],
      ["Le site example.technology est mis à jour.", "example.technology"],
    ] as const)
      expect(changeTextProblem(text, TOKENS)?.message, text).toBe(
        `change_text holds a domain (${domain}): name the site in words`,
      );
  });

  test("an abbreviation and a version are no domain", () => {
    for (const text of [
      "Prêt : e.g. la base, i.e. un index, 9 a.m.",
      "La réunion de 5 p.m. est reportée.",
      "E.g. prêt, I.e. bientôt.",
      "Nous avons comparé Node.js vs. Deno.js.",
      "Vérifié : tests, compilation, etc. prêt.",
      "La version 2.5.0.1 est sortie.",
      "Compilation finie : 1.2.3.4 et v2.4.0.",
    ])
      expect(changeTextProblem(text, TOKENS), text).toBeNull();
  });

  test("a dotted chain a call ends is the call's: none of its names is a domain or a file name", () => {
    expect(changeTextProblem("Un appel à store.cache.write() échoue.", TOKENS)?.message).toBe(
      "change_text holds a call (store.cache.write()): say what it does in words",
    );
    expect(changeTextProblem("Appel settings.json.load() en échec", TOKENS)?.message).toBe(
      "change_text holds a call (settings.json.load()): say what it does in words",
    );
    // Without the parentheses a chain is a dotted name, as `store.write` is: a domain.
    expect(changeTextProblem("Appel store.write en échec.", TOKENS)?.message).toBe(
      "change_text holds a domain (store.write): name the site in words",
    );
  });
});

describe("what a refusal of the ear rule says", () => {
  test("the example of the change, word for word", () => {
    expect(changeTextProblem("Erreur dans src/core/pages/pulse/watch.ts", NO_TOKENS)).toEqual({
      field: "change_text",
      message:
        "change_text holds a file path (src/core/pages/pulse/watch.ts): name the file in words",
    });
  });

  test("it names the field it is given, so the sentence of the work lines is told apart", () => {
    expect(
      changeTextProblem(
        "Erreur dans src/core/pages/pulse/watch.ts",
        NO_TOKENS,
        "lines.change_text",
      ),
    ).toEqual({
      field: "lines.change_text",
      message:
        "lines.change_text holds a file path (src/core/pages/pulse/watch.ts): name the file in words",
    });
  });

  test.each([
    [
      "an address",
      "Écrivez à mailto:owner@example.org",
      "mailto:owner@example.org",
      "say where it leads in words",
    ],
    ["a domain", "Le site example.dev a été mis à jour", "example.dev", "name the site in words"],
    ["a file name", "Fichier watch.ts corrigé", "watch.ts", "name the file in words"],
    [
      "an e-mail address",
      "Réponse envoyée : owner@example.org",
      "owner@example.org",
      "name the person in words",
    ],
    ["an item token", "Le point o2b4 est clos", "o2b4", "name the item in words"],
    ["a hash", "Le commit 3f9a2c1d est fusionné", "3f9a2c1d", "say what the commit did in words"],
    [
      "an identifier",
      "La session sess_4f7ac00e est close",
      "sess_4f7ac00e",
      "name the thing in words",
    ],
    ["a call", "La commande store.write() échoue", "store.write()", "say what it does in words"],
    ["a command-line flag", "Option --force retirée", "--force", "say what it does in words"],
  ] as const)(
    "%s: one message, quoting the fragment, saying what to put in words",
    (category, text, fragment, words) => {
      const { message } = changeTextProblem(text, TOKENS)!;
      expect(message).toBe(`change_text holds ${category} (${fragment}): ${words}`);
    },
  );

  test("one category is named: a text that breaks several rules is refused by the first of a fixed order", () => {
    const { message } = changeTextProblem(
      "Erreur dans src/core/pages/pulse/watch.ts, commit 3f9a2c1d, point o2b4",
      TOKENS,
    )!;
    expect(message).toBe(
      "change_text holds a file path (src/core/pages/pulse/watch.ts): name the file in words",
    );
    // An address comes first, an e-mail address before the path it holds, a path before a domain.
    expect(
      changeTextProblem("Réponse sur www.example.org, erreur dans src/x.ts", TOKENS)!.message,
    ).toContain("holds an address");
    expect(
      changeTextProblem("Réponse envoyée : owner@example.org, erreur dans src/x.ts", TOKENS)!
        .message,
    ).toContain("holds an e-mail address");
    expect(
      changeTextProblem("Site example.dev mis à jour, erreur dans src/x.ts", TOKENS)!.message,
    ).toContain("holds a file path (src/x.ts)");
    expect(changeTextProblem("Site example.dev, appel foo() en échec", TOKENS)!.message).toContain(
      "holds a domain",
    );
    // A call is named by itself too: a bare one, and one reached through names.
    expect(changeTextProblem("La commande foo() échoue", TOKENS)!.message).toBe(
      "change_text holds a call (foo()): say what it does in words",
    );
    expect(changeTextProblem("La commande Foo.bar.baz() échoue", TOKENS)!.message).toBe(
      "change_text holds a call (Foo.bar.baz()): say what it does in words",
    );
  });

  test("a token is refused as a whole word, whatever its case, also behind the reply sign", () => {
    expect(changeTextProblem("le point o2b45 est clos", TOKENS)).toBeNull();
    expect(changeTextProblem("no2b4 est clos", TOKENS)).toBeNull();
    expect(changeTextProblem("le point Oo2B4 est clos", TOKENS)).toBeNull();
    expect(changeTextProblem("le point BC15 est clos", TOKENS)?.message).toBe(
      "change_text holds an item token (BC15): name the item in words",
    );
    expect(changeTextProblem("(o2b4)", TOKENS)?.message).toContain("(o2b4)");
  });

  test("with no token on the board the token rule refuses nothing, and the rest of the rule stands", () => {
    expect(changeTextProblem("Le point o2b4 est clos", NO_TOKENS)).toBeNull();
    expect(
      changeTextProblem("Erreur dans src/core/pages/pulse/watch.ts", NO_TOKENS),
    ).not.toBeNull();
  });

  test("what reads well is not refused: product names, versions, times, fractions and words round a slash", () => {
    for (const text of [
      "e.g. nested lists, i.e. lists in lists, render; the meeting is at 9 a.m.",
      "A TCP/IP-based fix; CI/CD-like steps; x86/arm64 builds; 24/7 uptime; input/output.",
      "Next.js, Dockerfile and README-like notes are fine words.",
      "Total 12/13, le travail prend 3/4 de la journée, trajet client/serveur.",
    ])
      expect(changeTextProblem(text, NO_TOKENS), text).toBeNull();
    // A file the board names in capitals is still a file.
    expect(changeTextProblem("Note ajoutée au fichier README.md", NO_TOKENS)?.message).toContain(
      "holds a file name (README.md)",
    );
    expect(
      changeTextProblem("Fichier de réglages config.yaml mis à jour", NO_TOKENS)?.message,
    ).toContain("holds a file name (config.yaml)");
    expect(
      changeTextProblem("Fichier /etc/hosts en cours de modification", NO_TOKENS)?.message,
    ).toContain("holds a file path (/etc/hosts)");
    expect(changeTextProblem("Le dossier C:\\Users\\name est lu", NO_TOKENS)?.message).toContain(
      "holds a file path (C:\\Users\\name)",
    );
    expect(changeTextProblem("Dossier __pycache__ supprimé", NO_TOKENS)?.message).toContain(
      "holds an identifier (__pycache__)",
    );
  });

  test("today's checks stay, in their order, with their messages", () => {
    expect(changeTextProblem(undefined, TOKENS)?.message).toContain("change_text is required");
    expect(changeTextProblem("   ", TOKENS)?.message).toContain("change_text is required");
    expect(changeTextProblem(" moved\nagain ", TOKENS)?.message).toBe(
      "change_text must be one line",
    );
    expect(changeTextProblem("[note] moved", TOKENS)?.message).toContain("no square bracket");
    // The line break is named before the bracket: one break, one refusal.
    expect(changeTextProblem("[note]\nmoved", TOKENS)?.message).toBe(
      "change_text must be one line",
    );
    expect(changeTextProblem("moved `src` to the verb", TOKENS)?.message).toContain("no backtick");
    expect(changeTextProblem("Moved As Before", TOKENS)?.message).toContain(
      "refers to an earlier reading",
    );
    // The phrase list is English alone: a text in another language is not
    // read for such a phrase.
    expect(changeTextProblem("déplacé comme avant", TOKENS)).toBeNull();
  });
});

describe("the limit of both sentences", () => {
  test("is 140 code points on a new write: 140 pass, 141 are refused naming the limit", () => {
    expect(PULSE_CHANGE_TEXT_MAX).toBe(140);
    expect(changeTextProblem("é".repeat(140), NO_TOKENS)).toBeNull();
    expect(changeTextProblem("é".repeat(141), NO_TOKENS)).toEqual({
      field: "change_text",
      message: "change_text must hold at most 140 characters (it holds 141)",
    });
  });

  test("counts code points, not units of the encoding: a letter beyond the basic plane counts as one", () => {
    // A letter of two UTF-16 units, built from Unicode properties.
    const [astral] = astralLetters(1);
    expect(astral!.length).toBe(2);
    expect(changeTextProblem(astral!.repeat(140), NO_TOKENS)).toBeNull();
    expect(changeTextProblem(astral!.repeat(141), NO_TOKENS)).toEqual({
      field: "change_text",
      message: "change_text must hold at most 140 characters (it holds 141)",
    });
  });
});

describe("a change text that carries a private region is refused", () => {
  const MESSAGE =
    "change_text holds a private region (<private> or ***PRIVATE***); the pulse board is " +
    "shared, so keep private text out of it";

  test.each([
    "Erreur cachée dans <private>la note</private>",
    "***PRIVATE*** la clé est révoquée",
    "Secret <private>x</private> dans le texte",
  ])("%s", (text) => {
    expect(changeTextProblem(text, NO_TOKENS)).toEqual({
      field: "change_text",
      message: MESSAGE,
    });
    // The caller's field is named, so the sentence of the work lines is told apart.
    expect(changeTextProblem(text, NO_TOKENS, "lines.change_text")).toEqual({
      field: "lines.change_text",
      message: MESSAGE.replace("change_text", "lines.change_text"),
    });
  });

  test("an ordinary sentence is still accepted", () => {
    expect(
      changeTextProblem("Correction faite, les vérifications sont au vert", NO_TOKENS),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The sentence of a write that changes the work lines
// ---------------------------------------------------------------------------

const ALPHA = repoProject("alpha");
const MINUTE = 60_000;
const stores: TestStore[] = [];
let m: Machine;

/** A session of `agent-1` in `alpha`, its stamp made from `id` as the host's session id. */
const sessionIn = (id: string): PulseCaller => ({
  project: ALPHA,
  agent: "agent-1",
  session: sessionKey(id),
  authority: "agent",
});

type Ok = Extract<PulseWriteAnswer, { status: "ok" }>;
function ok(answer: PulseWriteAnswer): Ok {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

/**
 * A write on the machine, as the session `one` unless a caller is given,
 * with the sentence for the ear every change text carries where it names
 * none (the subject here is the change text).
 */
const write = (input: PulseWriteInput, caller: PulseCaller = sessionIn("one")): PulseWriteAnswer =>
  writeOnRaw(m, caller, withSpokenText(input));

/** A write exactly as given: a test of the sentence for the ear itself. */
const writeBare = (
  input: PulseWriteInput,
  caller: PulseCaller = sessionIn("one"),
): PulseWriteAnswer => writeOnBare(m, caller, input);

const handle = (): StoreHandle => openStore({ root: m.root, device: m.device });

/** The session-lines records the machine holds. */
const linesRecords = (): StoreRecord[] => recordsOfKind(m, PULSE_LINES_SESSION_KIND);

/** The snapshot on disk, as JSON holds it. */
const onDisk = (): PulseSnapshot => JSON.parse(readFileSync(pulseSnapshotPath(handle()), "utf8"));

/** The blocks of work lines of alpha on the snapshot on disk. */
const blocksOnDisk = (): Array<Record<string, unknown>> =>
  (onDisk().groups.find((g) => g.project === "alpha")?.sessions ?? []) as unknown as Array<
    Record<string, unknown>
  >;

const SENTENCE = "La compilation passe après la correction des styles";
const LONG_AGO = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

// The store fixtures are scoped to the suites that write or fold: the rows
// above only call `changeTextProblem` and need no store.
describe("the writes the sentence is checked on", () => {
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });
  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  describe("a write that changes the session's work lines carries its sentence", () => {
    test("lines without change_text are refused invalid naming lines.change_text, and nothing is written", () => {
      const answer = write({ lines: { now: "Migrating the index" } });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [
          {
            index: null,
            action: null,
            number: null,
            reason: "invalid",
            field: "lines.change_text",
          },
        ],
      });
      expect((answer as { message: string }).message).toContain("lines.change_text is required");
      expect(linesRecords()).toEqual([]);
      expect(existsSync(pulseSnapshotPath(handle()))).toBe(false);
    });

    test("a change of the same call is not recorded either: the call is refused as a whole", () => {
      const answer = write({
        lines: { now: "Migrating the index" },
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Which index?",
            waiting: "blocked",
            change_text: SENTENCE,
          },
        ],
      });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [
          {
            index: null,
            action: null,
            number: null,
            reason: "invalid",
            field: "lines.change_text",
          },
        ],
      });
      expect(linesRecords()).toEqual([]);
      expect(recordsOfKind(m, PULSE_RAISE_KIND)).toEqual([]);
    });

    test("a write that changes the lines of a block already on the board is refused without it", () => {
      ok(write({ lines: { now: "Migrating the index", change_text: SENTENCE } }));
      const before = linesRecords().length;
      expect(write({ lines: { now: "Index migrated" } })).toMatchObject({
        status: "refused",
        refusals: [{ field: "lines.change_text" }],
      });
      expect(linesRecords()).toHaveLength(before);
    });

    test("a write that clears the lines at the end of the work is refused without it, and clears them with it", () => {
      ok(
        write({
          lines: { now: "Migrating the index", recent: ["wrote the plan"], change_text: SENTENCE },
        }),
      );
      expect(write({ lines: { now: null, recent: [], next: [] } })).toMatchObject({
        status: "refused",
        refusals: [{ field: "lines.change_text" }],
      });
      expect(blocksOnDisk()[0]!["lines"]).toMatchObject({ now: "Migrating the index" });
      const cleared = ok(
        write({
          lines: {
            now: null,
            recent: [],
            next: [],
            change_text: "Travail sur cet index terminé",
          },
        }),
      );
      expect(cleared.lines).toBe("recorded");
      // The empty block leaves the board.
      expect(blocksOnDisk()).toEqual([]);
      expect(linesRecords().at(-1)!.body).toMatchObject({
        now: null,
        recent: [],
        next: [],
        text: "Travail sur cet index terminé",
      });
    });

    test("a change of an item whose sentence holds a private region is refused, and nothing is written", () => {
      const raised = ok(
        write({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Which index?",
              waiting: "blocked",
              change_text: SENTENCE,
            },
          ],
        }),
      );
      const token = raised.results[0]!.token!;
      const answer = write({
        changes: [
          {
            action: "edit",
            number: token,
            summary: "Again",
            change_text: "Correctif caché <private>dedans</private>",
          },
        ],
      });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: 0, field: "change_text" }],
      });
      expect((answer as { message: string }).message).toBe(
        "change_text holds a private region (<private> or ***PRIVATE***); the pulse board is " +
          "shared, so keep private text out of it",
      );
      expect(recordsOfKind(m, PULSE_TRANSITION_KIND)).toEqual([]);
    });

    test("a write whose sentence of the lines holds a private region is refused, and nothing is written", () => {
      const answer = write({
        lines: { now: "Migrating the index", change_text: "Secret ***PRIVATE*** dans le texte" },
      });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: null, field: "lines.change_text" }],
      });
      expect((answer as { message: string }).message).toBe(
        "lines.change_text holds a private region (<private> or ***PRIVATE***); the pulse board " +
          "is shared, so keep private text out of it",
      );
      expect(linesRecords()).toEqual([]);
      expect(existsSync(pulseSnapshotPath(handle()))).toBe(false);
    });

    test("a good sentence is accepted and stored on the record, trimmed, beside the lines it names", () => {
      const answer = ok(
        write({
          lines: {
            now: "Migrating the index",
            recent: ["wrote the plan"],
            change_text: `  ${SENTENCE}  `,
          },
        }),
      );
      expect(answer.lines).toBe("recorded");
      const [record] = linesRecords();
      // The appender adds `vault_id` to every body; nothing else stands beside the lines and the sentence.
      expect(
        Object.keys(record!.body)
          .filter((key) => key !== "vault_id")
          .toSorted(),
      ).toEqual(
        [
          "authority",
          "next",
          "now",
          "project_id",
          "recent",
          "session",
          "spoken_text",
          "text",
        ].toSorted(),
      );
      expect(record!.body).toMatchObject({
        now: "Migrating the index",
        recent: ["wrote the plan"],
        text: SENTENCE,
      });
    });

    test("a bad sentence is refused naming lines.change_text, whatever the lines", () => {
      expect(
        write({
          lines: {
            now: "Migrating the index",
            change_text: "Erreur dans src/core/pages/pulse/watch.ts",
          },
        }),
      ).toMatchObject({
        status: "refused",
        refusals: [{ index: null, field: "lines.change_text" }],
      });
      expect(
        write({
          lines: {
            now: null,
            recent: [],
            next: [],
            change_text: "é".repeat(PULSE_CHANGE_TEXT_MAX + 1),
          },
        }),
      ).toMatchObject({ status: "refused", refusals: [{ field: "lines.change_text" }] });
      expect(linesRecords()).toEqual([]);
    });

    test("a write whose lines equal the session's block answers already_recorded, with or without a sentence", () => {
      const same = { now: "Same line", recent: ["one"], next: ["two"] };
      ok(write({ lines: { ...same, change_text: SENTENCE } }));
      const before = linesRecords().length;
      expect(ok(write({ lines: same })).lines).toBe("already_recorded");
      expect(ok(write({ lines: { ...same, change_text: "Encore la même ligne" } })).lines).toBe(
        "already_recorded",
      );
      expect(linesRecords()).toHaveLength(before);
    });

    test("a sentence given with lines that change nothing is still checked, and a bad one refused", () => {
      ok(write({ lines: { now: "Same line", change_text: SENTENCE } }));
      const before = linesRecords().length;
      expect(
        write({ lines: { now: "Same line", change_text: "Le commit 3f9a2c1d est fusionné" } }),
      ).toMatchObject({
        status: "refused",
        refusals: [{ index: null, field: "lines.change_text" }],
      });
      expect(linesRecords()).toHaveLength(before);
    });

    test("a host that gives the session no identity is refused naming session first, the sentence given or not", () => {
      const none: PulseCaller = {
        project: ALPHA,
        agent: "agent-1",
        session: null,
        authority: "agent",
      };
      for (const lines of [{ now: "No identity" }, { now: "No identity", change_text: SENTENCE }]) {
        const answer = write({ lines }, none);
        expect(answer).toMatchObject({ status: "refused", refusals: [{ field: "session" }] });
      }
      expect(linesRecords()).toEqual([]);
    });

    test("the sentence of the work lines and of an item are held to the token rule against the board", () => {
      const raised = ok(
        write({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Which database?",
              waiting: "blocked",
              change_text: "Il faut choisir la base avant de construire cet index",
            },
          ],
        }),
      );
      const token = raised.results[0]!.token!;
      expect(token).toMatch(/^[a-z]+[0-9]+$/);
      const lines = write({
        lines: {
          now: "Migrating the index",
          change_text: `Le point ${token} est clos, cet index se construit`,
        },
      });
      expect(lines).toMatchObject({
        status: "refused",
        refusals: [{ index: null, field: "lines.change_text" }],
      });
      expect((lines as { message: string }).message).toBe(
        `lines.change_text holds an item token (${token}): name the item in words`,
      );
      const item = write({
        changes: [
          {
            action: "edit",
            number: token,
            deadline: "2026-12-24",
            change_text: `Le point ${token} attend une réponse`,
          },
        ],
      });
      expect(item).toMatchObject({
        status: "refused",
        refusals: [{ index: 0, field: "change_text" }],
      });
      expect((item as { message: string }).message).toBe(
        `change_text holds an item token (${token}): name the item in words`,
      );
      // Named in words, both are accepted.
      expect(
        write({
          lines: {
            now: "Migrating the index",
            change_text: "Le point de la base de données est clos, cet index se construit",
          },
        }).status,
      ).toBe("ok");
    });
  });

  describe("the tokens the rule knows", () => {
    test("are the tokens of the items on the board now; a number 2.2.0 gave reads as a number and is none", () => {
      ok(
        write({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "One",
              waiting: "blocked",
              change_text: "Première question soulevée pour vérifier la règle",
            },
            {
              action: "raise",
              kind: "question",
              summary: "Two",
              waiting: "blocked",
              change_text: "Deuxième question soulevée pour vérifier la règle",
            },
          ],
        }),
      );
      expect([...boardTokens(foldOn(m))]).toEqual(["al1", "al2"]);
      // An item 2.2.0 numbered, numbered 3 in its group: `3` reads as a number.
      putRecords(
        m,
        claimAndItem({ at: Date.now(), project: "alpha", summary: "An old question", n: 3 })
          .records,
      );
      expect(foldOn(m).rejected).toEqual([]);
      expect([...foldOn(m).items.values()].map((i) => i.number).toSorted()).toEqual([
        "3",
        "al1",
        "al2",
      ]);
      expect([...boardTokens(foldOn(m))]).toEqual(["al1", "al2"]);
      // The board shows a 2.2.0 number in a sentence as a number.
      expect(
        write({ lines: { now: "Working", change_text: "Point 3 clos, le travail continue" } })
          .status,
      ).toBe("ok");
    });

    test("an item that left the board takes its token out of the set", () => {
      const raised = ok(
        write({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Short lived",
              waiting: "blocked",
              change_text: "Courte question soulevée pour vérifier la règle",
            },
          ],
        }),
      );
      const token = raised.results[0]!.token!;
      expect([...boardTokens(foldOn(m))]).toEqual([token]);
      ok(
        write({
          changes: [
            {
              action: "close",
              number: token,
              keep_until: LONG_AGO,
              change_text: "Courte question close",
            },
          ],
        }),
      );
      // A later write of the board appends the archive the fold shows as due.
      ok(write({ lines: { now: "Moving on", change_text: "Le travail continue" } }));
      expect([...boardTokens(foldOn(m))]).toEqual([]);
      expect(
        write({ lines: { now: "On", change_text: `Le point ${token} a quitté le tableau` } })
          .status,
      ).toBe("ok");
    });
  });

  // ---------------------------------------------------------------------------
  // Records and the fold
  // ---------------------------------------------------------------------------

  describe("the session-lines record", () => {
    const body = {
      project_id: "01JD3F5Q8Z0000000000000000",
      session: "a-session",
      now: "Working",
      recent: [],
      next: [],
      authority: "agent",
    };

    test("a record without text, as releases before 2.5.0 wrote it, is valid, and one with a text too", () => {
      expect(pulseV2BodyRejection(PULSE_LINES_SESSION_KIND, body)).toBeNull();
      expect(
        pulseV2BodyRejection(PULSE_LINES_SESSION_KIND, { ...body, text: "Le travail avance" }),
      ).toBeNull();
      // The limit binds new writes only: a validator asks for a non-empty string.
      expect(
        pulseV2BodyRejection(PULSE_LINES_SESSION_KIND, { ...body, text: "é".repeat(180) }),
      ).toBeNull();
    });

    test.each([[null], [""], [42], [["a"]]])("a record whose text is %j is rejected", (text) => {
      expect(pulseV2BodyRejection(PULSE_LINES_SESSION_KIND, { ...body, text })).toBe(
        "text is invalid",
      );
    });

    test("a record without text folds, and its block, the snapshot and the line change carry text null", () => {
      const projectId = ref(T0 - MINUTE);
      putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
      expect(
        refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 }).changes,
      ).toEqual({
        changes: [],
        line_changes: [],
        project_changes: [],
      });
      const at = T0 + MINUTE;
      putRecords(m, [
        sessionLinesRec({ at, project_id: projectId, session: "a-session", now: "Working" }),
      ]);
      const block = foldOn(m, T0 + 2 * MINUTE).groups.get("alpha")!.sessions[0]!;
      expect(block.text).toBe(null);
      const result = refreshPulse(handle(), {
        view: PULSE_VIEW_OPERATIONS,
        now: () => T0 + 2 * MINUTE,
      });
      expect(result.changes.line_changes).toEqual([
        {
          project: "alpha",
          project_name: null,
          project_spoken_name: "alpha",
          session: "a-session",
          now: "Working",
          recent: [],
          next: [],
          text: null,
          spoken_text: null,
          spoken: null,
          language: null,
          origin: "local",
          at: new Date(at).toISOString(),
        },
      ]);
      expect(blocksOnDisk()[0]!["text"]).toBeNull();
    });

    test("the block keeps the sentence of the record that set its lines, and the snapshot writes it", () => {
      ok(write({ lines: { now: "Working", change_text: SENTENCE } }));
      expect(blocksOnDisk()[0]).toMatchObject({ session: sessionKey("one"), text: SENTENCE });
      ok(write({ lines: { now: "Resting", change_text: "Pause prise" } }));
      expect(blocksOnDisk()[0]).toMatchObject({ text: "Pause prise" });
      expect(blocksOnDisk()[0]!["lines"]).toMatchObject({ now: "Resting" });
    });

    test("a record whose text holds a line break gives the block a one-line text", () => {
      const projectId = ref(T0 - MINUTE);
      putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
      expect(
        refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 }).changes,
      ).toEqual({
        changes: [],
        line_changes: [],
        project_changes: [],
      });
      const at = T0 + MINUTE;
      putRecords(m, [
        sessionLinesRec({
          at,
          project_id: projectId,
          session: "a-session",
          now: "Working",
          text: `Première ligne\ndeuxième\u2028troisième`,
        }),
      ]);
      const fold = foldOn(m, T0 + 2 * MINUTE);
      expect(fold.rejected).toEqual([]);
      const oneLine = "Première ligne deuxième troisième";
      expect(fold.groups.get("alpha")!.sessions[0]!.text).toBe(
        `Première ligne\ndeuxième\u2028troisième`,
      );
      const result = refreshPulse(handle(), {
        view: PULSE_VIEW_OPERATIONS,
        now: () => T0 + 2 * MINUTE,
      });
      expect(result.changes.line_changes[0]!.text).toBe(oneLine);
      expect(blocksOnDisk()[0]!["text"]).toBe(oneLine);
    });

    test("the at of a line change is the block's last board write, not the clock of the record that set its lines", () => {
      const projectId = ref(T0 - MINUTE);
      putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
      expect(
        refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 }).changes,
      ).toEqual({
        changes: [],
        line_changes: [],
        project_changes: [],
      });
      // The session writes its lines, then raises an item; both reach the next rebuild.
      const written = T0 + MINUTE;
      const raised = T0 + 6 * MINUTE;
      putRecords(m, [
        sessionLinesRec({
          at: written,
          project_id: projectId,
          session: "a-session",
          now: "Working",
          text: SENTENCE,
        }),
        raiseRec({
          at: raised,
          item: ref(raised),
          project_id: projectId,
          n: 1,
          session: "a-session",
        }),
      ]);
      const { line_changes } = refreshPulse(handle(), {
        view: PULSE_VIEW_OPERATIONS,
        now: () => T0 + 8 * MINUTE,
      }).changes;
      expect(line_changes).toHaveLength(1);
      expect(line_changes[0]!.text).toBe(SENTENCE);
      expect(line_changes[0]!.at).toBe(new Date(raised).toISOString());
    });
  });

  describe("a change of an item stored before the limit was lowered", () => {
    test("its record with a 180-character text still folds, and the snapshot shows the text as it is", () => {
      const long = "é".repeat(180);
      const projectId = ref(T0 - MINUTE);
      const item = ref(T0);
      putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
      putRecords(m, [raiseRec({ at: T0, item, project_id: projectId, n: 1, text: long })]);
      const at = T0 + MINUTE;
      putRecords(m, [
        transitionRec({ at, item, op: "edited", fields: { deadline: "2026-12-24" }, text: long }),
      ]);
      const fold = foldOn(m, T0 + 2 * MINUTE);
      expect(fold.rejected).toEqual([]);
      expect(fold.items.get(item)!.diff.map((entry) => entry.text)).toEqual([long, long]);
      const snapshot = snapshotOn(m, T0 + 2 * MINUTE);
      expect(snapshot.groups[0]!.items[0]!.diff.map((entry) => entry.text)).toEqual([long, long]);
      // A new write is held to the limit.
      expect(
        write({
          changes: [{ action: "edit", number: "al1", summary: "Again", change_text: long }],
        }),
      ).toMatchObject({ status: "refused", refusals: [{ field: "change_text" }] });
    });
  });

  // ---------------------------------------------------------------------------
  // The snapshot a release before wrote
  // ---------------------------------------------------------------------------

  /** The snapshot on disk with `text` gone from every block of work lines: as releases before 2.5.0 wrote it. */
  function withoutText(): void {
    const parsed = JSON.parse(readFileSync(pulseSnapshotPath(handle()), "utf8")) as PulseSnapshot;
    const blocks = parsed.groups.flatMap((group) => group.sessions) as unknown as Array<
      Record<string, unknown>
    >;
    for (const block of blocks) delete block["text"];
    writeFileSync(pulseSnapshotPath(handle()), `${JSON.stringify(parsed, null, 2)}\n`);
  }

  /** Move a board shard's times, so the next refresh trusts no stamp and rebuilds. */
  function touchShard(): void {
    const shard = listShards(partitionDir(m.root, "shared"), { stream: PULSE_STREAM })[0]!;
    const later = new Date(Date.now() + 5000);
    utimesSync(shard.path, later, later);
  }

  describe("a snapshot release 2.4.0 built", () => {
    test("is read: a block without text is taken as null, a reader of 2.3.0 still takes one with it", () => {
      ok(write({ lines: { now: "Working", change_text: SENTENCE } }));
      const store = handle();
      expect(readPulseSnapshot(store)!.groups[0]!.sessions[0]!.text).toBe(SENTENCE);
      expect(readPulseSnapshot230(store)).not.toBeNull();
      withoutText();
      const old = readPulseSnapshot(store)!;
      // The reader gives the block its `text`: absent on disk, it is `null`, not missing.
      const block = old.groups[0]!.sessions[0]!;
      expect(block.text).toBe(null);
      expect(Object.hasOwn(block, "text")).toBe(true);
    });

    test("a record 2.5.0 wrote, with its sentence, passes the check of 2.4.0, which names no text", () => {
      ok(write({ lines: { now: "Working", change_text: SENTENCE } }));
      const record = linesRecords()[0]!;
      expect(record.body["text"]).toBe(SENTENCE);
      // The check of 2.4.0 walks the fields it names, so the record still folds there.
      expect(linesSessionRejection240(record.body)).toBeNull();
      // The same check refuses what it refused before: a body without a field it names.
      const withoutSession: Record<string, unknown> = { ...record.body };
      delete withoutSession["session"];
      expect(linesSessionRejection240(withoutSession)).toBe("session is missing");
    });

    test("the first rebuild after the upgrade reports no line change for a block whose lines did not change", () => {
      ok(write({ lines: { now: "Working", recent: ["one"], change_text: SENTENCE } }));
      withoutText();
      touchShard();
      const result = refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => Date.now() });
      expect(result.rebuilt).toBe(true);
      expect(result.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
      // The block keeps the sentence of the record that set its lines.
      expect(blocksOnDisk()[0]).toMatchObject({ text: SENTENCE, lines: { now: "Working" } });
    });

    test("a block whose lines change after the upgrade carries the sentence of the write that changed them", () => {
      ok(write({ lines: { now: "Working", change_text: SENTENCE } }));
      withoutText();
      ok(write({ lines: { now: "Resting", change_text: "Pause prise" } }));
      expect(blocksOnDisk()[0]).toMatchObject({ text: "Pause prise" });
    });

    test("a block whose record release 2.4.0 wrote has no sentence after the upgrade: no line change, then null", () => {
      const projectId = ref(T0 - MINUTE);
      putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
      putRecords(m, [
        sessionLinesRec({ at: T0, project_id: projectId, session: "a-session", now: "Working" }),
      ]);
      // The snapshot 2.4.0 built of these records: a baseline, its block without `text`.
      expect(
        refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes,
      ).toEqual({
        changes: [],
        line_changes: [],
        project_changes: [],
      });
      expect(blocksOnDisk()[0]!["text"]).toBeNull();
      withoutText();
      touchShard();
      const same = refreshPulse(handle(), {
        view: PULSE_VIEW_OPERATIONS,
        now: () => T0 + 2 * MINUTE,
      });
      expect(same.rebuilt).toBe(true);
      expect(same.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
      expect(blocksOnDisk()[0]!["text"]).toBeNull();
      // A lines record 2.4.0 wrote changes the lines: the line change carries null.
      const at = T0 + 3 * MINUTE;
      putRecords(m, [
        sessionLinesRec({ at, project_id: projectId, session: "a-session", now: "Resting" }),
      ]);
      const next = refreshPulse(handle(), {
        view: PULSE_VIEW_OPERATIONS,
        now: () => T0 + 4 * MINUTE,
      });
      expect(next.changes.line_changes).toEqual([
        expect.objectContaining({ session: "a-session", now: "Resting", text: null }),
      ]);
    });
  });
});

// ---------------------------------------------------------------------------
// The change command
// ---------------------------------------------------------------------------

describe("the change command's document", () => {
  const DEVICE = "dev-a";
  let store: TestStore;
  let commandHandle: StoreHandle;
  let config: string;
  let out: string;
  const caller: PulseCaller = {
    project: ALPHA,
    agent: "agent-1",
    session: "command-session",
    authority: "agent",
  };

  /** A write with the command's machine config, as `by`. */
  const writeWith = (input: PulseWriteInput, by: PulseCaller = caller): void => {
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: by, configPath: config },
        withSpokenText(input),
      ),
    );
    if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  };

  /** The liveness file naming this process with a fresh beat: a dispatcher runs, none starts. */
  const holdDispatcher = (): void => {
    const files = pulseTriggerFiles(commandHandle);
    mkdirSync(dirname(files.state), { recursive: true });
    writeFileSync(
      files.state,
      JSON.stringify({ pid: process.pid, started: null, beat_at: new Date().toISOString() }),
    );
  };

  const files = () => pulseTriggerFiles(commandHandle);

  interface Queue {
    readonly schema: number;
    readonly changes: ReadonlyArray<Record<string, unknown>>;
    readonly line_changes: ReadonlyArray<Record<string, unknown>>;
  }
  const queue = (): Queue => JSON.parse(readFileSync(files().pending, "utf8")) as Queue;

  beforeEach(() => {
    store = makeTestStore("o2b-pulse-spoken-");
    stores.push(store);
    commandHandle = openStore({ root: store.root, device: DEVICE });
    config = join(dirname(store.root), "config.yaml");
    out = join(dirname(store.root), "calls.jsonl");
    writeMachineConfig(config, { pulse_command: commandLine(out), pulse_command_window_ms: "0" });
    writeWith({
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "seed",
          change_text: "Première note pour vérifier la commande",
        },
      ],
    });
    holdDispatcher();
  });

  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  const dispatch = (): Promise<number> =>
    runPulseDispatcher(commandHandle, {
      configPath: config,
      now: Date.now,
      host: pulseDispatcherHost(),
      settings: PULSE_HOST_FACTS,
    });

  test("a line change carries the sentence of its write: in the queue and in the document", async () => {
    writeWith({
      lines: { now: "Migrating the index", recent: ["wrote the plan"], change_text: SENTENCE },
    });
    expect(queue().line_changes).toEqual([
      expect.objectContaining({ project: "alpha", session: "command-session", text: SENTENCE }),
    ]);
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out);
    expect(payload!.schema).toBe(2);
    expect(payload!.changes).toEqual([]);
    expect(payload!.line_changes.map((c) => [c["project"], c["now"], c["text"]])).toEqual([
      ["alpha", "Migrating the index", SENTENCE],
    ]);
    // The keys of a line change of schema 2.
    expect(Object.keys(payload!.line_changes[0]!).toSorted()).toEqual(
      [
        "at",
        "next",
        "now",
        "origin",
        "project",
        "project_name",
        "project_spoken_name",
        "recent",
        "session",
        "spoken",
        "spoken_text",
        "text",
        "language",
      ].toSorted(),
    );
  });

  test("a write that clears a session's block raises no line change, since the block left the board", () => {
    writeWith({ lines: { now: "Migrating the index", change_text: SENTENCE } });
    const before = queue().line_changes;
    expect(before).toHaveLength(1);
    writeWith({
      lines: { now: null, recent: [], next: [], change_text: "Travail sur cet index terminé" },
    });
    // The diff lists the blocks the new snapshot holds: a block that left is none of them,
    // and the pending change stays as it was.
    expect(queue().line_changes).toEqual(before);
  });

  test("a change appended to an open queue keeps its own sentence", () => {
    writeWith({ lines: { now: "Migrating the index", change_text: SENTENCE } });
    writeWith(
      { lines: { now: "Index migrated", change_text: "Index déplacé" } },
      { ...caller, session: "later" },
    );
    expect(queue().line_changes.map((c) => [c["now"], c["text"]])).toEqual([
      ["Migrating the index", SENTENCE],
      ["Index migrated", "Index déplacé"],
    ]);
  });

  test("a change with a spoken text delivers it as spoken, the queue and the document alike", async () => {
    writeWith({
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Which database?",
          waiting: "blocked",
          change_text: SENTENCE,
          spoken_text: "Il faut choisir la base de données",
        },
      ],
    });
    const [queued] = queue().changes;
    expect(queued).toMatchObject({
      text: SENTENCE,
      spoken_text: "Il faut choisir la base de données",
    });
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out);
    const [change] = payload!.changes;
    expect(change).toMatchObject({
      text: SENTENCE,
      spoken_text: "Il faut choisir la base de données",
      spoken: "Il faut choisir la base de données",
    });
  });

  test("a queue 2.4.0 left, whose line changes carry no text, is delivered with text null", async () => {
    writeWith({ lines: { now: "Migrating the index", change_text: SENTENCE } });
    const left = queue();
    for (const change of left.line_changes) delete change["text"];
    writeFileSync(files().pending, `${JSON.stringify(left)}\n`);
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out);
    expect(payload!.line_changes).toEqual([
      expect.objectContaining({ project: "alpha", now: "Migrating the index", text: null }),
    ]);
    expect(Object.hasOwn(payload!.line_changes[0]!, "text")).toBe(true);
  });

  test("a rebuild of this release queuing behind a queue 2.4.0 left delivers both: null and the new sentence", async () => {
    writeWith({ lines: { now: "Migrating the index", change_text: SENTENCE } });
    const left = queue();
    for (const change of left.line_changes) delete change["text"];
    writeFileSync(files().pending, `${JSON.stringify(left)}\n`);
    writeWith({ lines: { now: "Index migrated", change_text: "Index déplacé" } });
    expect(queue().line_changes.map((c) => Object.hasOwn(c, "text"))).toEqual([false, true]);
    expect(await dispatch()).toBe(0);
    const [payload] = commandCalls(out);
    expect(payload!.line_changes.map((c) => [c["now"], c["text"]])).toEqual([
      ["Migrating the index", null],
      ["Index migrated", "Index déplacé"],
    ]);
  });
});

// ---------------------------------------------------------------------------
// The spoken text (change pulse-spoken-ear)
// ---------------------------------------------------------------------------

describe("the rule of a spoken text", () => {
  test("an absent one is refused as required, saying what to write", () => {
    const problem = spokenTextProblem(undefined, TOKENS, "spoken_text");
    expect(problem).not.toBeNull();
    expect(problem!.field).toBe("spoken_text");
    expect(problem!.message).toContain(
      "spoken_text is required: one short sentence for the ear saying what changed and what it concerns",
    );
  });

  test("a plain sentence passes, in whatever language the agent writes", () => {
    expect(
      spokenTextProblem("La compilation passe, aucun retour en arrière", TOKENS, "spoken_text"),
    ).toBe(null);
  });

  test("a digit is refused, naming the field and what to write instead", () => {
    const problem = spokenTextProblem(
      "Fait en trois jours, il en reste 3 autres",
      TOKENS,
      "spoken_text",
    );
    expect(problem).not.toBeNull();
    expect(problem!.field).toBe("spoken_text");
    expect(problem!.message).toContain("holds a digit (3)");
    expect(problem!.message).toContain("write numbers and names in words as they are pronounced");
    // A sentence in Latin letters is refused the digit too.
    expect(spokenTextProblem("Shipped in 3 days", TOKENS, "spoken_text")!.message).toContain(
      "holds a digit (3)",
    );
  });

  test("no letter is refused for its script (change pulse-writing-language)", () => {
    // A Latin name inside a run of ideographs (built from Unicode
    // properties), and a sentence of Latin letters: both pass.
    expect(spokenTextProblem(`ZCode ${ideographs(12).join("")}`, TOKENS, "spoken_text")).toBe(null);
    expect(spokenTextProblem("Updated ZCode to a new version", TOKENS, "spoken_text")).toBe(null);
    expect(spokenTextProblem("Le travail est terminé", TOKENS, "spoken_text")).toBe(null);
  });

  test("the bounds of the limit are 160 and 161 code points", () => {
    // The bounds are built by hand, not from the constant, so a change of
    // the limit cannot slip past the test.
    const at160 = "écrit".repeat(32);
    expect([...at160].length).toBe(160);
    expect(spokenTextProblem(at160, TOKENS, "spoken_text")).toBe(null);
    const at161 = `${at160}é`;
    expect([...at161].length).toBe(161);
    expect(spokenTextProblem(at161, TOKENS, "spoken_text")!.message).toContain(
      "must hold at most 160",
    );
  });

  test("an empty one is refused as required, not ignored", () => {
    const problem = spokenTextProblem("", TOKENS, "spoken_text");
    expect(problem).not.toBeNull();
    expect(problem!.message).toContain("spoken_text is required: one short sentence for the ear");
    expect(spokenTextProblem("   ", TOKENS, "spoken_text")).not.toBeNull();
  });

  test.each([
    ["a mark of code", "Release ready <now>", "en", "holds a mark of code (<)"],
    ["a mark of code", "La version = prête", "fr", "holds a mark of code (=)"],
    ["a mark of code", "Ping the team @ once", "en", "holds a mark of code (@)"],
    ["a mark of code", "Fix the main * branch", "en", "holds a mark of code (*)"],
    ["a mark of code", "Pick one | the other", "en", "holds a mark of code (|)"],
    ["an underscore alone", "Name it _ for now", "en", "holds a mark of code (_)"],
    [
      "a run of exclamation marks",
      "Release is out!!",
      "en",
      "run of exclamation or question marks (!!)",
    ],
    ["a mixed run", "Ready?!", "en", "run of exclamation or question marks (?!)"],
    [
      "a full-width run",
      `${ideographs(2).join("")}！！`,
      "fr",
      "run of exclamation or question marks (！！)",
    ],
    ["a mark three times", "Wait for it...", "en", "the same mark three times or more (...)"],
    [
      "a mark three times",
      "Compilation --- prête",
      "fr",
      "the same mark three times or more (---)",
    ],
    ["an address", "See www.example.org now", "en", "holds an address (www.example.org)"],
    ["an address", "Open https://example.org", "en", "no address"],
    ["an e-mail address", "Mail ops@example.org about it", "en", "holds an e-mail address"],
    ["a file path", "Changed src/core/pulse", "en", "holds a file path"],
    ["a file name", "Fixed README.md today", "en", "holds a file name (README.md)"],
    ["a backtick", "Ran `bun test`", "en", "no backtick"],
    ["a line break", "Deux lignes\ndans un message", "fr", "must be one line"],
  ])("%s is refused: %j", (_label, text, language, message) => {
    const problem = spokenTextProblem(text, TOKENS, "spoken_text");
    expect(problem).not.toBeNull();
    expect(problem!.message).toContain(message);
  });

  test.each([
    ["La compilation passe, il faut choisir une base.", "fr"],
    ["Prêts ? Alors on publie.", "fr-CA"],
    ["The release notes need your word before Friday.", "en"],
    ["Ready? Then ship it, as planned.", "en"],
  ])("a clean sentence for the ear passes: %j", (text, language) => {
    expect(spokenTextProblem(text, TOKENS, "spoken_text")).toBe(null);
  });

  test("every refusal of the field ends with the hint of the ear", () => {
    const hint = "as they are pronounced";
    for (const value of ["", "Le point o2b4 est clos", 5, "Deux lignes\nen une"]) {
      const problem = spokenTextProblem(value, TOKENS, "spoken_text");
      expect(problem).not.toBeNull();
      expect(problem!.message.endsWith(hint)).toBe(true);
    }
  });

  test("every refusal of the change text rule applies: a token, a line break, brackets, a private region", () => {
    expect(spokenTextProblem("Le point o2b4 est clos", TOKENS, "spoken_text")!.message).toContain(
      "holds an item token (o2b4)",
    );
    expect(
      spokenTextProblem("Deux lignes\ndans un message", TOKENS, "spoken_text")!.message,
    ).toContain("must be one line");
    expect(
      spokenTextProblem("Fichier [notes.md] mis à jour", TOKENS, "spoken_text")!.message,
    ).toContain("holds no square bracket, no backtick and no address");
    // Every refusal ends with the hint (change pulse-spoken-ear).
    expect(spokenTextProblem("Secret <private>x</private>", TOKENS, "spoken_text")).toEqual({
      field: "spoken_text",
      message:
        "spoken_text holds a private region (<private> or ***PRIVATE***); the pulse board is " +
        "shared, so keep private text out of it; write numbers and names in words " +
        "as they are pronounced",
    });
    // The caller's field is named.
    expect(spokenTextProblem("Le point o2b4 est clos", TOKENS, "lines.spoken_text")!.field).toBe(
      "lines.spoken_text",
    );
  });

  test("the summary's first sentence is cut for the ear, never a cut one", () => {
    // A short summary of one sentence is kept whole.
    expect(spokenSummaryOf("Which database?")).toBe("Which database?");
    expect(spokenSummaryOf("Pick the schema")).toBe("Pick the schema");
    // A long summary of several sentences: only its first sentence.
    const first = "The release notes need your word.";
    const rest = " The changes are listed below, one line each, with the tests they ran.".repeat(6);
    const long = `${first}${rest}`.slice(0, 400);
    expect([...long].length).toBe(400);
    expect(spokenSummaryOf(long)).toBe(first);
    // One sentence over the cap is not cut: none.
    const one = "word ".repeat(60).trim();
    expect([...one].length).toBe(299);
    expect(spokenSummaryOf(one)).toBeNull();
    // The cap is 140 code points of the first sentence, end mark included.
    const at140 = `${"a".repeat(139)}.`;
    const at141 = `${"a".repeat(140)}.`;
    expect(spokenSummaryOf(`${at140} More.`)).toBe(at140);
    expect(spokenSummaryOf(`${at141} More.`)).toBeNull();
    // A dot followed by white space ends a sentence; a dot inside a word does not.
    expect(spokenSummaryOf("v2.5.2 is out. More text.")).toBe("v2.5.2 is out.");
    // A colon or a semicolon ends none; `!`, `?` and `…` do.
    expect(firstSentence("Two choices: a; b. Then c.")).toBe("Two choices: a; b.");
    expect(firstSentence("Ready! Ship it.")).toBe("Ready!");
    expect(firstSentence("Wait… then go.")).toBe("Wait…");
    // A summary in another language behaves the same; so do ideographs
    // (built from Unicode properties) closed by a full-width mark or by any
    // sentence end beyond ASCII (the Unicode property Sentence_Terminal).
    expect(spokenSummaryOf("La compilation passe. Il faut choisir une base.")).toBe(
      "La compilation passe.",
    );
    const [ready, next] = wordsOutsideLatin(2, 4, "ideograph");
    expect(firstSentence(`${ready}！ ${next}`)).toBe(`${ready}！`);
    for (const end of sentenceTerminalsBeyondAscii(4)) {
      expect(firstSentence(`${ready}${end} ${next}`)).toBe(`${ready}${end}`);
    }
    const longOther = "écrit ".repeat(40).trim();
    expect(spokenSummaryOf(longOther)).toBeNull();
    expect(spokenSummaryOf("")).toBeNull();
  });
});

describe("the spoken text of a write (change pulse-spoken-ear)", () => {
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });
  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  test("an item change stores it on the record, the diff entry and the snapshot, and the change carries it as spoken", () => {
    const raised = ok(
      write({
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Which database?",
            waiting: "blocked",
            change_text: "Compilation passée, base à choisir",
            spoken_text: "La compilation est passée, il faut choisir la base",
          },
        ],
      }),
    );
    const record = recordsOfKind(m, "pulse-raise")[0]!;
    expect(record.body["spoken_text"]).toBe("La compilation est passée, il faut choisir la base");
    refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE });
    const snapshot = readPulseSnapshot(handle())!;
    const group = snapshot.groups[0]!;
    const entry = group.items[0]!.diff.at(-1)!;
    expect(entry).toMatchObject({
      text: "Compilation passée, base à choisir",
      spoken_text: "La compilation est passée, il faut choisir la base",
      fixed: false,
    });
    expect(raised.results[0]).toMatchObject({ outcome: "recorded" });
  });

  test.each(["raise", "edit", "close", "withdraw", "reopen", "answer"] as const)(
    "a %s without one is refused invalid naming spoken_text, and nothing is written",
    (action) => {
      ok(
        write(
          withChangeText({
            changes: [
              { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
            ],
          }),
        ),
      );
      if (action === "reopen") {
        ok(write(withChangeText({ changes: [{ action: "close", number: "al1" }] })));
      }
      const before = recordsOn(m).length;
      const change: Record<string, unknown> = {
        raise: { action, kind: "notice", summary: "Shipped" },
        edit: { action, number: "al1", summary: "Which store?" },
        close: { action, number: "al1" },
        withdraw: { action, number: "al1" },
        reopen: { action, number: "al1", reason: "Not done yet" },
        answer: {
          action,
          item: itemOf(foldOn(m), "Which database?").id,
          text: "Use the second one",
        },
      }[action] as Record<string, unknown>;
      const answer = writeBare({
        changes: [
          { ...change, change_text: "La compilation a réussi" } as unknown as PulseChangeInput,
        ],
      });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ field: "spoken_text", index: 0 }],
      });
      expect((answer as { message: string }).message).toContain(
        "spoken_text is required: one short sentence for the ear",
      );
      expect(recordsOn(m).length).toBe(before);
    },
  );

  test("a lines write with a change text and without one is refused naming lines.spoken_text", () => {
    const before = recordsOn(m).length;
    expect(
      writeBare({ lines: { now: "Migrating the index", change_text: "The index moves" } }),
    ).toMatchObject({ status: "refused", refusals: [{ field: "lines.spoken_text" }] });
    expect(recordsOn(m).length).toBe(before);
  });

  test("a record an earlier release wrote without one still delivers spoken as its text", () => {
    const projectId = ref(T0 - MINUTE);
    const item = ref(T0);
    putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
    refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 });
    putRecords(m, [
      raiseRec({ at: T0, item, project_id: projectId, n: 1, text: "La compilation a réussi" }),
    ]);
    const { changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + MINUTE,
    });
    const entry = readPulseSnapshot(handle())!.groups[0]!.items[0]!.diff.at(-1)!;
    expect(entry).toMatchObject({
      text: "La compilation a réussi",
      spoken_text: null,
      fixed: false,
    });
    expect(changes.changes.at(-1)).toMatchObject({
      text: "La compilation a réussi",
      spoken_text: null,
      spoken: "La compilation a réussi",
    });
  });

  test("a record an earlier release wrote with a spoken text of up to 200 still reads and is spoken", () => {
    const spokenLong = "écrit ".repeat(30).trim();
    expect([...spokenLong].length).toBe(179);
    const projectId = ref(T0 - MINUTE);
    const item = ref(T0);
    putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
    refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 });
    putRecords(m, [
      raiseRec({
        at: T0,
        item,
        project_id: projectId,
        n: 1,
        text: "La compilation a réussi",
        spoken_text: spokenLong,
      }),
    ]);
    expect(foldOn(m, T0 + MINUTE).rejected).toEqual([]);
    const { changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + MINUTE,
    });
    expect(changes.changes.at(-1)).toMatchObject({ spoken_text: spokenLong, spoken: spokenLong });
  });

  test("a digit in it is refused invalid naming spoken_text, and nothing is written", () => {
    const answer = write({
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Which database?",
          waiting: "blocked",
          change_text: "La compilation passe, aucun retour en arrière",
          spoken_text: "La compilation passe, la version 3 est prête",
        },
      ],
    });
    expect(answer).toMatchObject({
      status: "refused",
      refusals: [
        {
          reason: "invalid",
          field: "spoken_text",
          index: 0,
        },
      ],
    });
    expect(recordsOfKind(m, "pulse-raise")).toHaveLength(0);
  });

  test("the lines store it on the record, the block, the snapshot and the line change", () => {
    ok(
      write({
        lines: {
          now: "Migrating the index",
          change_text: "Index en cours de migration",
          spoken_text: "Index migré partie par partie",
        },
      }),
    );
    const record = recordsOfKind(m, PULSE_LINES_SESSION_KIND)[0]!;
    expect(record.body["spoken_text"]).toBe("Index migré partie par partie");
    const block = foldOn(m, T0 + 2 * MINUTE).groups.get("alpha")!.sessions[0]!;
    expect(block.spoken_text).toBe("Index migré partie par partie");
    expect(readPulseSnapshot(handle())!.groups[0]!.sessions[0]).toMatchObject({
      text: "Index en cours de migration",
      spoken_text: "Index migré partie par partie",
    });
    const { changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 3 * MINUTE,
    });
    expect(changes.line_changes).toEqual([]);
  });

  test("a block of an earlier release, whose record carries none, folds with spoken_text null", () => {
    const projectId = ref(T0 - MINUTE);
    putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
    // The snapshot on disk before the block: the baseline takes nothing,
    // so the block of the earlier release is the one change it reports.
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 }).changes.line_changes,
    ).toEqual([]);
    putRecords(m, [
      sessionLinesRec({ at: T0, project_id: projectId, session: "old-session", now: "Working" }),
    ]);
    const block = foldOn(m, T0 + 2 * MINUTE).groups.get("alpha")!.sessions[0]!;
    expect(block.spoken_text).toBe(null);
    const { changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 3 * MINUTE,
    });
    expect(changes.line_changes).toHaveLength(1);
    const [line] = changes.line_changes;
    // The record of the earlier release carries no sentence: both stay null.
    expect(line).toMatchObject({ spoken_text: null, spoken: null });
    expect(Object.hasOwn(line!, "spoken")).toBe(true);
  });
});

describe("what a voice says for a fixed sentence (change pulse-spoken-ear)", () => {
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });
  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  test("a close of the owner's authority is silent: the fixed sentence is never spoken, the summary's first sentence kept", () => {
    const { records, item } = claimAndItem({ at: T0, summary: "Quelle base de données choisir ?" });
    putRecords(m, records);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes
        .changes,
    ).toEqual([]);
    putRecords(m, [
      transitionRec({
        at: T0 + MINUTE,
        item,
        op: "closed",
        text: "Closed by the owner from a terminal.",
        authority: "human",
        // The owner's command took the fixed sentence: its record marks
        // the template, as the plan of this release writes it.
        fixed: true,
      }),
    ]);
    const [change] = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 2 * MINUTE,
    }).changes.changes;
    expect(change).toMatchObject({
      op: "closed",
      actor: "owner",
      text: "Closed by the owner from a terminal.",
      spoken_text: null,
      spoken: null,
      spoken_summary: "Quelle base de données choisir ?",
      language: null,
    });
  });

  test("a stale mark is told once for the agent and its group, by its key and silent (change pulse-causal-scope, pulse-writing-language)", () => {
    const { records } = claimAndItem({
      at: T0,
      summary: "Nous attendons la réponse du propriétaire",
    });
    putRecords(m, records);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + 2 * DAY }).changes
        .changes,
    ).toEqual([]);
    const { changes, project_changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 4 * DAY,
    }).changes;
    expect(changes).toEqual([]);
    expect(project_changes).toEqual([
      expect.objectContaining({
        op: "agent_stale",
        actor: "product",
        spoken_text: null,
        text: "agent-1 has given no news for three days on its open items in alpha.",
        sentence_key: "project.agent_stale",
        spoken: null,
        language: null,
      }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Who made the change, where the sentence came from, and the silence
// (change pulse-spoken-name, change pulse-spoken-ear, change pulse-silence)
// ---------------------------------------------------------------------------

describe("the actor, the fixed sentence and the silence of the changes", () => {
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });
  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  test("a rename through the agent's tool keeps the agent's authority, as its actor", () => {
    const projectId = ref(T0 - MINUTE);
    putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
    const item = ref(T0);
    putRecords(m, [raiseRec({ at: T0, item, project_id: projectId, n: 1 })]);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes
        .changes,
    ).toEqual([]);
    putRecords(m, [
      renameRec({
        at: T0 + MINUTE,
        project_id: projectId,
        letters: "ax",
        was: "al",
        authority: "agent",
      }),
    ]);
    const { changes, project_changes } = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 2 * MINUTE,
    }).changes;
    // The record carries the agent's authority, and the actor of its one
    // project change follows it (change pulse-causal-scope).
    expect(changes).toEqual([]);
    expect(project_changes).toEqual([
      expect.objectContaining({ op: "letters_changed", actor: "agent", spoken: null }),
    ]);
  });

  test("an automatic renumber of an agent's write keeps the agent's authority, as its actor", () => {
    const projectId = ref(T0 - MINUTE);
    putRecords(m, [projectRec({ at: T0 - MINUTE, key: "alpha", id: projectId, letters: "al" })]);
    const first = ref(T0);
    const second = ref(T0 + MINUTE);
    putRecords(m, [
      raiseRec({ at: T0, item: first, project_id: projectId, n: 1 }),
      raiseRec({ at: T0 + MINUTE, item: second, project_id: projectId, n: 1 }),
    ]);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + 2 * MINUTE }).changes
        .changes,
    ).toEqual([]);
    // The second item claimed the number the first holds: it is displaced,
    // and the renumber the walk applies carries its record's authority.
    putRecords(m, [renumberRec({ at: T0 + 2 * MINUTE, item: second, n: 2, authority: "agent" })]);
    const [change] = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 3 * MINUTE,
    }).changes.changes;
    expect(change).toMatchObject({ op: "renumbered", actor: "agent" });
  });

  test("a record of the owner's authority with its own sentence speaks that sentence alone", () => {
    const { records, item } = claimAndItem({ at: T0, summary: "Quelle base de données choisir ?" });
    putRecords(m, records);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes
        .changes,
    ).toEqual([]);
    putRecords(m, [
      transitionRec({
        at: T0 + MINUTE,
        item,
        op: "edited",
        fields: { deadline: "2026-12-04" },
        text: "Use the embedded database",
        authority: "human",
      }),
    ]);
    const [change] = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 2 * MINUTE,
    }).changes.changes;
    // No template marker: the sentence is the record's own, spoken
    // without the summary after it (change pulse-spoken-ear).
    expect(change).toMatchObject({
      op: "edited",
      actor: "owner",
      text: "Use the embedded database",
      spoken_text: null,
      spoken: "Use the embedded database",
    });
  });

  test("the close the owner's mark of a notice seen made is silent, its text unchanged", () => {
    const { records, item } = claimAndItem({ at: T0, summary: "Deployed: the importer" });
    putRecords(m, records);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes
        .changes,
    ).toEqual([]);
    putRecords(m, [
      transitionRec({
        at: T0 + MINUTE,
        item,
        op: "closed",
        text: "Marked as seen by the owner on the page.",
        authority: "human",
        fixed: true,
        // The semantic marker the plan wrote (change pulse-silence).
        via: "seen",
      }),
    ]);
    const [change] = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 2 * MINUTE,
    }).changes.changes;
    expect(change).toMatchObject({
      op: "closed",
      actor: "owner",
      text: "Marked as seen by the owner on the page.",
      spoken_text: null,
      spoken: null,
    });
  });

  test("an archive no record made is no change at all (change pulse-causal-scope)", () => {
    const { records, item } = claimAndItem({ at: T0, summary: "Old news" });
    putRecords(m, records);
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE }).changes
        .changes,
    ).toEqual([]);
    // A close kept until yesterday: its retention end passed before now,
    // and no archive record has been written yet.
    putRecords(m, [
      closeRec({
        at: T0 + MINUTE,
        item,
        ref: ref(T0 + MINUTE),
        keep_until: "2026-11-01",
      }),
    ]);
    const after = refreshPulse(handle(), {
      view: PULSE_VIEW_OPERATIONS,
      now: () => T0 + 2 * MINUTE,
    });
    expect(after.snapshot.groups.flatMap((g) => g.items)).toEqual([]);
    expect(after.changes.changes).toEqual([]);
  });

  test("what a voice says for a project without a display name is the name the page shows", () => {
    const projectId = ref(T0 - MINUTE);
    putRecords(m, [
      projectRec({
        at: T0 - MINUTE,
        key: "my-app",
        id: projectId,
        name: "My App",
        letters: "ma",
      }),
    ]);
    // The baseline takes the project alone.
    expect(
      refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 - MINUTE }).changes
        .changes,
    ).toEqual([]);
    const item = ref(T0);
    putRecords(m, [raiseRec({ at: T0, item, project_id: projectId, n: 1 })]);
    const [change] = refreshPulse(handle(), { view: PULSE_VIEW_OPERATIONS, now: () => T0 + MINUTE })
      .changes.changes;
    expect(change).toMatchObject({ project: "my-app", project_spoken_name: "My App" });
  });
});
