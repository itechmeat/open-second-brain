# network-server-lifecycle Specification

## Purpose

How the owner runs the HTTP server of Open Second Brain in the background, and what the commands promise about it.

## Requirements

### Requirement: Only the owner's start brings the server up

`o2b mcp http start` SHALL run the HTTP server under the service manager of the user, detached from the terminal, and SHALL print its process id and address once it listens. No install, update, session start or login SHALL start it, and it SHALL NOT come back after a crash or a boot. Where no user service manager answers, and on Windows, `start` SHALL refuse by name and start nothing.

#### Scenario: A free port
- **WHEN** the owner runs `o2b mcp http start --port 7900`
- **THEN** the command prints the process id and `http://127.0.0.1:7900/`, exits 0, and the server answers after the terminal closed

#### Scenario: The server cannot listen
- **WHEN** another program holds the port
- **THEN** the command exits non-zero, says the address is in use, and leaves no unit behind

### Requirement: One background server at a time

A `start` while the background server runs SHALL exit non-zero, name its process id and address, and start nothing. A server that did not say that it listens and could not be stopped SHALL be named with its process id, never be called stopped, and be found by the removal of the product.

#### Scenario: A second start
- **WHEN** the server runs on port 7900 and `o2b mcp http start --port 7901` runs
- **THEN** it exits non-zero naming the process id and port 7900, and nothing listens on 7901

### Requirement: The background server keeps the rules of the foreground server

`start` SHALL refuse what the foreground server refuses, a bind outside loopback without a token included, before it starts anything. It SHALL refuse a shared key by name. The server SHALL NOT receive a variable that names a session or an agent. A handed-on variable that holds a control character SHALL be refused by name.

#### Scenario: A shared key
- **WHEN** `o2b mcp http start --api-key k` runs
- **THEN** it exits 2, names tokens as the way, and starts nothing

### Requirement: No secret in the service and no stale command

No service definition, argument, handed-on variable or record SHALL hold a key, a token or a passphrase. The service SHALL run the installed `o2b` command, and `restart` SHALL resolve that command anew. When the folder of the running server is gone, `status` and `stop` SHALL still work.

#### Scenario: The command moved with an update
- **WHEN** the server was started, an update moved the installed command, and `o2b mcp http restart` runs
- **THEN** the server runs from the new place

#### Scenario: Secrets in the environment of the owner
- **WHEN** `start` runs with an API key and a passphrase in its environment
- **THEN** neither reaches the service manager or a file

### Requirement: Removal leaves nothing behind

The removal of Open Second Brain from the machine by the owner's command SHALL stop a running background server, also when its files are gone, and remove its record, its definition and its log, and its preview SHALL name them.

#### Scenario: Uninstall with a running server
- **WHEN** the background server runs and the owner removes the product from the machine
- **THEN** the server is stopped and none of its files is left

### Requirement: Stop drains before it forces

`o2b mcp http stop` SHALL let requests in flight finish up to the drain deadline, force the end only after it, and return once the server is gone. With no server running it SHALL say so. Work the server started detached SHALL go on after its end.

#### Scenario: A request in flight
- **WHEN** a request runs while `stop` is called
- **THEN** the request is answered, the server ends, and the port is free when the command returns

### Requirement: A restart keeps how the server was started

`o2b mcp http restart` SHALL stop the server as `stop` does and run it with the arguments, folder and variables it was started with. It SHALL refuse a start that the installed command, the folder, the arguments, the configuration or a state folder that takes no file rule out before it stops the running server, and a restart that fails later SHALL keep those settings for the next one.

#### Scenario: A start that is ruled out in advance
- **WHEN** the installed command is missing or the state folder takes no file, and `o2b mcp http restart` runs
- **THEN** the restart is refused with its cause, and the running server goes on answering

### Requirement: Running is what the service manager says

`o2b mcp http status` SHALL say that the server runs only when the service manager names a running process, and SHALL show an address and a version only when the record of the server names the same one. After the server ended on its own it SHALL say that none runs, and SHALL NOT show the recorded process id as alive. `logs` SHALL print the last lines the server wrote, and go on with `--follow`.

#### Scenario: A crash
- **WHEN** the server process is killed and `status` runs
- **THEN** it says that no background server runs and how the last one ended

#### Scenario: A record of another process
- **WHEN** the record names a process id that belongs to another living program and no unit runs
- **THEN** `status` says that no background server runs

### Requirement: A server without a record is still shown

A server that runs without a record that names it SHALL be shown by `o2b mcp http status` with its process id, as one that has not said that it listens or whose record is gone, together with the command that stops it.

#### Scenario: A server that never said it listens
- **WHEN** the server was started, runs, wrote no record and could not be stopped, and `status` runs
- **THEN** it names the process id and `o2b mcp http stop`, and with `--json` `running` is true while the address and the running version are null

#### Scenario: The files of a running server are gone
- **WHEN** the server runs, its state folder is removed, and `status` or `o2b doctor` runs
- **THEN** it names the process id and `o2b mcp http stop`
