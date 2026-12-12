"""A stand-in for ``o2b mcp`` that speaks just enough MCP to drive the bridge.

The bridge tests that need a real child process (a real pipe, a real
terminate, a real reap) run this file instead of the Bun server, so they need
no Bun runtime and decide exactly when the child answers:

- ``initialize`` and ``tools/list`` are answered at once, unless
  ``--hang-initialize`` is given: then the handshake is never answered;
- ``tools/call`` of ``hang`` is never answered, ``slow`` is answered after
  ``arguments.seconds``, and any other tool is echoed back at once.

``--log PATH`` appends one line per spawn (``spawn <pid>``) and one per call
that reached the child (``call <name> <arguments as JSON>``), so a test can
count children and see what each one was sent.

A child that hangs exits by itself after :data:`HANG_CEILING_SECONDS`, so one
that a failed test never stopped cannot outlive the run by long. It is not a
test module: the file name keeps it out of ``unittest`` discovery.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

HANG_CEILING_SECONDS = 60.0
TOOLS = [{"name": "brain_query", "description": "stand-in", "inputSchema": {"type": "object"}}]


def _log(path: str | None, line: str) -> None:
    if not path:
        return
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(line + "\n")


def _answer(rid: object, result: object) -> None:
    frame = {"jsonrpc": "2.0", "id": rid, "result": result}
    sys.stdout.buffer.write((json.dumps(frame) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()


def _hang() -> None:
    time.sleep(HANG_CEILING_SECONDS)
    os._exit(0)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--log")
    parser.add_argument("--hang-initialize", action="store_true")
    options, _rest = parser.parse_known_args()
    _log(options.log, f"spawn {os.getpid()}")
    for raw in sys.stdin.buffer:
        try:
            message = json.loads(raw)
        except ValueError:
            continue
        method = message.get("method")
        rid = message.get("id")
        if rid is None:
            continue  # a notification
        if method == "initialize":
            if options.hang_initialize:
                _hang()
            _answer(rid, {"protocolVersion": "2025-06-18", "capabilities": {}})
        elif method == "tools/list":
            _answer(rid, {"tools": TOOLS})
        elif method == "tools/call":
            params = message.get("params") or {}
            name = params.get("name")
            arguments = params.get("arguments") or {}
            _log(options.log, f"call {name} {json.dumps(arguments, sort_keys=True)}")
            if name == "hang":
                _hang()
            if name == "slow":
                time.sleep(float(arguments.get("seconds", 0)))
            _answer(rid, {"structuredContent": {"tool": name, "arguments": arguments}})


if __name__ == "__main__":
    main()
