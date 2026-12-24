# decision-model-module Specification

## Purpose

Define how Open Second Brain exposes the decision model as one declared module: the boundary, the host inputs, the asker other modules receive, the command it owns, the requests and answers that must not change, and the promises it keeps.

## Requirements

### Requirement: One declared domain module owns the decision model

`core/decision-model` SHALL be a domain module of tier 1 rooted at `src/core/decision-model/`, declared in place over the files of that unit with the new files `index.ts`, `module.json` and the asker factory `asker.ts`. The module SHALL reach the level declared, not graduated.

#### Scenario: The file set

- **WHEN** the declared tree is listed
- **THEN** `src/core/decision-model/` holds the files of the unit at their paths on the base, `index.ts`, `module.json` and the asker factory, and no file of the unit has moved

#### Scenario: The level after the declaration

- **WHEN** the module is measured on the result
- **THEN** the listing prints `level declared` with an `unmet` line for the exceptions, the recorded breaches and the exceptions on the contract page, and none for the planned files under the root or for shims

### Requirement: The declaration names its dependencies

`allow` SHALL list exactly the declared modules the module imports by any kind of edge, and `exceptions` SHALL list one entry per other imported source file, whose `until` takes the form rule M1 gives for its target with the owner the catalogue plans. No entry SHALL name a shim or take the form `the import is removed`. Both catalogue forms SHALL agree with the declaration in layer, tier and `allow`.

#### Scenario: An exception names the wrong owner

- **WHEN** the entry for `core/answers/route-scope.ts`, which `core/answers` plans, names `core/audit` as the owner that claims it
- **THEN** the gate gives an M1 finding naming the file

#### Scenario: A dependency is omitted

- **WHEN** a file of the module imports a file in no declared module that `exceptions` does not list
- **THEN** the gate rejects the declaration under M2 and names the file

#### Scenario: The tier disagrees with the catalogue

- **WHEN** the declaration states tier 2 while the catalogue states tier 1
- **THEN** the gate reports that the declaration and the catalogue row disagree

#### Scenario: No import against the planned order

- **WHEN** a file of the module imports a file of a later module, such as the labels file of `core/claims`
- **THEN** the gate fails under M2 or D1, and the comparison with the saved base exits 1 on the new member of a module cycle and the grown unlisted proposals

### Requirement: The door is the only public entry

`src/core/decision-model/index.ts` SHALL export the value `openDecisionModel` and type names only, each forwarded from the file that declares it. Loading the door SHALL load the door and `src/core/decision-model/open.ts` and no other source file. A file outside the module SHALL reach any other file of the module only through an edge recorded when the module was declared.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door and the members of every group are compared with the pinned inventory
- **THEN** the only value is `openDecisionModel`, every former value is a member of exactly one group beside `rerank`, and every name and source binding matches

#### Scenario: The door is loaded

- **WHEN** the static value closure of the door is computed
- **THEN** it holds the door and the opener only

#### Scenario: An importer bypasses the door

- **WHEN** the command handler imports `runDecision` from `src/core/decision-model/run.ts` after the declaration
- **THEN** the gate fails under D1 for that importer and target

### Requirement: Every decision model operation is a member of one group

The handle `openDecisionModel()` returns SHALL have the method `groups` and one method for each group pinned in the door test, among them `config` and `rerank`. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports, and each member SHALL be the identical binding its file declares. Every value the door exported before SHALL be a member of exactly one group beside `rerank`, the read group that repeats the members the rerank of a search reads.

#### Scenario: A group is loaded

- **WHEN** a group method of the handle resolves
- **THEN** its members are the names the door test pins, each identical to the export of its file

### Requirement: A decision model group loads where an operation runs

A group SHALL be loaded where an operation runs; the light door itself MAY be imported statically, and a value another module reads while its file loads SHALL NOT come from it.

#### Scenario: A value read while a file loads

- **WHEN** another module needs a decision model value while its own file loads
- **THEN** it takes the value from the file that declares it and not from the light door

### Requirement: Host values arrive from the caller

The environment SHALL be a required input of every entry point of the module and of every option type that forwards it, with no default, fallback or empty record standing in for it in the module or in a portable consumer. Only composition, hooks, scripts and host code SHALL pass the environment of their caller: the process environment on the command line, in hooks and in scripts, and the caller's own environment record in the handlers of the MCP server.

#### Scenario: A consumer substitutes an empty environment

- **WHEN** a portable consumer makes its `env` optional and fills it with an empty record
- **THEN** the type check fails on the unused expected-error directive of the host-input test

### Requirement: A missing input fails at the entry point

Each entry point SHALL check its inputs before any `try` of its own and throw an error that names a missing input before any request or write, and no caller SHALL turn that error into an off use.

#### Scenario: The environment is missing

- **WHEN** a caller resolves the configuration, runs the check, builds a provider, runs a use, asks for an advisory configuration, runs pair verdicts or an eval grade, or opens an asker without an environment record
- **THEN** the call throws an error that names the missing input, the fake receives no request and the vault holds no record

#### Scenario: A consumer catches the error

- **WHEN** the advisory configuration, the extract prefilter configuration or the pulse ask configuration is resolved without an environment record
- **THEN** the error that names the missing input leaves the function, and the use is not turned off in its place

### Requirement: The module reads no process state

No file of the module SHALL read the process environment or any other process state, except the four memos under the S1 exception of the design, which the contract page records under `## Exceptions`.

#### Scenario: A process read is added

- **WHEN** a file of the module reads `process.env`
- **THEN** the gate fails under C2 for that file

### Requirement: The thresholds path and the tuning-mark source are explicit

Configuration resolution, the check, the advisory configuration, the asker and every portable consumer that resolves or checks a configuration SHALL receive the thresholds path and the tuning-mark source as required inputs, and only `null` SHALL mean that there is none. Only composition, hooks, scripts and host code SHALL compute them, each as the resolution reads them before this change, and no portable file SHALL fill either from host state or with a `null` it did not receive.

#### Scenario: One input is omitted

- **WHEN** a caller resolves or checks a configuration, or opens an asker, without a thresholds path, or without a tuning-mark source
- **THEN** the type check rejects each omission on its own, and no default reads the host in its place

#### Scenario: A store beside the configuration file

- **WHEN** an advisory, search or rules path resolves a configuration whose use is enforce, for a model the source table does not tune, with a stored threshold for that model in the store beside the configuration file and the inputs composition computes
- **THEN** the resolved mode is enforce

#### Scenario: The check keeps its store

- **WHEN** `o2b decision-model check` runs with `--config` naming a file other than the one the environment or the default discovery names
- **THEN** it reads the thresholds store it read before this change, beside the file the environment or the default discovery names

#### Scenario: No store is stated

- **WHEN** a caller passes `null` as the thresholds path
- **THEN** the resolution uses an empty store, and an enforce use without other tuning runs as shadow

### Requirement: The key stays out of stored and printed data

The key SHALL be read from the environment at call time and never stored in a configuration object, a record or an output.

#### Scenario: The key is reported, not printed

- **WHEN** `o2b decision-model check --ping` runs with an active configuration
- **THEN** the output names the key variable and says it is set, and neither the output nor the record of the ping holds the key

### Requirement: The asker satisfies the dream's seam

The door SHALL export `openDecisionAsker(context)`, which resolves the configuration once from the context and returns a handle with `active`, `modeOf(use)`, `mayShare(use, privateRecord)`, `mayStart(nowMs, untilMs)`, `ask(request)` and `close()`, which the dream module adopts as its model seam. A repeated `close()` SHALL do nothing and any other call after it SHALL fail. `ask` SHALL refuse a request whose private flag is not a boolean or whose time left is not a finite number.

#### Scenario: An inactive configuration

- **WHEN** the context holds no active configuration and the asker is asked about an item
- **THEN** `active` is false, `modeOf` gives `off`, the reply is `off`, and no state is built, no request leaves and nothing is recorded

#### Scenario: A private record the use may not share

- **WHEN** a private item is asked for a use that may not share it on the configured chain
- **THEN** the reply is `degraded` with `egress_refused` and zero requests, and no state is built, no request leaves and nothing is recorded

#### Scenario: A malformed request

- **WHEN** `ask` is called with a request that has no private flag, or no time left
- **THEN** the call fails with an error naming the field, and no state is built, no request leaves and nothing is recorded

#### Scenario: A closed asker

- **WHEN** `ask` is called after `close()`
- **THEN** the call fails, and a second `close()` does nothing

#### Scenario: The seam type exists on the base

- **WHEN** a `DreamModel` type exists on the merged base and a compiled consumer assigns the handle to it
- **THEN** the consumer type-checks, and no second factory exists under the dream root

### Requirement: An ask carries the built question

The request of `ask` SHALL carry the use, the operation, the item id, whether the record is private, the question id the operation built, the question, the state, the threshold name and the time left in milliseconds. `ask` SHALL key the question by the question id in the token estimate, the request body and the answers, and SHALL use the item id only in the record details.

#### Scenario: The question id differs from the item id

- **WHEN** an item is asked whose question id differs from its item id
- **THEN** the questions of the request body and the answers of the reply are keyed by the question id, and the record details name the item id

### Requirement: An ask is the executor's run

`ask` SHALL send the request and write the accounting record that the dream's executor sends and writes on the base for the same item.

#### Scenario: The asker and the executor agree

- **WHEN** the three items of the wire case are asked through the asker against the loopback fake
- **THEN** each request equals the golden the executor recorded on the base byte for byte, and each accounting record equals it apart from its times

### Requirement: The ask reply names its sources

`ask` SHALL reply `off`, `degraded` with the reason, `empty`, or `answered` with the mode, the answers keyed by question id, the provider of the answering entry, the model the service reported and the threshold looked up by the configured model of that entry. Each reply SHALL carry the number of requests sent.

#### Scenario: The reported model differs from the configured model

- **WHEN** the fake reports a model id that differs from the configured one, and the thresholds store holds for the configured id a value other than the built-in one and nothing for the reported id
- **THEN** the reply names the reported model and the provider of the answering entry, and its threshold is the stored value for the configured id, as the executor recorded on the base

#### Scenario: The chain's outcomes reach the caller

- **WHEN** the fake answers one item in enforce, one in shadow, times out on one and the day's spend reaches the cost gate before the last
- **THEN** the replies are `answered` in enforce with the threshold, `answered` in shadow, `degraded` with `timeout` and `degraded` with `cost_gate`

### Requirement: Requests and answers stay byte-identical

Every request the module sends to a model service SHALL keep its path with the query string, its `content-type` and `content-length` headers, the name and scheme of its credential header, and its body bytes, and every reply SHALL keep its parsed answers, as on the base before this change. The goldens that pin them SHALL hold no credential, key, endpoint, address or port, and SHALL ignore every other header.

#### Scenario: The wire goldens

- **WHEN** `tests/contract/decision-model-wire.test.ts` runs on the result
- **THEN** each adapter's path, three headers, body text and parsed reply, and each closed question's request and record, equal the goldens captured on the unchanged base

#### Scenario: The goldens come from the base

- **WHEN** the wire test and goldens of the head are run on a copy of the base
- **THEN** the test passes on the copy

#### Scenario: A body field moves

- **WHEN** two fields of an adapter's request body are swapped
- **THEN** the wire test fails and names the adapter

#### Scenario: The existing wire tests

- **WHEN** the adapter, chain, run, no-network and command tests of the decision model run on the result
- **THEN** they pass with every assertion unchanged

### Requirement: The owned command reaches the module through its door

The `decision-model` command group SHALL keep its registration, position, leaves, flags, output and exit codes, and its handler SHALL load the door with one literal dynamic import at the point of use. The module SHALL register no MCP tool. A start of the command line, of the MCP server, of OpenClaw or of a top-level hook SHALL load no file of the module, other than the door, that it did not load on the base of the declaration, counting the files a hook loads through its helpers.

#### Scenario: The seven leaves

- **WHEN** `check`, `report`, `eval run`, `eval list`, `thresholds fit`, `thresholds list` and `thresholds set` run in process against fixture configurations
- **THEN** each prints the stdout and stderr and exits with the code captured on the base, with latencies, times and generated identifiers replaced by the same fixed placeholders on both sides

#### Scenario: A static door import in a hot path

- **WHEN** an MCP tool file imports the door statically
- **THEN** the load test fails for `src/mcp/index.ts`, and the load comparison with the base reports the added files there

#### Scenario: A static door import in a hook helper

- **WHEN** the pulse ask helper under `hooks/lib/` imports the door statically
- **THEN** the load test fails for the end-of-turn hook that imports that helper

#### Scenario: The tool surface

- **WHEN** the MCP surface check runs
- **THEN** the tool list, schemas and order are unchanged and no registration file of the module exists under `src/mcp/registrations/`

### Requirement: Off sends nothing

Without an active configuration, or for a use whose mode is off, the module SHALL build no state, send no request and write no record, and every caller SHALL keep its deterministic result.

#### Scenario: No configuration, no network

- **WHEN** the surfaces that may ask a model run with no decision model configuration and a key in the environment
- **THEN** no request leaves the process and no accounting record is written

### Requirement: Only what the guard allows leaves the machine

A private record SHALL be sent only for a use and a chain that permit it, the state SHALL be redacted and fenced before it is sent, and a request SHALL carry no text of the vault beyond the state the use built.

#### Scenario: A private record on a hosted chain

- **WHEN** a private item is asked for a use that has no private permission on a chain with a hosted entry
- **THEN** `mayShare` is false and the item is not sent

### Requirement: One record per request and a daily cost gate

Each request SHALL write one accounting record of identifiers and numbers only, and the module SHALL stop sending once the spend recorded in the vault plus the estimated cost of the requests in flight in this process reaches the configured gate. Across processes the gate is soft: requests in flight in another process are not counted, and the recorded spend may lag by up to 60 seconds.

#### Scenario: The gate holds under concurrency

- **WHEN** concurrent asks in one process, with an input price set, together exceed the remaining budget of the day
- **THEN** the asks beyond it reply `degraded` with `cost_gate` before any state is built

### Requirement: The chain answers in order and validates replies

The chain SHALL ask its entries in the configured order within one time budget, fail over only on network errors and timeouts, validate every reply against its adapter's shape, and degrade with the reason when a reply is invalid.

#### Scenario: The first entry times out

- **WHEN** the first entry of a two-entry chain times out and the second answers
- **THEN** the reply comes from the second entry and names its provider and model

#### Scenario: An invalid reply does not fail over

- **WHEN** the first entry of a two-entry chain returns a reply that fails validation
- **THEN** the reply is `degraded` with `invalid_reply` and the second entry receives no request

### Requirement: Enforce needs a tuned model

A use SHALL run at enforce only for an answering model that the source table, the local thresholds store or a valid tuning mark tunes; otherwise it SHALL run as shadow.

#### Scenario: An untuned model under enforce

- **WHEN** a use is set to enforce and the answering model has no tuning
- **THEN** `modeOf` and the run give shadow, and the answer does not decide

### Requirement: Vaults do not affect each other

Records, the cost gate, the cost in flight, the vault opt-out, the thresholds store, the tuning marks and the custody of a secret reference SHALL apply per vault or per path, and the process memos SHALL be keyed so that one vault's state never changes another's results. This SHALL be the last promise of the contract page.

#### Scenario: Four vaults in one process

- **WHEN** four askers on four temporary vaults with an input price, a daily gate, their own configuration files and their own state roots run in one process: vault A active and over its gate, asked first; vault B active; vault C opted out; vault D active while a request of B with a reservation larger than D's remaining budget is held open
- **THEN** A replies `degraded` with `cost_gate`, B is answered with its records only in B, C replies `off`, D is answered, and every asker is closed at the end

#### Scenario: Stores and marks by path

- **WHEN** B's thresholds store tunes the answering model for one enforce use and B's state root holds a valid tuning mark for another, D's hold neither, and B, then D, then B again are resolved
- **THEN** both uses resolve as enforce in B and as shadow in D each time

### Requirement: The contract page records the exceptions to Review rules

The module SHALL have a contract page with its state, six numbered promises and an `## Exceptions` section that lists, one line each with its end condition, the exception to S1 of each of the four memos and nothing else. The baseline entries the module carries SHALL NOT be written on the page.

#### Scenario: An exception without its end

- **WHEN** a line of the `## Exceptions` section names S1 and a memo but no condition under which it ends
- **THEN** the page test fails and names the page

### Requirement: A key reference is resolved by an operation the caller passes

No file of the module SHALL import a file of the secrets module at run time. The reference grammar SHALL come from a kernel door, and the named resolve SHALL arrive as a required operation of the option types that carry the environment, with no default.

#### Scenario: A resolver import returns

- **WHEN** `config.ts` imports `resolveNamedSecret` from the resolver file of the secrets module
- **THEN** the gate fails under D1 for that edge

#### Scenario: The operation is omitted

- **WHEN** the configuration is resolved or a provider is built without the resolve operation
- **THEN** the call throws an error that names the missing input before any request or write

#### Scenario: No custody file is loaded

- **WHEN** the load points of the result are compared with the merged base
- **THEN** no load point that holds the configuration resolution gains a file of the secrets module

### Requirement: No file moves and no shim appears

This change SHALL move no file of the row and SHALL create no relocation shim. Every file of the row SHALL stay at the path `combined-relocation` gave it, the only renames SHALL be the four kernel moves of the design, and files the change adds SHALL be new files under the module root or under the unit that owns their subject.

#### Scenario: The diff holds no rename and no copy

- **WHEN** the renames and copies of the change under `src` and `hooks` are listed against the merged base, with rename and copy detection on, and the forwarding files of the tree are counted on the base and on the result
- **THEN** no copy is listed, the only renames are `stance.ts` and `schema-vocab.ts` into `core/paths` and the similarity primitives and the untrusted-text neutralizer into `core/text`, and the two counts are equal

#### Scenario: A file is moved with a forwarding file

- **WHEN** a file of the module is moved to another directory and a forwarding file is left at its old path
- **THEN** the check prints a copy line for the new path, the count of forwarding files grows by one, and acceptance fails

#### Scenario: A file is moved without a forwarding file

- **WHEN** a file of the module is moved to another directory and nothing is left at its old path
- **THEN** the check prints a rename line, and acceptance fails

### Requirement: Lists are derived on the merged base

The files, importers, exceptions, handlers, tests and inventory rows this change works on SHALL be derived on the merged base by the commands the design gives, at the first task, and derived again on the result. A difference between a derived list and a fixed fact of the design SHALL be recorded with its cause and settled before any edit. No list of files or importers written in advance SHALL decide the work.

#### Scenario: The base differs from the fixed facts

- **WHEN** the module listing of the merged base prints a door name, a dependency or a `planned` line the design does not expect
- **THEN** the difference is recorded with its cause, and the work continues only by the rule the design gives for it

#### Scenario: A list is copied instead of derived

- **WHEN** the acceptance evidence holds no saved output of a listing command for `core/decision-model`
- **THEN** acceptance fails, because the recorded edges, exceptions and level cannot be compared with the base

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record, for each, one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result. A run that fails on a missing import or an unrelated error SHALL NOT count.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence file records the failing run of the rewritten test

#### Scenario: A guard without a recorded run

- **WHEN** the evidence file lacks the row of one promise, of the inventory test, of the load comparison, of the wire test, of the host-input test or of the two-vault test
- **THEN** acceptance fails and names the missing row
