# Spec Delta

## ADDED Requirements

### Requirement: The hook leaves computed words to the program and refuses the statement

The hook SHALL let a command pass whose words of a verb are computed by the shell, since the program checks the call (`owner-verbs`). It SHALL deny every entry of the table of owner's verbs that is written out, and a command whose text names the program and `--as-owner`, the body of a here-document that is certain to be data left out. A command made only of parts that print, search, record or send text SHALL pass, and so SHALL a form of a verb that writes nothing.

#### Scenario: The statement of the owner
- **WHEN** the hook receives a `Bash` call whose command is `run() { o2b "$@"; }; run brain pulse done 5 --as-owner`
- **THEN** it prints a deny decision

#### Scenario: Computed words are left to the program
- **WHEN** the hook receives `Bash` calls whose commands are `run() { bun src/cli/main.ts "$@"; }`, `for c in status doctor; do o2b $c; done`, `$A $B $C`, and a here-document for an interpreter with a line of three words in backticks
- **THEN** it prints nothing for each, and each call proceeds

## MODIFIED Requirements

### Requirement: A pre-tool hook denies an agent's shell run of the verb's writes

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, a shell command any segment of which runs one of the owner's verbs (`owner-verbs`), `o2b brain pulse answer`, `done`, `withdraw`, `reopen`, `checkpoint`, `rename`, `name`, `order`, `adopt` and `move` among them, by the grammar of design D12 (segments, stripped prefixes, the command word, wrappers to a depth of three), with a reason naming `brain_pulse`. Only words written out SHALL count, except the program in front of them. It SHALL also deny a shell command whose text names a write route of the pulse page.

#### Scenario: A post to the page
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && curl -X POST http://127.0.0.1:7857/seen -d '{}'`
- **THEN** it prints a deny decision whose reason names the pulse page

#### Scenario: The main thread runs a close
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && o2b brain pulse done 5 --note x`
- **THEN** it prints a deny decision whose reason names `brain_pulse`

#### Scenario: A multi-line command
- **WHEN** the hook receives `Bash` calls whose commands are `cd repo`, a newline and `o2b brain pulse done 5`; the same with a carriage return and newline; and `o2b brain \`, a newline and `pulse done 5`
- **THEN** it prints a deny decision for each

#### Scenario: An empty assignment
- **WHEN** the hook receives a `Bash` call whose command is `OPEN_SECOND_BRAIN_SESSION_ROLE= o2b brain pulse done 5`
- **THEN** it prints a deny decision

#### Scenario: A launcher, a group or a runner in front
- **WHEN** the hook receives `Bash` calls whose commands are `nohup o2b brain pulse done 5`, `env -i o2b brain pulse done 5`, `sudo -u owner o2b brain pulse done 5`, `(o2b brain pulse done 5)`, `if true; then o2b brain pulse done 5; fi`, `echo $(o2b brain pulse done 5)`, `npx o2b brain pulse done 5`, `bun ./bin/o2b.js brain pulse done 5` and `'o2b' brain pulse "done" 5`
- **THEN** it prints a deny decision for each

#### Scenario: A wrapper inside a command string
- **WHEN** the hook receives `Bash` calls whose commands are `bash -lc 'o2b brain pulse done 5'`, `sh -c "o2b brain pulse done 5"`, `bash -O extglob -c 'o2b brain pulse done 5'`, `env - bash -c 'o2b brain pulse done 5'` and `eval "o2b brain pulse done 5"`
- **THEN** it prints a deny decision for each

#### Scenario: A runner's command string or a here-string runs the verb
- **WHEN** the hook receives `Bash` calls whose commands are `npx -c 'o2b brain pulse done 5'`, `pnpm exec --call 'o2b brain pulse done 5'`, `npm exec --call='o2b brain pulse done 5'`, `bash <<< 'o2b brain pulse done 5'` and `bash -c bash <<< 'o2b brain pulse done 5'`
- **THEN** it prints a deny decision for each, and `cat <<< 'o2b brain pulse done 5'` and `bash -c 'cat' <<< 'o2b brain pulse done 5'` pass with no output

#### Scenario: A shell wrapper around the command
- **WHEN** the hook receives `shell` calls whose commands are the arrays `["bash", "-lc", "o2b brain pulse done 5"]`, `["bash", "-l", "-c", "o2b brain pulse done 5"]`, `["bash", "-euo", "pipefail", "-c", "o2b brain pulse done 5"]` and `["env", "bash", "-c", "o2b brain pulse done 5"]`
- **THEN** it prints a deny decision for each, and the array `["bash", "-lc", "o2b brain pulse show 5"]` passes with no output

#### Scenario: A computed program
- **WHEN** the hook receives `Bash` calls whose commands are `$O2B brain pulse done 5`, `$B src/cli/main.ts brain pulse done 5` and `bun run --no-install $W/src/cli/deps-bootstrap.ts brain pulse done 5`
- **THEN** it prints a deny decision for each

### Requirement: The Windows shells are judged by their text

Inside `cmd`, `powershell` or `pwsh`, the text after the shell's switch SHALL be judged as a command whatever it is meant as, so the verb there is denied also as data.

#### Scenario: Windows shells around the command
- **WHEN** the hook receives `Bash` calls whose commands are `cmd /c"o2b brain pulse done 5"`, `pwsh -OutputFormat Text -Command "o2b brain pulse done 5"`, `cmd /c echo "o2b brain pulse done 5"`, `cmd /c o2b brain pulse list` and `echo cmd /c o2b brain pulse done 5`, and `exec_command` calls with the arrays `["pwsh", "-Command", "echo", "hi;", "o2b", "brain", "pulse", "done", "5"]` and `["cmd.exe", "/c", "git", "commit", "-m", "fix; o2b brain pulse done 5"]`
- **THEN** it prints a deny decision for each call whose text inside `cmd`, `powershell` or `pwsh` holds the verb, also as data, and prints nothing for the reading call and the one that only names `cmd` as data

#### Scenario: Commands that pass
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse show 5`, `o2b brain pulse`, `o2b brain pulse trigger test`, `o2b brain pulse trigger run` and `o2b brain attention-flows`
- **THEN** it prints nothing for each, and each call proceeds

#### Scenario: Accepted misses
- **WHEN** the hook receives `Bash` calls whose commands are `./close-item.sh 5` (a script file that runs the verb), `close5` (an alias or a shell function), the verb echoed into a shell's standard input (a shell reading its script from a pipe) and a script file fed to a shell's standard input (a shell reading its script from a redirected file)
- **THEN** it prints nothing for each, and the program refuses the verb there (`owner-verbs`)
