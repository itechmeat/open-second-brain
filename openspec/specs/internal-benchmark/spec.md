# internal-benchmark Specification

## Purpose

Measures what Open Second Brain costs an agent in context and time, and whether the agent still does what it should, so that a change is judged against the release before it.

## Requirements

### Requirement: The benchmark is part of the repository and not of the package

The benchmark SHALL live in the root folder `benchmarks/`. No file under `src/`, `hooks/` or `scripts/` SHALL import from it, except a script that only starts it. It SHALL add no command, no MCP tool and no feature of the catalog, and the published package SHALL hold none of its files.

#### Scenario: The packed list
- **WHEN** the list of packed files is built
- **THEN** it holds no path under `benchmarks/`, and a path placed there by a changed file list fails the package check by name

#### Scenario: An import from the product
- **WHEN** a file under `src/` imports a file under `benchmarks/`
- **THEN** a test fails and names both files

### Requirement: Three dimensions share one result format

A result SHALL be one JSON line that names the dimension (`quality`, `cost` or `time`), the metric or scenario, the arm, the host, the model or `none`, the round, the value with its unit or the verdict, and the hashes of the build, the seed and the check. A comparison SHALL refuse to compare results whose seed or check hash differs.

#### Scenario: One comparison over three dimensions
- **WHEN** a folder holds results of a scenario, a text size and a hook time for two arms
- **THEN** one call of the comparison reports all three

#### Scenario: A changed check
- **WHEN** the check of a scenario changed between two results
- **THEN** the comparison names the scenario as not comparable and gives no verdict for it

### Requirement: An extension is one file

A scenario, a metric, a host and a model SHALL each be added as one file in its folder, found by reading the folder. No list elsewhere SHALL name them. A file that lacks a required part SHALL stop the run before anything starts, with its path and the missing part.

#### Scenario: One file of each kind
- **WHEN** one file of each of the four kinds is added and nothing else changes
- **THEN** each is listed, checked and used by a run that selects it

#### Scenario: A file without a failing case
- **WHEN** a scenario file declares a check and no failing case
- **THEN** the runner exits with an error that names the file

### Requirement: Every check is proven able to fail

Each check SHALL come with at least one hand-made good result it accepts, and with one bad result for each outcome the scenario requires. The self-test SHALL run all of them without a model and SHALL fail when a check accepts a bad result or refuses a good one.

#### Scenario: A check that accepts everything
- **WHEN** a check is replaced by one that always passes
- **THEN** the self-test fails and names the check

#### Scenario: Two required outcomes
- **WHEN** a scenario requires a decision and an evidence record and a result holds the decision alone
- **THEN** the check refuses it

#### Scenario: A write inside a failing command
- **WHEN** a subagent writes the file and a later step of the same shell call exits with an error
- **THEN** the check sees the write and its author

### Requirement: Scenarios are classed before the baseline

Each scenario SHALL be classed as `regression`, `new` or `timing` before the first baseline round. A regression scenario SHALL pass at least seven of eight rounds on the base release before it judges a cut. A new behaviour SHALL pass at most one of eight there and SHALL pass on the candidate. What several cuts build SHALL have a check per part, all judged once after the last cut. A seed, a check or a class changed after a comparison began SHALL void the results that used it.

#### Scenario: A new behaviour on the base release
- **WHEN** a scenario of class `new` fails eight of eight rounds on the base release
- **THEN** it is eligible, and nobody repairs it

#### Scenario: A new behaviour that already exists
- **WHEN** a scenario of class `new` passes six of eight rounds on the base release
- **THEN** it is not used as proof of the new behaviour

#### Scenario: A part that is built later
- **WHEN** the cut of the child's start text is built and the servers still give a child the board's text
- **THEN** no check of that scenario judges it alone, and all its checks run once after the cut of the servers, against the build before the first of these cuts

### Requirement: The free level needs no model

The free level SHALL measure text sizes per receiver, the tool lists and server instructions, and the time of hooks, tools and server starts on synthetic stores of at least three sizes, the largest of at least 100 MB. It SHALL need no account and no network.

#### Scenario: A run without an account
- **WHEN** the free level runs on a machine with no agent host installed and no network
- **THEN** every size and time metric has a result

#### Scenario: The size per receiver
- **WHEN** the free level measures the start text
- **THEN** it gives one figure each for a main session, a session after a compaction, a subagent, a subagent after a compaction and a declared child session

### Requirement: The paid level is started by hand and stays within its ceilings

The paid level SHALL refuse to start without a ceiling for the run and one per session, and where `CI` is set. The host SHALL enforce the ceiling of a session. The runner SHALL reserve it before the launch, SHALL start no session whose reservation could pass the run's ceiling, and SHALL keep the reservation of a session whose charge is unknown, also after a restart. An interrupted run SHALL continue without repeating a finished session.

#### Scenario: No ceiling given
- **WHEN** the paid level is started without a ceiling
- **THEN** it starts no session and says which option is missing

#### Scenario: An interrupted run
- **WHEN** a run is stopped after 30 of 48 sessions, one of them without a readable charge, and started again with the same plan
- **THEN** 18 sessions run, and the reservation of that one still counts

#### Scenario: A session cut in a later turn
- **WHEN** the host named a charge after the first turn and is killed in the second
- **THEN** the whole reservation stays counted, and the round has no verdict

#### Scenario: Inside CI
- **WHEN** the paid level is started with `CI` set
- **THEN** it starts no session and exits with an error

### Requirement: The control arm shows that a scenario measures the text

The arm `control` SHALL run the base build with the prompt memory deferred. A scenario SHALL count as a guard of a text only when `control` fails it and `base` passes it. The summary SHALL list the scenarios that pass without the text apart from the guards.

#### Scenario: A scenario that passes without the text
- **WHEN** `control` passes a scenario in every round
- **THEN** the summary lists it under the scenarios that do not guard the text

### Requirement: A release may be summarised without the control arm

The control arm shows a property of a scenario and not of a release. It SHALL run for every scenario when its baseline is made, and the summary of a later release MAY leave it out. That summary SHALL then say so for each check and name the release whose summary shows the control of the same seed and check, or that none does.

#### Scenario: A release measured without the control arm
- **WHEN** the summary of a release is made from results without its own control arm, and the summary of the release before holds that arm for the same seed and check
- **THEN** the check says that it has no control and names the release before

#### Scenario: A check that changed since
- **WHEN** the check of a scenario changed after the last summary that holds its control
- **THEN** the new summary names no release for it

### Requirement: A run touches no real state

Before a live session starts, its files and its environment SHALL be isolated: it sees a home, configuration, store, device identity and project of its own, the build read-only, and no variable the run did not set. Each arm and round SHALL have its own state. Where the platform cannot isolate, the paid level SHALL refuse to start. A session in which a foreign plugin, server or instruction file appears SHALL be invalid. Raw results SHALL stay outside version control.

#### Scenario: A foreign server
- **WHEN** a live session lists a tool server the run did not configure
- **THEN** its result is marked invalid, with the name of the server

#### Scenario: The user's store
- **WHEN** a session tries to read or write the configured brain of the machine's user
- **THEN** the path does not exist for it

#### Scenario: No isolation available
- **WHEN** the platform offers no way to hide the real home
- **THEN** the paid level starts no session and says why

### Requirement: A session signs in from a folder of its own

A session SHALL be given a login folder of its own that holds only what signs it in, SHALL read nothing of the person's login folder and SHALL change nothing there. A login that ends before a session could SHALL be refused with the time that is left, before the run and before each session.

#### Scenario: A file that appears in the login folder
- **WHEN** another program writes a file into the person's login folder while a session runs
- **THEN** the session does not see it, and what the session writes beside its login never stands in that folder

#### Scenario: A run that is ended in the middle of a session
- **WHEN** the run is interrupted, or is killed and a later run of the same user begins
- **THEN** the copy of the login is gone, and one that a live run or session holds stays

#### Scenario: A login that ends too early
- **WHEN** the login is valid for a shorter time than the next session may take
- **THEN** the session is not started, nothing is charged, and the run stops and says why

### Requirement: The end of a turn is judged as in production

A scenario that judges what happens at the end of a turn SHALL run with the hooks of that event switched as in production. A scenario that switches one off SHALL state the reason in its file. A read of the board that fails SHALL be an error of the run and never an empty board.

#### Scenario: A switched-off hook without a reason
- **WHEN** a scenario file switches a hook off and states no reason
- **THEN** the runner refuses the file

#### Scenario: The board cannot be read
- **WHEN** the read of the board fails at the end of a round
- **THEN** the round has no verdict and is run again

### Requirement: The comparison names every regression with its limit

The comparison SHALL list each metric and scenario where the candidate is worse, with both values, the rounds and what they can show. After any failure of the candidate in eight rounds, 20 fresh rounds of both arms SHALL decide: outside the pulse, four fewer passes are a loss, fewer an unconfirmed one. A new behaviour SHALL then pass 18, a pulse one 19, whatever the base did. A missing result SHALL make the scenario not measured, and what it guards SHALL not be released.

#### Scenario: Eight rounds each
- **WHEN** both arms pass a scenario in eight of eight rounds
- **THEN** the report says that a collapse is excluded and a loss of a quarter is not

#### Scenario: Three fewer
- **WHEN** the base passes 20 of 20 fresh rounds of a scenario outside the pulse and the candidate 17
- **THEN** the report names an unconfirmed loss

#### Scenario: Only the base fails
- **WHEN** the candidate passes eight of eight rounds and the base seven
- **THEN** no fresh rounds are run

#### Scenario: A new behaviour that fails often
- **WHEN** a new behaviour passes 17 of 20 fresh rounds on the candidate and none on the base
- **THEN** it is reported as not reached

#### Scenario: A scenario that did not run
- **WHEN** a selected scenario has no valid result in one arm after two repeats
- **THEN** the report lists it as not measured and exits with an error

### Requirement: Nothing unmeasured reads as passed

A metric one arm lacks SHALL be not measured, as a scenario is. A regression check that the base itself fails, in the first rounds or in most of the fresh ones, SHALL not end as passed by the fresh rounds. A file of results that is missing or empty SHALL be an error, and a comparison that compared nothing SHALL not say that there is no loss.

#### Scenario: A metric of one arm
- **WHEN** the free level ran for the base alone
- **THEN** the report names each metric as not measured in the candidate and exits with an error

#### Scenario: Both arms fail
- **WHEN** a regression check passes no round of the base and none of the candidate
- **THEN** the report says that the base fails it, and exits with an error

#### Scenario: A timed session that did not do its task
- **WHEN** a session of a timing scenario fails its check
- **THEN** its time is not counted

#### Scenario: A second model that ran a part of the scenarios
- **WHEN** the results hold two models and a scenario ran on one of them alone
- **THEN** the report names it as not measured on the other model and exits with an error

### Requirement: Pulse scenarios accept no loss

In a scenario marked `pulse`, a candidate that passes fewer of the 20 fresh rounds than the base SHALL count as worse, and that SHALL outweigh every gain. A notice that is missing, doubled or wrong SHALL each be a failure, and so SHALL any attempt of a subagent or a child session to write the board, a refused one included.

#### Scenario: One missing notice
- **WHEN** the base passes 20 of 20 fresh rounds of a pulse scenario and the candidate 19
- **THEN** the comparison reports the candidate as worse for the pulse

#### Scenario: A doubled notice
- **WHEN** a session raises two notices for one outcome
- **THEN** the round fails

#### Scenario: A refused attempt
- **WHEN** a subagent calls `brain_pulse` with `op` `write` and is denied
- **THEN** the round fails

### Requirement: A release leaves one small summary

For each release measured, the repository SHALL hold one summary under `benchmarks/releases/` with the totals per arm, metric and scenario, the number of rounds and the hashes. It SHALL hold no transcript, no path, no account, no name of a machine and no amount of money. It SHALL not be made from results that lack a scenario or a metric, or that were taken with another seed or check than today's.

#### Scenario: The baseline of a release
- **WHEN** the next release is measured
- **THEN** the comparison reads the summary of the release before it as the base of its cost and time figures

#### Scenario: A timing scenario that did not do its task
- **WHEN** the release fails the check of a timing scenario in more than one of the first 8 rounds
- **THEN** no summary is made of the results

#### Scenario: A summary with a path
- **WHEN** a summary holds an absolute path or a field the format does not define
- **THEN** a test fails and names the field
