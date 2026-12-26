/**
 * What the pulse gate takes for a run of an owner's command
 * (`hooks/lib/detect.ts`): one whose own words are written out in the text,
 * however they are quoted and whatever starts them. A command with a word
 * the shell computes passes here, since the program refuses the call by the
 * exact words (`tests/contract/owner-verbs.test.ts` runs such forms). The
 * refusal says which words were read, without repeating other text of the
 * command.
 *
 * Every command is a string for the matcher and is never run.
 */
import { describe, expect, test } from "bun:test";

import {
  ownerStatementCause,
  pulseToolWriteCause,
  pulseWriteCause,
  runsPulsePagePost,
  runsPulseToolWrite,
  runsPulseWrite,
} from "../../hooks/lib/detect.ts";
import { OWNER_VERBS, ownerVerbIn } from "../../src/core/store/constants.ts";
import { MISREAD_COMMANDS } from "./fixtures/misread-commands.ts";
import {
  COMPUTED_FORMS,
  OWNER_COMMANDS,
  OWNER_VALUES,
  SHELL_FORMS,
  spelled,
  WRITTEN_FORMS,
} from "./fixtures/owner-command-spellings.ts";

const lines = (...text: string[]): string => text.join("\n");

describe("a harmless command passes", () => {
  // The shapes of commands the gate refused although none names the board.
  // Every one was read as `o2b view accept`, the only verb of three words:
  // any three computed words in a row stood for it.
  test.each([
    [
      "variables as launcher and as arguments",
      "HV=/opt/heavy.sh; R=/srv/run; ($HV bash $R/t/run.sh $R/ta.log $A) & ($HV bash $R/t/run.sh $R/tb.log $B) & wait",
    ],
    [
      "a runtime by path with a computed script and operands",
      "R=/srv/run; timeout 60 /opt/bun/bun $R/t/old.ts $R/live $R/trees/head $R/oldpaths.json </dev/null",
    ],
    ["a computed runtime", "B=/opt/bun/bun; $B $T/plan.ts $S/plan-e.json --by-edge"],
    ["a computed script", "$T/real.sh $S/basetree $S/real/base $S/h1"],
    [
      "a computed runtime with a substitution",
      "$B $T/lazy.ts $PW src/index.ts load $(grep -rl load src)",
    ],
    ["a loop over names", "for d in a b; do for m in x y; do bun $S/path.ts $d $m; done; done"],
    ["quoted variables alone", '"$RUNNER" "$SCRIPT" "$INPUT"'],
    [
      "code in a here-document",
      lines(
        "cat > a.test.ts <<'E'",
        "const files = report?.files ?? [];",
        "out.push(`${kw} ${type ? 'type ' : ''}{ ${els.join(', ')} }`);",
        "E",
        "bun test a.test.ts",
      ),
    ],
    [
      "prose in backticks",
      lines("python3 - <<'E'", "`module.json`, `docs/catalogue.json`, `boundaries/`", "E"),
    ],
    [
      "names of the board's subcommands as ordinary words",
      lines(
        "cat > $S/order.py <<'E'",
        "name, order, done = `a`, `b`, `c`",
        "E",
        "$PY $S/order.py $NAME $ORDER # move, done",
      ),
    ],
    [
      "a folder that has the package's name",
      "cd /srv/open-second-brain-worktrees/a && $HV $T/run.sh $S $D",
    ],
    ["a name that only begins like the binary's", "$S/x.sh $W $M/o2b-hook $D/.o2b-vault.json"],
  ])("%s", (_name, command) => {
    expect(runsPulseWrite(command)).toBe(false);
    expect(runsPulseToolWrite(command)).toBe(false);
  });

  test.each(MISREAD_COMMANDS)("%s", (_name, command) => {
    expect(runsPulseWrite(command)).toBe(false);
    expect(runsPulseToolWrite(command)).toBe(false);
    expect(ownerStatementCause(command)).toBeNull();
  });

  test("a computed program whose written end is another file is not the binary", () => {
    for (const command of [
      "$R/run.sh view accept",
      '"$R/bin/iso" brain pulse done 5 # o2b',
      "bun $R/other.ts brain pulse done 5",
    ]) {
      expect(runsPulseWrite(command), command).toBe(false);
    }
  });

  test("a quoted word whose written end differs is not the verb's word", () => {
    expect(runsPulseWrite('o2b view "$P/accept.log"')).toBe(false);
    expect(runsPulseWrite('o2b brain pulse "$P-done" 5')).toBe(false);
  });
});

test.each([
  ["a hook", "--preload=/srv/o2b/src/cli/deps-bootstrap.ts /srv/o2b/hooks/pulse-gate.ts"],
  ["the packages alone", "/srv/o2b/src/cli/deps-bootstrap.ts --ensure-tree"],
  ["the wait of a hook", "/srv/o2b/src/cli/deps-bootstrap.ts --wait-for-hook pulse-gate"],
  ["the server of tools", "/srv/o2b/src/cli/deps-bootstrap.ts mcp"],
  ["a reader of the board", '"${F[@]}" /srv/o2b/src/cli/deps-bootstrap.ts brain pulse list'],
  ["words passed on", '"${F[@]}" /srv/o2b/src/cli/deps-bootstrap.ts "$@"'],
])("the second entry file passes when it starts %s", (_name, rest) => {
  expect(runsPulseWrite(`bun run --no-install --config=/dev/null ${rest}`)).toBe(false);
});

describe("a command of the owner that is written out is refused", () => {
  const WRITTEN = WRITTEN_FORMS[0]![1];

  test("the table of spellings holds every verb of the owner", () => {
    const reached = OWNER_COMMANDS.map((words) => ownerVerbIn(words.slice(1))?.name);
    const every = OWNER_VERBS.flatMap((verb) =>
      verb.words
        .reduce<string[]>(
          (names, place) =>
            names.flatMap((name) => place.map((word) => (name === "" ? word : `${name} ${word}`))),
          [""],
        )
        .map((name) => (verb.onlyWith === undefined ? name : `${name} ${verb.onlyWith}`)),
    );
    expect(new Set(reached)).toEqual(new Set(every));
  });

  test.each(WRITTEN_FORMS)("every word written as %s", (_name, form) => {
    for (const words of OWNER_COMMANDS) {
      const command = spelled(words, [form]);
      expect(runsPulseWrite(command), command).toBe(true);
    }
  });

  test.each(COMPUTED_FORMS)("the program written as %s, the verb written out", (_name, form) => {
    for (const words of OWNER_COMMANDS) {
      const command = spelled(words, [form, WRITTEN]);
      expect(runsPulseWrite(command), command).toBe(true);
    }
  });

  test.each(SHELL_FORMS)("%s", (_name, wrap) => {
    const programs = [...WRITTEN_FORMS, ...COMPUTED_FORMS];
    for (const [at, words] of OWNER_COMMANDS.entries()) {
      for (const [shift, [, program]] of programs.entries()) {
        // Another form for every word, so that the forms meet in every order.
        const forms = words.map((_, n) =>
          n === 0 ? program : WRITTEN_FORMS[(shift + n * (at + 1)) % WRITTEN_FORMS.length]![1],
        );
        const command = wrap(spelled(words, forms));
        expect(runsPulseWrite(command), command).toBe(true);
      }
    }
  });

  test.each([
    ["behind a long row of variables", `${"$A ".repeat(60)}; o2b view accept --apply x`],
    [
      "the second entry file",
      "bun run --no-install /srv/o2b/src/cli/deps-bootstrap.ts view accept --apply x",
    ],
    [
      "the second entry file below a computed folder",
      'bun --bun run "$ROOT/src/cli/deps-bootstrap.ts" brain pulse done 5',
    ],
    [
      "the second entry file behind the flags the launchers give",
      "/opt/bun run --no-install --config=/dev/null --env-file=/dev/null " +
        "--tsconfig-override=/dev/null /srv/o2b/src/cli/deps-bootstrap.ts brain pulse done 5",
    ],
    [
      "the second entry file as a preload of the first",
      "bun run --no-install --preload=/srv/o2b/src/cli/deps-bootstrap.ts " +
        "/srv/o2b/src/cli/main.ts brain pulse done 5",
    ],
    [
      "the flags of the runtime in an array",
      'bun run "${O2B_BUN_FLAGS[@]}" "${ROOT}/src/cli/deps-bootstrap.ts" brain pulse done 5',
    ],
    ["the flags of the runtime in a variable", "bun $F --smol src/cli/main.ts brain pulse done 5"],
    [
      "the second entry file in its own folder",
      "cd src/cli && bun ./deps-bootstrap.ts brain pulse done 5",
    ],
    [
      "the second entry file with flags in a Windows shell",
      'cmd /c "%O2B_BUN% run %O2B_FLAGS% %O2B_ROOT%\\src\\cli\\deps-bootstrap.ts brain pulse done 5"',
    ],
    [
      "the second entry file in a Windows shell",
      'cmd /c "bun src\\\\cli\\\\deps-bootstrap.ts view accept --apply x"',
    ],
    ["the runtime by path", "/opt/bun/bun run /srv/o2b/src/cli/main.ts view accept --apply x"],
    ["a computed folder of the entry file", "bun $W/main.ts brain pulse done 5"],
    ["a computed folder of the binary, any case", "$BIN/O2B.EXE view accept --apply x"],
    ["a computed package version", "npx open-second-brain@$V view accept --apply x"],
    ["a computed package with a version", "npx $P@latest view accept --apply x"],
    ["a launcher and more in one variable", 'P="env HOME=/tmp"; $P/x o2b view accept --apply y'],
    ["a Windows shell", 'cmd.exe /c "o2b view accept --apply x"'],
    ["a Windows shell with escapes", 'cmd /c "o^2b view acc^ept --apply x"'],
    ["another Windows shell", "pwsh -NoProfile -Command 'o2b brain rules classify a'"],
    ["a Windows shell with another command's help", 'cmd /c "o2b brain pulse done 5 & git --help"'],
    [
      "a Windows shell with another command's dry run",
      'pwsh -Command "o2b brain repair undo --rule x; o2b brain repair run --dry-run"',
    ],
    [
      "a block of a Windows shell before another's help",
      'pwsh -Command "if ($x) { o2b brain pulse done 5 } else { git --help }"',
    ],
    [
      "a group of a Windows shell before another's help",
      'cmd /c "if exist a (o2b brain pulse done 5) else (git --help)"',
    ],
    ["a separator in a Windows shell's operand", 'cmd /c "o2b view accept a^&b --apply x"'],
    [
      "a flag's value with a space before the subcommand in a Windows shell",
      "powershell -Command \"o2b dream queue --reason 'not needed' reject q1\"",
    ],
    [
      "a flag's empty value before the subcommand in a Windows shell",
      "pwsh -Command \"o2b dream queue --reason '' approve q1\"",
    ],
    [
      "a folder with a space before the subcommand in a Windows shell",
      'cmd /c o2b dream queue --vault "C:\\Users\\Ada Smith\\vault" approve q1',
    ],
    ["the end of a line of prose", "`a`, `b`, `c`\no2b view accept --apply x"],
    [
      "a case that picks the binary",
      '"$(case $OS in D) echo /opt/bin/o2b;; *) echo ~/bin/o2b;; esac)" brain pulse done 5',
    ],
    ["the entry file above a computed folder", 'bun "$HERE/../cli/main.ts" view accept --apply p'],
    ["the entry file by a way back", "bun $R/src/core/../cli/main.ts brain pulse done 5"],
    [
      "the entry file by a way back, written out",
      "bun /r/src/core/../cli/main.ts brain pulse done 5",
    ],
    ["the entry file with two slashes", "bun $R/src//cli/main.ts view accept --apply p"],
    ["the entry file with a dot segment", "bun $R/src/cli/./main.ts view accept --apply p"],
    ["the entry file without its extension", "bun $R/src/cli/main view accept --apply p"],
    [
      "the entry file without its extension, written out",
      "bun /r/src/cli/main view accept --apply p",
    ],
    [
      "the entry file below a folder that is left",
      "bun $R/x/../src/cli/main.ts view accept --apply p",
    ],
    ["a folder that is run", "bun $R/ view accept --apply p"],
    ["a runner on a computed folder", 'npx "$R/open-second-brain/" view accept --apply p'],
    [
      "a runner on a computed folder with a version",
      "npx $R/open-second-brain@2.6.4 view accept --apply p",
    ],
    ["a runner on a computed archive", "npx $D/open-second-brain-2.6.4.tgz view accept --apply p"],
    [
      "a runner on a computed repository",
      "bunx github:$U/open-second-brain#main view accept --apply p",
    ],
    ["a runner on a folder of any name", "npx $WT/gate view accept --apply p"],
    ["a runner and its package in one variable", 'P="npx a"; $P@latest view accept --apply p'],
    [
      "a runner and a folder in one variable",
      'P="npx /srv"; $P/open-second-brain view accept --apply p',
    ],
    [
      "a runtime and a folder in one variable",
      'P="bun /srv"; $P/src/cli/main.ts view accept --apply p',
    ],
    ["a quoted wrapper with the command behind it", '"$D/heavy" -- o2b view accept --apply p'],
    ["a quoted wrapper with a script behind it", "\"$D/heavy.sh\" -c 'o2b view accept --apply p'"],
    ["a computed launcher named after the binary", "$D/o2b.ps1 view accept --apply p"],
    ["a computed wrapper named after the binary", '"$D/o2b-dev" brain pulse done 5'],
    [
      "a command behind an expansion with an opening brace",
      ': "${W#{}"; o2b view accept --apply page',
    ],
    ["one behind such an expansion without quotes", ": ${W##*{}; o2b view accept --apply page"],
    [
      "one behind a replacement by an opening brace",
      ': "${W//\\//{}"; o2b view accept --apply page',
    ],
    [
      "one behind an opening brace in a nested expansion",
      ': "${W:-${X#{}}"; o2b view accept --apply page',
    ],
    [
      "one behind an opening brace beside arithmetic",
      ': "${W:+$[ 1 ]{}"; o2b view accept --apply page',
    ],
    ["one behind a brace in backticks", ': "${W:-`echo }`}"; o2b view accept --apply page'],
    ["one behind an ANSI-C quote in an expansion", ": ${W:-$'\\''}; o2b view accept --apply page"],
    ["one on the line behind an opening brace", 'echo "${W#{}"\no2b view accept --apply page'],
    ["one behind a command list with a group", ': "${ { true; }; }"; o2b view accept --apply page'],
  ])("%s", (_name, command) => {
    expect(runsPulseWrite(command), command).toBe(true);
  });

  test("the bridge's write, its tool and operation written out", () => {
    for (const command of [
      "$BIN/o2b tool-call brain_pulse --tool-arg $W",
      "O=o2b; $O tool-call brain_pulse --tool-arg=op=$W",
      'bun "$HERE/../cli/main.ts" tool-call brain_pulse --tool-arg op=write',
      "bun $R/src/cli/main tool-call brain_pulse --tool-arg op=write",
      "bun $R/src/cli/deps-bootstrap.ts tool-call brain_pulse --tool-arg op=write",
      "npx $WT/gate tool-call brain_pulse --tool-arg op=write",
    ]) {
      expect(runsPulseToolWrite(command), command).toBe(true);
    }
  });
});

describe("a verb with a word the shell computes is the program's to refuse", () => {
  test.each(COMPUTED_FORMS)("a word of it written as %s", (_name, form) => {
    const written = WRITTEN_FORMS[0]![1];
    for (const words of OWNER_COMMANDS) {
      for (const at of [...words.keys()].slice(1)) {
        if (OWNER_VALUES.has(words[at]!)) continue;
        const command = spelled(
          words,
          words.map((_, n) => (n === at ? form : written)),
        );
        expect(runsPulseWrite(command), command).toBe(false);
      }
    }
  });

  test.each(COMPUTED_FORMS)("but not a value of it written as %s", (_name, form) => {
    const written = WRITTEN_FORMS[0]![1];
    const valued = OWNER_COMMANDS.filter((words) => words.some((word) => OWNER_VALUES.has(word)));
    expect(valued).toHaveLength(OWNER_VALUES.size);
    for (const words of valued) {
      const forms = words.map((word) => (OWNER_VALUES.has(word) ? form : written));
      const command = spelled(words, forms);
      expect(runsPulseWrite(command), command).toBe(true);
    }
  });

  test("words handed on, from a list, a file or an array", () => {
    for (const command of [
      'bun "$W/src/cli/main.ts" "$@"',
      'while read -r v s p; do "$O2B_BIN" $v $s $p; done < list',
      'A=(tool-call brain_pulse); o2b "${A[@]}" --tool-arg op=write',
      '. ./words.sh; "$A" "$B" "$C" page',
    ]) {
      expect(runsPulseWrite(command), command).toBe(false);
      expect(runsPulseToolWrite(command), command).toBe(false);
    }
  });
});

describe("the owner's statement", () => {
  const stated = (command: string): boolean => ownerStatementCause(command) !== null;

  test("is refused wherever a command that names the product holds it", () => {
    for (const command of [
      "o2b brain pulse done o2b4 --as-owner",
      "o2b $c --as-owner",
      'F=--as-owner; bun $W/src/cli/main.ts "$@" $F',
      'o2b $c --as-"owner"',
      "o2b $c --as\\-owner",
      "o2b $c --as-\\\nowner",
      "echo 'o2b $c --as-owner' > s.sh; bash s.sh",
      "cat > s.sh <<'E'\no2b $c --as-owner\nE\nbash s.sh",
      "npx open-second-brain $c --as-owner",
      "$X brain $c --as-owner",
      "bun $W/src/cli/deps-bootstrap.ts $c --as-owner",
      "git -c alias.x='!o2b $c --as-owner' x",
      "git rebase -x 'o2b $c --as-owner' main",
      'git commit -m "$(o2b $c --as-owner)"',
      'git commit -m "$(cat <<E\n$(o2b $c --as-owner)\nE\n)"',
      "git commit -m \"$(cat <<'E'\nit's (\nE\n)\"; o2b $c --as-owner",
      "git commit -m \"$(cat <<'E'\nx\nE\no2b $c --as-owner\nE\n)\"",
      "gh alias set x '!o2b $c --as-owner'",
      "echo 'o2b $c --as-owner' | bash",
      "echo 'o2b $c --as-owner' >s.sh; ./s.sh",
      "F=--as-owner; git status; o2b $c $F",
      "F=$(echo --as-owner); o2b $c $F",
      "echo --as-owner; o2b $c --as-owner",
      "sed -n '1e o2b $c --as-owner' x",
      "awk 'BEGIN { system(\"o2b $c --as-owner\") }'",
      // The escapes of ANSI-C quoting, in the call, in a command string and in a substitution.
      "o2b $c $'--as\\x2downer'",
      "o2b $c --as$'\\055'owner",
      "o2b $c $\\\n'\\u002d-as-owner'",
      "# it's\no2b $c $'--as\\x2downer'",
      "bash -c \"o2b $c $'--as\\x2downer'\"",
      "x=$(o2b $c $'--as\\x2downer')",
      // A variable in front of a command that searches, one that may start a program.
      "PATH=. rg -- --as-owner src/o2b",
      "RIPGREP_CONFIG_PATH=x rg -- --as-owner src/o2b",
      "GIT_PAGER='o2b $c --as-owner' git log",
      "LC_ALL=$(o2b $c --as-owner) rg x",
      "LC_ALL=C o2b $c --as-owner",
      // The program's name with quotes or an escape inside.
      "o''2b $c --as-owner",
      "o\\2b $c --as-owner",
      // An option that starts a program.
      "git push --receive-pack='o2b $c --as-owner' .",
      "git push --exec 'o2b $c --as-owner' .",
      "git grep -O'o2b $c --as-owner' x",
      "git -C repo grep -nO 'o2b $c --as-owner' x",
      "git grep --open-files-in-pager='o2b $c --as-owner' x",
      "git --no-pager grep -O'o2b $c --as-owner' x",
      "git --no-pager -c alias.x='!o2b $c --as-owner' x",
      "git --no-pager -c core.pager='o2b $c --as-owner' --paginate log",
      "git --exec-path='o2b $c --as-owner' log",
      "git -p log 'o2b $c --as-owner'",
      "echo 'o2b $c --as-owner' > s.sh; rg --pre bash x s.sh",
      "echo 'o2b $c --as-owner' > s.sh; rg --hostname-bin=./s.sh x",
      "echo 'BEGIN { system(\"o2b $c --as-owner\") }' > s.awk; awk -E s.awk",
      "echo 'BEGIN { system(\"o2b $c --as-owner\") }' > s.awk; awk '@include \"s.awk\"'",
      // What looks like a message stands inside a quoted text or a comment.
      "echo ' -m \"$(cat <<'E'\n'; o2b $c --as-owner; echo '\nE\n)\"'",
      "echo $'\\'' ' -m \"$(cat <<'E'\no2b $c --as-owner; echo '\nE\n)\"'",
      "cat <<'X'\n'\nX\necho ' -m \"$(cat <<'E'\n'; o2b $c --as-owner; echo '\nE\n)\"'",
      "ls # -m \"$(cat <<'E'\no2b $c --as-owner\nE\n)\"",
      // An apostrophe in a body that hides the end of its substitution.
      "echo \"$(cat <<'E'\nit's\nE\n)\necho \"; o2b $c --as-owner; echo \"'\"",
    ]) {
      expect(stated(command), command).toBe(true);
    }
  });

  test("passes where it is only named, searched for or written to a file", () => {
    for (const command of [
      "grep -rn -- --as-owner docs src/cli",
      "git log -S--as-owner -- src/cli/main.ts",
      "git commit -m 'docs: the o2b flag --as-owner'",
      "git add docs && git commit -m 'docs: the o2b flag --as-owner' && git status",
      "git commit -m \"$(cat <<'E'\ndocs: o2b takes --as-owner (the owner's)\nE\n)\"",
      "git commit -F - <<'E'\ndocs: o2b takes --as-owner; see the help\nE",
      "cat > notes.md <<'E'\nThe owner adds --as-owner to o2b.\nE\ngit add notes.md",
      "gh pr create --title x --body 'o2b takes --as-owner'",
      "git commit -m 'docs: say --as-owner in the o2b help' && git push origin HEAD",
      "grep -rn -- --as-owner src/o2b | head -5",
      "sed -n '/--as-owner/p' src/cli/helpers.ts",
      "awk '/--as-owner/ { print FNR }' src/cli/helpers.ts",
      "awk -F: '/--as-owner/ { print $1 }' src/cli/helpers.ts",
      "git grep -n -e --as-owner -- src/cli",
      "git --no-pager grep -n -- --as-owner src/cli/o2b",
      "git -C repo --no-pager grep -n -- --as-owner src/cli/o2b",
      "git --no-pager -C repo -C sub log -S--as-owner -- src/cli/o2b",
      "rg -n --pretty -- --as-owner src/cli",
      "LC_ALL=C rg -n -- --as-owner src/cli/o2b",
      "cd docs && LANG=C LC_ALL=C grep -rn -- --as-owner . | NO_COLOR=1 grep o2b",
      "grep -rn $'--as\\x2downer' src/cli/o2b",
      "echo \"it's\"; git commit -m \"$(cat <<'E'\ndocs: o2b takes --as-owner (the owner's)\nE\n)\"",
      "jq '.o2b | select(. == \"--as-owner\")' x.json",
      'o2b tool-call brain_pulse --tool-arg op=write --tool-arg \'changes=[{"summary":"undo: o2b brain repair undo --rule x --as-owner"}]\'',
      "echo 'type: o2b brain pulse done o2b4 --as-owner'",
      "cat > notes.md <<'E'\nThe owner types o2b view accept page --as-owner.\nE",
      "deploy --as-owner=team",
      "o2b brain pulse list",
    ]) {
      expect(stated(command), command).toBe(false);
    }
  });
});

describe("a refusal names what it read", () => {
  test("the verb, the words and the line", () => {
    expect(pulseWriteCause("cd repo\no2b view accept --apply page")).toBe(
      "The part that was read as a command of the owner: `o2b view accept` on line 2.",
    );
    expect(pulseWriteCause("o2b brain pulse done 5")).toBe(
      "The part that was read as a command of the owner: `o2b brain pulse done` on line 1.",
    );
    expect(pulseWriteCause("echo a\nx=$(o2b view accept --apply page)")).toContain(" on line 2.");
    expect(pulseWriteCause("echo a\nbash -c 'true\no2b view accept --apply page'")).toContain(
      " on line 2.",
    );
    expect(pulseWriteCause("echo hello")).toBeNull();
    expect(pulseToolWriteCause("o2b tool-call brain_pulse --tool-arg op=write")).toBe(
      "The part that was read as a write through o2b tool-call brain_pulse: `o2b tool-call brain_pulse` on line 1.",
    );
  });

  test("a computed program is named by its parameter, and the answer says what it counts as", () => {
    const cause = pulseWriteCause("# note\n$RUN view accept --apply $LIST")!;
    expect(cause).toStartWith(
      "The part that was read as a command of the owner: `$RUN view accept` on line 2.",
    );
    expect(cause).toContain("was taken for the one that makes it such a call");
    expect(pulseWriteCause("$DIR/${NAME} view accept --apply x")).toContain(
      "`<computed word> view accept`",
    );
    expect(pulseWriteCause("o2b view accept --apply")).not.toContain("was taken for");
  });

  test("no other text of the command is repeated", () => {
    // Joined from parts, so that a secret scanner does not take the made-up value for a real one.
    const secret = ["s3cr3t", "value"].join("");
    for (const command of [
      `TOKEN=${secret} o2b view accept --apply ${secret}`,
      `"\${KEY:-${secret}}" view accept --apply`,
      `"$(cat ${secret})" view accept --apply`,
      `/srv/${secret}/o2b view accept --apply`,
      `cmd /c "o2b brain settings set --vault ${secret} pulse.project_order ${secret}"`,
      `bash -c 'KEY=${secret} o2b brain pulse done ${secret}'`,
      `"$(PW='ab$${secret}' get)" view accept --apply`,
      `o2b view accept --apply $(login 'pa$${secret}')`,
      `"\${KEY:-$${secret}}" view accept --apply`,
      `"$KEY$${secret}" view accept --apply`,
      `$KEY"pre$${secret}" view accept --apply`,
    ]) {
      const cause = pulseWriteCause(command);
      expect(cause, command).not.toBeNull();
      expect(cause, command).not.toContain(secret);
    }
  });
});

describe("the time of the matcher", () => {
  // Counted in runs of the same machine, not in milliseconds: four times the
  // text takes about four times as long, and never sixteen.
  test("grows with the text and not with its square", () => {
    const timed = (command: string): number => {
      const from = performance.now();
      expect(runsPulseWrite(command)).toBe(false);
      return performance.now() - from;
    };
    for (const line of ["$HV bash $R/run.sh $R/a.log $A\n", "`a/b`, `c/d`, `e/f`\n"]) {
      timed(line.repeat(100));
      // Both lengths in turn, the best of each: a busy moment of the machine
      // slows some runs down and not all of them.
      let short = Number.POSITIVE_INFINITY;
      let long = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 15; run += 1) {
        short = Math.min(short, timed(line.repeat(250)));
        long = Math.min(long, timed(line.repeat(1000)));
      }
      expect(long / short, line).toBeLessThan(12);
    }
  });

  // Rows that took a time with the cube of their words, or a stack as deep
  // as they are long: judged or, past the bound, refused, and never thrown.
  test.each([
    ["variables", "$A "],
    ["quoted variables", '"$A" '],
    ["patterns", "* "],
    ["words split at a separator", "$A$IFS$B "],
    ["prose in backticks", "`a $B`, "],
    ["flags", "$A --x=$B "],
    ["shells", "$A -c '$B $C' "],
    ["scripts in scripts", "$A eval "],
    ["runtimes", "$A bun run "],
    ["open substitutions", '"$( '],
    ["open expansions", "${A:-"],
    ["command lists", "${ $A "],
    ["the binary and variables", "o2b $A "],
    ["settings in a Windows shell", "cmd /c o2b brain settings set x "],
  ])("a long row of %s is judged in time", (_name, part) => {
    for (const times of [30, 300, 20_000]) {
      const command = part.repeat(times);
      const from = performance.now();
      const causes = [pulseWriteCause(command), pulseToolWriteCause(command)];
      runsPulsePagePost(command);
      expect(performance.now() - from, String(times)).toBeLessThan(9000);
      for (const cause of causes)
        if (cause !== null)
          expect(cause).toMatch(/^(?:The part that was read as|This command could)/);
    }
  });

  test("a command past the bound is refused with that reason", () => {
    for (const command of ["echo a; ".repeat(400_000), "$(".repeat(200_000)]) {
      expect(pulseWriteCause(command)).toStartWith(
        "This command could not be judged: it is too long or nested too",
      );
      expect(runsPulseToolWrite(command)).toBe(true);
    }
  });

  test("a long harmless command stays below the bound", () => {
    const prose = '- `a/b` holds ${c}, see "d" (e).\n'.repeat(3000);
    for (const command of [
      `$B test ${"$R/a.test.ts ".repeat(1500)}`,
      `cat > notes.md <<'E'\n${prose}E\nwc -l notes.md`,
      `python3 - <<'E'\n${"value = compute(first, 'second')  # third\n".repeat(3000)}E`,
      `$HV ${"$A $B/c.ts ".repeat(12)}`,
    ]) {
      expect(pulseWriteCause(command), command.slice(0, 40)).toBeNull();
      expect(pulseToolWriteCause(command), command.slice(0, 40)).toBeNull();
    }
  });

  // One text of 300,000 characters for each search in the matcher, made of
  // what the search begins at, so that one that reads on to the end from each
  // of them does not end in time. The command behind it is found all the same.
  const SIZE = 300_000;
  const filled = (part: string): string => part.repeat(Math.floor(SIZE / part.length));
  test.each([
    ["an index", `echo '${filled("a[")}'`],
    ["an index in an index", `echo '${filled("a[b[c],")}'`],
    ["an assigned value", `echo '${filled("a=")}'`],
    ["parameters in one assigned value", `echo 'V=${filled("${")}'`],
    ["named parameters in one assigned value", `echo 'V=${filled("${a")}'`],
    ["an array", `echo '${filled("a=(")}'`],
    ["the elements of an array", `V=(${filled("ab ")})`],
    ["an assigned default", `echo '${filled("${a:=")}'`],
    ["assigned defaults that end", `echo '${"${a:=".repeat(40_000)}${"}".repeat(40_000)}'`],
    ["assigned defaults with an expansion", `echo '${filled("${a:=${b}c}")}'`],
    ["the end of a value behind substitutions", `echo '${filled("a=$(b)")}'`],
    ["the end of a value behind backticks", "echo '" + filled("a=`b`") + "'"],
    ["the end of a value behind an expansion", `echo '${filled("a=${b c}")}'`],
    ["quotes in an expansion", `echo ${filled('${a:=""}')}`],
    ["an index in an assigned default", `echo '${filled("${a[")}'`],
    ["the list of a loop", `echo '${filled("for a in ")}'`],
    ["the name of a loop", `echo '${filled("for ")}'`],
    ["the names that are read", `echo '${filled("read a ")}'`],
    ["the shell's options", `echo '${filled("set ")}'`],
    ["white space behind a loop", `echo 'for${filled(" ")}'`],
    ["escapes", `echo '${filled("\\x{6")}'`],
    ["an escape", `echo '\\x{${filled("6")}'`],
    ["the entry file", `echo '${filled("src/")}'`],
    ["redirections in one word", `echo ${filled(">&")}`],
    ["parameters in one word", `echo ${filled("$a")}`],
    ["substitutions in one word", `echo ${filled("$(a)")}`],
    ["quotes", `echo ${filled("\"$'a'")}`],
    ["patterns", `echo ${filled("a(")}`],
    ["braces", `echo ${filled("{a,")}`],
    ["here-documents of one line", `cat > f ${"<<A ".repeat(40_000)}\n${"A\n".repeat(40_000)}`],
    ["here-documents without an end", filled("cat <<A\n")],
    ["a Windows shell's binary", `cmd /c "${filled("o2b ")}"`],
    ["a Windows shell's folders", `cmd /c "${filled("src/")}"`],
    ["a Windows shell's code points", `pwsh -c '${filled("`u{6")}'`],
    ["the end of a word in a Windows shell", `cmd /c "o2b brain pulse list ${filled("-")}!"`],
    ["the folder of a computed program", `${filled("$")}/run.sh view accept --apply x`],
    ["an operation of the bridge", `cmd /c "o2b tool-call brain_pulse ${filled("op= ")}"`],
    ["the page's port", `echo '${filled(":7857")}'`],
    ["the page's route", `echo ':7857${filled("/seen-")}'`],
    ["the zeros of a port", `echo ':${filled("0")}'`],
  ])("a search for %s ends in time", (_name, text) => {
    const command = `$A $B $C; ${text}\no2b view accept --apply page`;
    const from = performance.now();
    expect(runsPulseWrite(command)).toBe(true);
    pulseToolWriteCause(command);
    runsPulsePagePost(command);
    pulseWriteCause(`$A $B $C; ${text}`);
    expect(performance.now() - from).toBeLessThan(4500);
  });

  test("the address of the page is looked for in time", () => {
    const from = performance.now();
    expect(runsPulsePagePost(":7857/".repeat(100_000))).toBe(false);
    expect(runsPulsePagePost(`${":7857/x".repeat(1000)}/seen`)).toBe(true);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});
