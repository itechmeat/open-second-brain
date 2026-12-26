/**
 * Every place under `src/cli` that gives a write the owner's authority
 * (change owner-verbs-at-the-program) is either a command of the table
 * `OWNER_VERBS`, which asks for proof of the owner, or one of the exceptions
 * below with its reason. A new one fails here until it is put in one of the
 * two lists.
 *
 * What counts as such a place: a function that gives the value `"human"` as
 * an authority, or that calls a function of `src/core` which does, itself or
 * in one more call, or one of {@link FARTHER}. A place inside a `case` is
 * named with its labels, so a second name for a verb is a new place as well.
 *
 * Not seen:
 *  - a write that lies more calls away and is not in that list;
 *  - a function of `src/core` imported under another name;
 *  - a new verb that calls the handler of an owner's verb with words of its
 *    own (`cmdBrainRepair(["undo"])`): give it an entry in the table;
 *  - a second word that a handler listed below turns into its own verb
 *    before the `case` (`put` read as `set`): the table needs that word too;
 *  - the rule of the channel (`authorityFromOrigin`), by which the ordinary
 *    writes of every command (a pin, a merge, a correction) hold the
 *    authority of whoever has the shell.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { ownerVerbIn } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

const ROOT = join(import.meta.dir, "..", "..");

/** The places whose writes are the owner's call, with the commands that reach them. */
const OWNERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  // An import without the flag puts nothing over what the owner recorded.
  "brain/verbs/bank-import.ts cmdBrainBankImport: importBankBundle": [
    "brain bank-import x --trusted-restore",
  ],
  "brain/verbs/pulse-owner.ts cmdPulseAdopt: adoptPulseGroup": ["brain pulse adopt x y"],
  "brain/verbs/pulse-owner.ts cmdPulseMove: movePulseItem": ["brain pulse move x y"],
  "brain/verbs/pulse-owner.ts cmdPulseName: clearPulseProjectName": ["brain pulse name x --clear"],
  "brain/verbs/pulse-owner.ts cmdPulseName: writePulseProjectName": ["brain pulse name x y"],
  "brain/verbs/pulse-owner.ts cmdPulseOrder: clearPulseProjectOrder": ["brain pulse order --clear"],
  "brain/verbs/pulse-owner.ts cmdPulseOrder: writePulseProjectOrder": ["brain pulse order x y"],
  // Its readers and its service are held to the table in `owner-verbs.test.ts`.
  'brain/verbs/pulse.ts cmdBrainPulse: "human"': [
    "brain pulse answer x y",
    "brain pulse done x",
    "brain pulse withdraw x",
    "brain pulse reopen x",
    "brain pulse checkpoint x",
    "brain pulse rename x y",
  ],
  "brain/verbs/repair.ts cmdBrainRepair undo: undoRepairs": ["brain repair undo"],
  "brain/verbs/repair.ts cmdBrainRepair withdraw: withdrawRequirement": ["brain repair withdraw x"],
  'brain/verbs/rules.ts cmdBrainRules classify: "human"': ["brain rules classify x"],
  "brain/verbs/rules.ts restoreRules: applyRestore": [
    "brain rules restore x --apply --expect-hash y",
  ],
  // Any other apply an agent makes with `schema_apply_mutations` as well.
  'brain/verbs/schema.ts runBrainSchema apply: "human"': ["brain schema apply --adopt-unattested"],
  // Of every other setting an agent's write is lawful, with `brain_settings` as well.
  'brain/verbs/settings.ts cmdBrainSettings: "human"': [
    "brain settings set repairs.off all",
    "brain settings unset notes.read_paths",
  ],
  "brain/verbs/standing-rules.ts cmdBrainStandingRules: clearOperatorRules": [
    "brain standing-rules clear",
  ],
  "brain/verbs/standing-rules.ts cmdBrainStandingRules: writeOperatorRules": [
    "brain standing-rules set --file x",
  ],
  "dream/queue.ts change: approveWork": ["dream queue approve x"],
  "dream/queue.ts change: rejectWork": ["dream queue reject x --reason y"],
  "view.ts cmdAccept: applyLargeEdit": ["view accept x --apply y"],
};

const MACHINE = "says which machine or agent does the work, not what the owner holds true";
const SETUP =
  "sets up, switches or repairs the brain's storage; its records state facts of the run";
const DREAM_QUEUE = "a step of the dream work, held to the device that owns the dream";
const EVERYDAY = "an everyday command of the board or the topics";
const OWNERS_WORDS = "an agent records the owner's words with it by contract, as its tool does";

const OWNERS_WORDS_REJECT =
  "an agent retires a rule on the owner's words with it, as the memory skill says";

/** The places that ask for no proof, and why. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  'brain/verbs/board.ts cmdBrainBoard: "human"': EVERYDAY,
  "brain/verbs/health-baseline.ts cmdBrainHealthBaseline: writeHealthBaseline":
    "the day from which silence counts, a setting an agent may set as well",
  "brain/verbs/migrate-store-forms.ts runRollback: rollback": SETUP,
  "brain/verbs/migrate-store.ts migrate: migrateStore": SETUP,
  "brain/verbs/pulse-watch.ts cmdRun: startPulseWatch":
    "the service of the board; its page asks for its own origin before it writes",
  "brain/verbs/reject.ts cmdBrainReject: moveToRetired": OWNERS_WORDS_REJECT,
  'brain/verbs/set-primary.ts setPrimaryInStore: "human"': MACHINE,
  'brain/verbs/set-primary.ts setPrimaryWithOwner: "human"': MACHINE,
  "dispatch.ts openStoreCreation: ensureBrainStore": SETUP,
  "dispatch.ts recordFreshSwitchQuietly: recordFreshInstallSwitch": SETUP,
  "dream/agent.ts check: checkDreamAgent": "tries the agent on a brain of its own that it removes",
  'dream/owner.ts ownerUnderConfig: "human"': MACHINE,
  "dream/queue.ts change: cancelWork": DREAM_QUEUE,
  "dream/queue.ts change: retryWork": DREAM_QUEUE,
  "store-device.ts cmdRetire: retireDevice": MACHINE,
  "store-migration-host.ts storeMigrationHost: claimViewWriter": SETUP,
  "store-migration-host.ts storeMigrationHost: ensureBrainStore": SETUP,
  "store.ts claimOnCreate: claimViewWriter": SETUP,
  "store.ts cmdStoreInit: claimDreamOwnerOnCreate": SETUP,
  "store.ts cmdStoreInit: claimOnCreate": SETUP,
  "store.ts recordFreshSwitch: recordFreshInstallSwitch": SETUP,
  "topic.ts handleTopicSubcommand: runTopicAction": EVERYDAY,
  'topic.ts inputOf record: "human"': OWNERS_WORDS,
  "vault/verbs/map.ts cmdVaultMap: loadVaultMap":
    "carries the operator's own archived map into its setting once",
  "view.ts cmdWriter: requestViewWriter": MACHINE,
};

/** Functions of `src/core` whose write of that authority lies more calls away. */
const FARTHER: ReadonlyArray<string> = [
  "applyLargeEdit",
  "applyRestore",
  "clearOperatorRules",
  "clearPulseProjectName",
  "importBankBundle",
  "movePulseItem",
  "writeOperatorRules",
  "writePulseProjectName",
];

/** The name a place has for its own value, where others have the function called. */
const VALUE = '"human"';

interface Unit {
  readonly file: string;
  readonly name: string;
  /** The names called, and {@link VALUE} for such a value, each with the labels of the `case` around it. */
  readonly uses: ReadonlyArray<{ readonly name: string; readonly label: string }>;
}

/** How a record or an input names the field that holds an authority. */
const FIELD_NAMES: ReadonlySet<string> = new Set(["authority", "[AUTHORITY_FIELD]"]);

/** The operators whose right side is the value when the left has none. */
const FALLBACKS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
]);

/** Whether a literal is a value handed on as an authority, not a comparison, a type or a label. */
function isAuthorityGiven(literal: ts.StringLiteral): boolean {
  if (literal.text !== "human") return false;
  let node: ts.Node = literal;
  let parent = node.parent;
  while (
    ts.isAsExpression(parent) ||
    ts.isParenthesizedExpression(parent) ||
    (ts.isBinaryExpression(parent) && FALLBACKS.has(parent.operatorToken.kind)) ||
    (ts.isConditionalExpression(parent) && parent.condition !== node)
  ) {
    node = parent;
    parent = node.parent;
  }
  if (ts.isPropertyAssignment(parent)) {
    const { name } = parent;
    return FIELD_NAMES.has(ts.isStringLiteral(name) ? name.text : name.getText());
  }
  return (
    ts.isCallExpression(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isReturnStatement(parent) ||
    ts.isParameter(parent) ||
    ts.isBindingElement(parent)
  );
}

/** The labels of the `case` clauses that lead to `clause`, those that fall through to it included. */
function labelOf(clause: ts.CaseClause): string {
  const { clauses } = clause.parent;
  const labels = [clause.expression.getText()];
  for (let at = clauses.indexOf(clause) - 1; at >= 0; at--) {
    const before = clauses[at]!;
    if (!ts.isCaseClause(before) || before.statements.length > 0) break;
    labels.unshift(before.expression.getText());
  }
  return labels.map((label) => label.replaceAll('"', "")).join("|");
}

function unitsOf(folder: string): Unit[] {
  const units: Unit[] = [];
  for (const found of new Bun.Glob("**/*.ts").scanSync({ cwd: join(ROOT, folder) })) {
    const file = `${folder}/${found.replaceAll("\\", "/")}`;
    const text = readFileSync(join(ROOT, file), "utf8");
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      const named: Array<readonly [string, ts.Node]> = [];
      if (ts.isFunctionDeclaration(statement)) named.push([statement.name?.text ?? "", statement]);
      else if (ts.isClassDeclaration(statement))
        named.push([statement.name?.text ?? "", statement]);
      else if (ts.isVariableStatement(statement))
        for (const one of statement.declarationList.declarations)
          named.push([one.name.getText(), one]);
      for (const [name, node] of named) {
        const uses: Array<{ name: string; label: string }> = [];
        const visit = (inner: ts.Node, label: string): void => {
          const here = ts.isCaseClause(inner) ? labelOf(inner) : label;
          if (ts.isCallExpression(inner)) {
            const called = inner.expression;
            if (ts.isIdentifier(called)) uses.push({ name: called.text, label });
            else if (ts.isPropertyAccessExpression(called))
              uses.push({ name: called.name.text, label });
          }
          if (ts.isStringLiteral(inner) && isAuthorityGiven(inner))
            uses.push({ name: VALUE, label });
          ts.forEachChild(inner, (child) => visit(child, here));
        };
        visit(node, "");
        units.push({ file, name, uses });
      }
    }
  }
  return units;
}

/** The functions of `src/core` that give the owner's authority, themselves or in one more call. */
function coreWriters(): ReadonlySet<string> {
  const units = unitsOf("src/core").filter(({ name }) => name !== "authorityFromOrigin");
  const callersOf = (names: ReadonlySet<string>): string[] =>
    units.filter(({ uses }) => uses.some((use) => names.has(use.name))).map(({ name }) => name);
  const direct = callersOf(new Set([VALUE]));
  const known = new Set(units.map(({ name }) => name));
  for (const name of FARTHER) if (!known.has(name)) throw new Error(`no function ${name}`);
  return new Set([...direct, ...callersOf(new Set(direct)), ...FARTHER]);
}

/** The places under `src/cli`: the file, the function, the labels of the `case`, and what it calls. */
function places(): string[] {
  const writers = coreWriters();
  const found = new Set<string>();
  for (const { file, name, uses } of unitsOf("src/cli"))
    for (const { name: called, label } of uses)
      if (called === VALUE || writers.has(called))
        found.add(`${file.slice("src/cli/".length)} ${name}${label && ` ${label}`}: ${called}`);
  return [...found].toSorted();
}

// Reads and parses the whole of `src/core` and `src/cli`.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

describe("the owner's authority in the program", () => {
  test("every place that gives it is a command of the table or an exception with its reason", () => {
    expect(places()).toEqual([...Object.keys(OWNERS), ...Object.keys(EXCEPTIONS)].toSorted());
  });

  test("each command named for a place is the owner's", () => {
    for (const [place, commands] of Object.entries(OWNERS))
      for (const command of commands)
        expect(ownerVerbIn(command.split(" "))?.writes, `${place}: ${command}`).toBe(true);
  });
});
