# Spec Delta: live-explorer

## Purpose

How `o2b brain explore --live` serves its page: what it does when its port is taken, and what a visitor sees when the graph page fails.

## ADDED Requirements

### Requirement: A taken port is named and never shared

The live explorer SHALL listen only on a port no other server holds, whichever supported version of the runtime starts it. When the port is taken, `o2b brain explorer` SHALL end with an error that names the port and advises `--port`. It SHALL recognise the case by the error code of the runtime, not by its wording alone.

#### Scenario: Another program holds the port

- **WHEN** `o2b brain explorer --port <port>` starts while another program listens on that port
- **THEN** it exits with code 1 and says that the port is already in use and that `--port` picks another

#### Scenario: A second explorer on the same port

- **WHEN** a second live server is started on the port of a running one
- **THEN** it is refused with `EADDRINUSE`, and the first one goes on serving

### Requirement: A failed graph page shows no source

When reading the graph fails, the pages `/` and `/data.json` of the live explorer SHALL answer with status 500 and SHALL NOT show the error, a source file name or source lines, whichever supported version of the runtime serves them.

#### Scenario: The graph read throws

- **WHEN** the graph cannot be read during a request of `/` or `/data.json`
- **THEN** the answer has status 500, and its body holds neither the reason nor a file name
